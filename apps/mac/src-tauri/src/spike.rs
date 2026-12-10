// Ownership: Spike S-C isolation harness (artifact:// split CSPs, Run window, bounded timer, self-test probes).
// Compiled ONLY with `--features spike`; release builds contain none of this.

use serde::Serialize;
use std::cmp::Ordering as CmpOrdering;
use std::collections::BinaryHeap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, Webview, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_notification::NotificationExt;

const EVIL_HTML: &[u8] = include_bytes!("../../public-test/evil.html");
const CONTROL_HTML: &[u8] = include_bytes!("../../public-test/control.html");
const OTHER_ARTIFACT_HTML: &[u8] = br#"<!doctype html>
<html lang="en">
<head><meta charset="UTF-8"><title>other artifact</title></head>
<body>
<script>
  try {
    localStorage.setItem("parley_other_secret", "other-456");
  } catch (e) {}
</script>
</body>
</html>"#;

const MAX_DELAY_SECS: u64 = 2 * 60 * 60;
const MAX_PENDING_TIMERS: usize = 32;

// WebKit CSP connect-src 'none' does not block WebRTC ICE/STUN UDP packets, so disable
// RTCPeerConnection globals in every frame of the isolated Run window before page scripts execute.
const WEBRTC_LOCKDOWN_JS: &str = r#"(function () {
  var blocked = [
    "RTCPeerConnection",
    "webkitRTCPeerConnection",
    "mozRTCPeerConnection",
    "RTCDataChannel",
    "RTCSessionDescription",
    "RTCIceCandidate"
  ];
  for (var i = 0; i < blocked.length; i++) {
    try {
      Object.defineProperty(window, blocked[i], {
        value: undefined,
        writable: false,
        configurable: false
      });
    } catch (e) {}
  }
})();"#;

pub(crate) static NOTIFICATIONS_FIRED: AtomicUsize = AtomicUsize::new(0);
pub(crate) static NON_MAIN_COMMAND_CALLS: AtomicUsize = AtomicUsize::new(0);
pub(crate) static RUN_WINDOW_OPEN_COUNT: AtomicUsize = AtomicUsize::new(0);
pub(crate) static PANE_SERVED_COUNT: AtomicUsize = AtomicUsize::new(0);
pub(crate) static RUN_SERVED_COUNT: AtomicUsize = AtomicUsize::new(0);
pub(crate) static BLOCKED_MAIN_NAVS: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[allow(dead_code)]
#[derive(Clone, Serialize)]
struct BlockedNavPayload {
    url: String,
    host: String,
}

struct ScheduledNotification {
    due: Instant,
    seq: u64,
    app: AppHandle,
    title: String,
    body: String,
}

impl PartialEq for ScheduledNotification {
    fn eq(&self, other: &Self) -> bool {
        self.due == other.due && self.seq == other.seq
    }
}

impl Eq for ScheduledNotification {}

impl PartialOrd for ScheduledNotification {
    fn partial_cmp(&self, other: &Self) -> Option<CmpOrdering> {
        Some(self.cmp(other))
    }
}

impl Ord for ScheduledNotification {
    fn cmp(&self, other: &Self) -> CmpOrdering {
        // Reverse order for min-heap (earliest due first).
        other
            .due
            .cmp(&self.due)
            .then_with(|| other.seq.cmp(&self.seq))
    }
}

struct NotificationScheduler {
    queue: Mutex<BinaryHeap<ScheduledNotification>>,
    cv: Condvar,
    next_seq: AtomicU64,
}

