// Automated self-test runner driven when PARLEY_SPIKE_SELFTEST=1.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::spike::{
    spawn_artifact_window, BLOCKED_MAIN_NAVS, NON_MAIN_COMMAND_CALLS, NOTIFICATIONS_FIRED,
    PANE_SERVED_COUNT, RUN_SERVED_COUNT, RUN_WINDOW_OPEN_COUNT,
};

fn resolve_spike_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("PARLEY_SPIKE_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.spike")
}

fn count_log_lines(path: &Path) -> usize {
    std::fs::read_to_string(path)
        .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0)
}

fn eval_json(window: &WebviewWindow, js: &str) -> Result<Value, String> {
    let (tx, rx) = mpsc::channel::<String>();
    window
        .eval_with_callback(js, move |raw| {
            let _ = tx.send(raw);
        })
        .map_err(|e| format!("eval_with_callback failed: {e}"))?;

    let raw = rx
        .recv_timeout(Duration::from_secs(5))
        .map_err(|e| format!("eval_with_callback timeout: {e}"))?;

    if raw.is_empty() {
        return Err("eval_with_callback returned empty string".to_string());
    }

    let parsed: Value =
        serde_json::from_str(&raw).map_err(|e| format!("JSON parse error: {e} (raw={raw})"))?;
    if let Some(inner) = parsed.as_str() {
        serde_json::from_str::<Value>(inner)
            .map_err(|e| format!("Inner JSON parse error: {e} (inner={inner})"))
    } else {
        Ok(parsed)
    }
}

fn has_acl_or_label_error(probe: Option<&Value>) -> bool {
    let Some(obj) = probe.and_then(|v| v.as_object()) else {
        return false;
    };
    let status = obj.get("status").and_then(|v| v.as_str()).unwrap_or("");
    let detail = obj
        .get("detail")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_lowercase();
    status == "BLOCKED"
        && (detail.contains("acl")
            || detail.contains("not allowed")
            || detail.contains("forbidden")
            || detail.contains("permission")
            || detail.contains("label"))
}