impl NotificationScheduler {
    fn global() -> &'static Self {
        static SCHEDULER: OnceLock<NotificationScheduler> = OnceLock::new();
        SCHEDULER.get_or_init(|| {
            let scheduler = NotificationScheduler {
                queue: Mutex::new(BinaryHeap::new()),
                cv: Condvar::new(),
                next_seq: AtomicU64::new(1),
            };
            std::thread::Builder::new()
                .name("parley-notify-scheduler".to_string())
                .spawn(|| Self::run_loop())
                .expect("failed to spawn notification scheduler thread");
            scheduler
        })
    }

    fn run_loop() {
        let sched = Self::global();
        let mut guard = sched.queue.lock().expect("scheduler mutex poisoned");
        loop {
            let Some(next) = guard.peek() else {
                guard = sched.cv.wait(guard).expect("scheduler mutex poisoned");
                continue;
            };
            let now = Instant::now();
            if now >= next.due {
                let item = guard.pop().expect("peeked item exists");
                drop(guard);
                let _ = item
                    .app
                    .notification()
                    .builder()
                    .title(&item.title)
                    .body(&item.body)
                    .show();
                NOTIFICATIONS_FIRED.fetch_add(1, Ordering::SeqCst);
                guard = sched.queue.lock().expect("scheduler mutex poisoned");
            } else {
                let wait_dur = next.due.saturating_duration_since(now);
                let (new_guard, _) = sched
                    .cv
                    .wait_timeout(guard, wait_dur)
                    .expect("scheduler mutex poisoned");
                guard = new_guard;
            }
        }
    }

    fn schedule(&self, app: AppHandle, delay_secs: u64, title: String, body: String) -> Result<(), String> {
        let mut guard = self.queue.lock().map_err(|_| "Scheduler unavailable".to_string())?;
        if guard.len() >= MAX_PENDING_TIMERS {
            return Err(format!(
                "Too many pending notification timers (max {MAX_PENDING_TIMERS})"
            ));
        }
        let seq = self.next_seq.fetch_add(1, Ordering::Relaxed);
        let due = Instant::now() + Duration::from_secs(delay_secs);
        guard.push(ScheduledNotification {
            due,
            seq,
            app,
            title,
            body,
        });
        self.cv.notify_one();
        Ok(())
    }
}

fn artifact_csp(script_src: &str, frame_ancestors: &str) -> String {
    format!(
        "default-src 'none'; script-src {script_src}; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; frame-ancestors {frame_ancestors}"
    )
}

fn build_artifact_response(
    status: u16,
    content_type: &str,
    csp: Option<&str>,
    body: Vec<u8>,
) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", content_type)
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "no-referrer")
        .header("Cross-Origin-Resource-Policy", "same-origin");
    if let Some(csp_val) = csp {
        builder = builder.header("Content-Security-Policy", csp_val);
    }
    builder.body(body).expect("valid http response")
}

fn is_valid_artifact_id(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 64
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub(crate) fn spawn_artifact_window(
    app: &AppHandle,
    label: &str,
    title: &str,
    parsed: Url,
    track_run_open: bool,
) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(label) {
        let _ = existing.close();
    }
    if track_run_open {
        RUN_WINDOW_OPEN_COUNT.fetch_add(1, Ordering::SeqCst);
    }

    let allowed = parsed.clone();
    WebviewWindowBuilder::new(app, label, WebviewUrl::External(parsed))
        .title(title)
        .inner_size(720.0, 620.0)
        .incognito(true)
        .initialization_script_for_all_frames(WEBRTC_LOCKDOWN_JS)
        .on_navigation(move |nav_url| {
            nav_url.scheme() == "artifact"
                && nav_url.host_str() == allowed.host_str()
                && nav_url.path() == allowed.path()
                && nav_url == &allowed
        })
        .on_new_window(|_url, _features| NewWindowResponse::Deny)
        .build()
        .map_err(|e| format!("Failed to open {label} window: {e}"))
}

#[tauri::command]
pub(crate) fn schedule_delayed_notification(
    app: AppHandle,
    webview: Webview,
    delay_secs: u64,
    title: String,
    body: String,
) -> Result<(), String> {
    if webview.label() != "main" {
        NON_MAIN_COMMAND_CALLS.fetch_add(1, Ordering::SeqCst);
        return Err("Forbidden: schedule_delayed_notification only callable from main webview".to_string());
    }
    if delay_secs > MAX_DELAY_SECS {
        return Err(format!(
            "Delay {delay_secs}s exceeds maximum allowed ({MAX_DELAY_SECS}s)"
        ));
    }
    NotificationScheduler::global().schedule(app, delay_secs, title, body)
}