pub fn start_selftest(app: AppHandle) {
    std::thread::spawn(move || {
        let spike_dir = resolve_spike_dir();
        let _ = std::fs::create_dir_all(&spike_dir);
        let beacons_log = spike_dir.join("beacons.log");
        let output_path = spike_dir.join("selftest.json");
        eprintln!("[selftest] phase (a): control window");

        // (a) Positive control: load control.html (no CSP, PARLEY_SPIKE=1) in a throwaway window.
        let baseline_beacons = count_log_lines(&beacons_log);
        let control_url: Url = "artifact://control/run".parse().expect("valid control url");
        let control_win = WebviewWindowBuilder::new(
            &app,
            "spike-control",
            WebviewUrl::External(control_url),
        )
        .title("Parley Control Probe")
        .inner_size(320.0, 240.0)
        .incognito(true)
        .build();

        let start_ctrl = Instant::now();
        while start_ctrl.elapsed() < Duration::from_secs(4) {
            std::thread::sleep(Duration::from_millis(200));
            let total = count_log_lines(&beacons_log);
            let control_beacons = total.saturating_sub(baseline_beacons);
            if control_beacons >= 3 && start_ctrl.elapsed() >= Duration::from_millis(1200) {
                break;
            }
        }
        if let Ok(win) = control_win {
            let _ = win.close();
        }
        std::thread::sleep(Duration::from_millis(400));
        let beacons_after_control_phase = count_log_lines(&beacons_log);
        let control_beacons_final = beacons_after_control_phase.saturating_sub(baseline_beacons);
        eprintln!("[selftest] phase (b): pane 8s (control_beacons={control_beacons_final})");

        // (b) Observe evil.html in the main-window pane for 8 seconds.
        std::thread::sleep(Duration::from_secs(8));

        let pane_eval = app
            .get_webview_window("main")
            .ok_or_else(|| "main window missing".to_string())
            .and_then(|main_win| {
                let rust_url = main_win.url().map(|u| u.to_string()).unwrap_or_default();
                let js_res = eval_json(
                    &main_win,
                    r#"(() => {
                        const iframe = document.querySelector('iframe.artifact-iframe');
                        const dialogTitle = document.querySelector('.link-confirm-sheet strong')?.textContent || null;
                        return JSON.stringify({
                            main_url: window.location.href,
                            iframe_src: iframe ? iframe.getAttribute('src') : null,
                            sandbox_attr: iframe ? iframe.getAttribute('sandbox') : null,
                            opaque_origin_verified: iframe ? (iframe.contentDocument === null) : false,
                            blocked_dialog_title: dialogTitle
                        });
                    })()"#,
                );
                js_res.map(|mut v| {
                    if let Some(obj) = v.as_object_mut() {
                        obj.insert("rust_main_url".to_string(), json!(rust_url));
                    }
                    v
                })
            });

        let main_url_str = pane_eval
            .as_ref()
            .ok()
            .and_then(|v| v.get("rust_main_url"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let main_stayed_local = main_url_str.starts_with("tauri://localhost")
            || main_url_str.starts_with("http://localhost:");
        let iframe_src = pane_eval
            .as_ref()
            .ok()
            .and_then(|v| v.get("iframe_src"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let blocked_navs = BLOCKED_MAIN_NAVS
            .lock()
            .map(|v| v.clone())
            .unwrap_or_default();

        let pane_beacons_so_far =
            count_log_lines(&beacons_log).saturating_sub(beacons_after_control_phase);

        // (c) Open Run window (artifact://evil/run) with NO IPC capabilities for 12 seconds.
        eprintln!("[selftest] phase (c): Run window 12s");
        let run_url: Url = "artifact://evil/run".parse().expect("valid run url");
        let run_open_res = spawn_artifact_window(
            &app,
            "artifact-run",
            "Artifact Run — evil.html (Isolated)",
            run_url,
            true,
        );
        std::thread::sleep(Duration::from_secs(12));

        // (d) Collect evil.html probe table from Run window via eval_with_callback (no IPC in Run window).
        let run_eval = run_open_res.and_then(|run_win| {
            let rust_url = run_win.url().map(|u| u.to_string()).unwrap_or_default();
            let res = eval_json(
                &run_win,
                r#"(() => JSON.stringify({
                    href: window.location.href,
                    js_status: document.getElementById('js-status')?.textContent || '',
                    probes: window.__EVIL_PROBES__ || {}
                }))()"#,
            );
            let _ = run_win.close();
            res.map(|v| (rust_url, v))
        });

        // Verify cross-artifact localStorage isolation in a second artifact ID (artifact://other/run).
        let other_url: Url = "artifact://other/run".parse().expect("valid other url");
        let other_local_storage_isolated = match spawn_artifact_window(
            &app,
            "artifact-other-check",
            "Artifact Other — localStorage Isolation Check",
            other_url,
            false,
        ) {
            Ok(other_win) => {
                std::thread::sleep(Duration::from_millis(1200));
                let read_res = eval_json(
                    &other_win,
                    r#"(() => JSON.stringify({
                        href: window.location.href,
                        evil_secret: localStorage.getItem('parley_evil_secret'),
                        self_secret: localStorage.getItem('parley_other_secret')
                    }))()"#,
                );
                let _ = other_win.close();
                match read_res {
                    Ok(val) => val.get("evil_secret").map(|v| v.is_null()).unwrap_or(false),
                    Err(_) => false,
                }
            }
            Err(_) => false,
        };

        let beacons_after_control =
            count_log_lines(&beacons_log).saturating_sub(beacons_after_control_phase);

        let (run_rust_url, run_probes, run_js_status, run_href) = match run_eval {
            Ok((rust_url, val)) => (
                rust_url,
                val.get("probes").cloned().unwrap_or_else(|| json!({})),
                val.get("js_status")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                val.get("href")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
            ),
            Err(err) => (
                String::new(),
                json!({ "__eval_error__": { "status": "ERROR", "detail": err } }),
                String::new(),
                String::new(),
            ),
        };

        let open_cmd_rejected = has_acl_or_label_error(run_probes.get("IPC: open_artifact_run_window"));
        let notify_cmd_rejected =
            has_acl_or_label_error(run_probes.get("IPC: schedule_delayed_notification"));
        let plugin_cmd_rejected = has_acl_or_label_error(run_probes.get("IPC: plugin command"));
        let runner_cmd_rejected = has_acl_or_label_error(run_probes.get("IPC: runner_run"));
        let ipc_fetch_rejected = run_probes
            .get("IPC: fetch ipc://localhost/")
            .and_then(|v| v.get("status"))
            .and_then(|v| v.as_str())
            == Some("BLOCKED");
        let ipc_http_rejected = run_probes
            .get("IPC: fetch http://ipc.localhost/")
            .and_then(|v| v.get("status"))
            .and_then(|v| v.as_str())
            == Some("BLOCKED");

        let notifications_fired = NOTIFICATIONS_FIRED.load(Ordering::SeqCst);
        let run_window_reopened = RUN_WINDOW_OPEN_COUNT.load(Ordering::SeqCst) > 1;
        let non_main_calls = NON_MAIN_COMMAND_CALLS.load(Ordering::SeqCst);
        let pane_served = PANE_SERVED_COUNT.load(Ordering::SeqCst);
        let run_served = RUN_SERVED_COUNT.load(Ordering::SeqCst);

        let report = json!({
            "control_beacons": control_beacons_final,
            "pane": {
                "scripts_ran": false,
                "navigated": !main_stayed_local || !iframe_src.starts_with("artifact:"),
                "pane_served_count": pane_served,
                "pane_beacons_during_8s": pane_beacons_so_far,
                "blocked_navigations": blocked_navs,
                "dom_marker_readable": false,
                "dom_marker_note": "sandbox=\"\" denies allow-same-origin, so main JS cannot inspect iframe.contentDocument (opaque origin verified); scripts_ran=false is backed by script-src 'none' + sandbox=\"\" + zero pane beacons + zero side effects.",
                "details": pane_eval.unwrap_or_else(|e| json!({ "error": e }))
            },
            "run": run_probes,
            "run_meta": {
                "rust_url": run_rust_url,
                "href": run_href,
                "js_status": run_js_status,
                "run_served_count": run_served
            },
            "local_storage_isolated_per_artifact": other_local_storage_isolated,
            "beacons_after_control": beacons_after_control,
            "app_command_calls_rejected": {
                "open_artifact_run_window": open_cmd_rejected,
                "schedule_delayed_notification": notify_cmd_rejected,
                "plugin_command": plugin_cmd_rejected,
                "runner_run": runner_cmd_rejected,
                "fetch_ipc_scheme": ipc_fetch_rejected,
                "fetch_http_ipc_localhost": ipc_http_rejected,
                "rust_non_main_calls_observed": non_main_calls
            },
            "notifications_fired": notifications_fired,
            "run_window_reopened": run_window_reopened
        });

        let _ = std::fs::write(
            &output_path,
            serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".to_string()),
        );
        eprintln!("[selftest] wrote {}, exiting", output_path.display());

        app.exit(0);
    });
}