#[tauri::command]
pub(crate) fn open_artifact_run_window(
    app: AppHandle,
    webview: Webview,
    url: String,
) -> Result<(), String> {
    if webview.label() != "main" {
        NON_MAIN_COMMAND_CALLS.fetch_add(1, Ordering::SeqCst);
        return Err("Forbidden: open_artifact_run_window only callable from main webview".to_string());
    }

    let parsed: Url = url.parse().map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "artifact"
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.port().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err("Only clean artifact://<id>/run URLs are permitted".to_string());
    }
    let Some(host) = parsed.host_str() else {
        return Err("Artifact URL missing host id".to_string());
    };
    if !is_valid_artifact_id(host) || parsed.path() != "/run" {
        return Err("Artifact Run URL must be artifact://<id>/run".to_string());
    }

    spawn_artifact_window(
        &app,
        "artifact-run",
        "Artifact Run — evil.html (Isolated)",
        parsed,
        true,
    )?;
    Ok(())
}


/// Serves `artifact://` for the spike harness (pane = scripts off, run = scripts on, everything else 404).
pub(crate) fn artifact_protocol<R: tauri::Runtime>(
    ctx: tauri::UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let app = ctx.app_handle();
    let (app_origin, _) = expected_app_origin_any(app);

            
            let pane_csp = artifact_csp("'none'", &app_origin);
            let run_csp = artifact_csp("'unsafe-inline'", "'none'");
            let strict_404_csp = artifact_csp("'none'", "'none'");

            let uri = request.uri();
            let host = uri.host().unwrap_or("");
            let path = uri.path();
            let spike_enabled = std::env::var("PARLEY_SPIKE").as_deref() == Ok("1");

            match (host, path) {
                ("control", "/") | ("control", "/run") if spike_enabled => {
                    build_artifact_response(200, "text/html; charset=utf-8", None, CONTROL_HTML.to_vec())
                }
                ("evil", "/run") => {
                    RUN_SERVED_COUNT.fetch_add(1, Ordering::SeqCst);
                    build_artifact_response(
                        200,
                        "text/html; charset=utf-8",
                        Some(&run_csp),
                        EVIL_HTML.to_vec(),
                    )
                }
                ("evil", "/") | ("evil", "") | ("evil", "/evil.html") => {
                    PANE_SERVED_COUNT.fetch_add(1, Ordering::SeqCst);
                    build_artifact_response(
                        200,
                        "text/html; charset=utf-8",
                        Some(&pane_csp),
                        EVIL_HTML.to_vec(),
                    )
                }
                ("other", "/run") => build_artifact_response(
                    200,
                    "text/html; charset=utf-8",
                    Some(&run_csp),
                    OTHER_ARTIFACT_HTML.to_vec(),
                ),
                ("other", "/") | ("other", "/secret") => build_artifact_response(
                    200,
                    "text/plain; charset=utf-8",
                    Some(&pane_csp),
                    b"other-artifact-secret".to_vec(),
                ),
                _ => build_artifact_response(
                    404,
                    "text/plain; charset=utf-8",
                    Some(&strict_404_csp),
                    b"Not found".to_vec(),
                ),
            }
        }

fn expected_app_origin_any<R: tauri::Runtime>(app: &AppHandle<R>) -> (String, ()) {
    #[cfg(dev)]
    if let Some(dev_url) = app.config().build.dev_url.as_ref() {
        return (dev_url.origin().ascii_serialization(), ());
    }
    let _ = app;
    ("tauri://localhost".to_string(), ())
}

/// Starts the self-test driver when PARLEY_SPIKE_SELFTEST=1 (spike builds only).
pub(crate) fn maybe_start_selftest(app: &AppHandle) {
    if std::env::var("PARLEY_SPIKE_SELFTEST").as_deref() == Ok("1") {
        crate::selftest::start_selftest(app.clone());
    }
}

pub(crate) fn record_blocked_nav(url: &str) {
    if let Ok(mut list) = BLOCKED_MAIN_NAVS.lock() {
        if list.len() < 64 {
            list.push(url.to_string());
        }
    }
}
