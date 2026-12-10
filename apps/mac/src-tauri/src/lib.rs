// Ownership: Parley Mac shell — overlay title bar + sidebar vibrancy window, native menus, Keychain session,
// hide-on-close + Dock reopen, launch at login (default on), quit guard while sends are pending, main-only ACL-gated commands,
// and the runner supervisor (`runner.rs`, TR1).
mod runner;
#[cfg(feature = "spike")]
mod selftest;
#[cfg(feature = "spike")]
mod spike;

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Emitter, Manager, RunEvent, Url, Webview, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use tauri::State;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const KEYCHAIN_SERVICE: &str = "com.example.parley";
const KEYCHAIN_ACCOUNT: &str = "owner-device-session";
const MAX_SESSION_LEN: usize = 256;

/// Every app command rejects callers that are not the `main` webview (a missing capability alone
/// does not block app commands for custom-scheme pages; checked in Spike S-C).
pub(crate) fn require_main(webview: &Webview) -> Result<(), String> {
    require_main_label(webview.label())
}

/// The label check behind `require_main`, on its own so it can be tested without a window.
pub(crate) fn require_main_label(label: &str) -> Result<(), String> {
    if label == "main" {
        Ok(())
    } else {
        Err("Forbidden: only the main window may call this".to_string())
    }
}

fn keychain_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT).map_err(|_| "Keychain unavailable".to_string())
}

#[tauri::command]
fn session_get(webview: Webview) -> Result<Option<String>, String> {
    require_main(&webview)?;
    match keychain_entry()?.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err("Couldn't read the Keychain".to_string()),
    }
}

#[tauri::command]
fn session_set(webview: Webview, token: String) -> Result<(), String> {
    require_main(&webview)?;
    if token.len() < 16 || token.len() > MAX_SESSION_LEN || !token.is_ascii() {
        return Err("Invalid session".to_string());
    }
    keychain_entry()?
        .set_password(&token)
        .map_err(|_| "Couldn't write to the Keychain".to_string())
}

#[tauri::command]
fn session_clear(webview: Webview) -> Result<(), String> {
    require_main(&webview)?;
    match keychain_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Couldn't clear the Keychain".to_string()),
    }
}

/// How many owner messages are still unsent (set by the webview). Quit warns while this is non-zero.
#[derive(Default)]
struct PendingSends(AtomicUsize);

/// Set once the owner chose "Quit Anyway", so the exit guard lets the quit through.
#[derive(Default)]
struct ForceQuit(AtomicBool);

#[tauri::command]
fn set_pending_sends(webview: Webview, state: State<'_, PendingSends>, count: usize) -> Result<(), String> {
    require_main(&webview)?;
    state.0.store(count.min(10_000), Ordering::SeqCst);
    Ok(())
}

/// Quits now, or — when messages are still pending — asks first. Returns true when the quit was deferred to the dialog.
fn request_quit(app: &AppHandle) -> bool {
    let pending = app.state::<PendingSends>().0.load(Ordering::SeqCst);
    if pending == 0 || app.state::<ForceQuit>().0.load(Ordering::SeqCst) {
        return false;
    }
    show_main(app);
    let noun = if pending == 1 { "message hasn't" } else { "messages haven't" };
    let confirm_app = app.clone();
    app.dialog()
        .message(format!(
            "{pending} {noun} been sent yet. They are saved and will send when Parley opens again with a connection."
        ))
        .title("Quit Parley?")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Quit Anyway".into(), "Keep Open".into()))
        .show(move |quit| {
            if quit {
                confirm_app.state::<ForceQuit>().0.store(true, Ordering::SeqCst);
                confirm_app.exit(0);
            }
        });
    true
}

/// Only the app's own origin may load in the main window's top frame.
fn is_app_origin(app: &AppHandle, url: &Url) -> bool {
    #[cfg(dev)]
    if let Some(dev) = app.config().build.dev_url.as_ref() {
        return url.scheme() == dev.scheme()
            && url.host_str() == dev.host_str()
            && url.port_or_known_default() == dev.port_or_known_default();
    }
    let _ = app;
    url.scheme() == "tauri" && url.host_str() == Some("localhost") && url.port().is_none()
}

fn emit_blocked(app: &AppHandle, url: &Url) {
    #[cfg(feature = "spike")]
    spike::record_blocked_nav(url.as_str());
    if matches!(url.scheme(), "https" | "http") {
        let _ = app.emit_to("main", "parley:blocked-navigation", serde_json::json!({ "url": url.as_str() }));
    }
}

fn item(app: &AppHandle, id: &str, label: &str, accel: Option<&str>) -> tauri::Result<tauri::menu::MenuItem<Wry>> {
    let mut b = MenuItemBuilder::with_id(id, label);
    if let Some(a) = accel {
        b = b.accelerator(a);
    }
    b.build(app)
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let app_menu = SubmenuBuilder::new(app, "Parley")
        .item(&PredefinedMenuItem::about(app, Some("About Parley"), None)?)
        .separator()
        .item(&item(app, "settings", "Settings…", Some("CmdOrCtrl+,"))?)
        .item(&item(app, "invite", "Invite Your Agents…", None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&item(app, "quit", "Quit Parley", Some("CmdOrCtrl+Q"))?)
        .build()?;
    let edit_menu = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;
    let room_menu = SubmenuBuilder::new(app, "Room")
        .item(&item(app, "new-room", "New Room…", Some("CmdOrCtrl+N"))?)
        .item(&item(app, "focus-composer", "New Message", Some("CmdOrCtrl+J"))?)
        .item(&item(app, "make", "Make…", Some("CmdOrCtrl+Shift+M"))?)
        .item(&item(app, "ask", "Ask Everyone…", Some("CmdOrCtrl+Shift+A"))?)
        .separator()
        .item(&item(app, "library", "Library", Some("CmdOrCtrl+L"))?)
        .build()?;
    let view_menu = SubmenuBuilder::new(app, "View")
        .item(&item(app, "palette", "Command Palette…", Some("CmdOrCtrl+K"))?)
        .item(&item(app, "sidebar", "Toggle Sidebar", Some("CmdOrCtrl+\\"))?)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;
    let window_menu = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;
    MenuBuilder::new(app)
        .items(&[&app_menu, &edit_menu, &room_menu, &view_menu, &window_menu])
        .build()
}

/// Launch at login defaults ON: enabled once on first run; afterwards the Settings switch owns it.
fn first_run_autostart(app: &AppHandle) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let flag = dir.join("first-run-done");
    if flag.exists() {
        return;
    }
    let _ = std::fs::create_dir_all(&dir);
    let _ = app.autolaunch().enable();
    let _ = std::fs::write(flag, b"1");
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init());

    #[cfg(feature = "spike")]
    let builder = builder.register_uri_scheme_protocol("artifact", spike::artifact_protocol);

    #[cfg(not(feature = "spike"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        session_get,
        session_set,
        session_clear,
        set_pending_sends,
        runner::runner_status,
        runner::runner_run,
        runner::runner_cancel,
        runner::runner_pick_binary,
        runner::runner_set_switches,
        runner::runner_resume
    ]);
    #[cfg(feature = "spike")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        session_get,
        session_set,
        session_clear,
        set_pending_sends,
        runner::runner_status,
        runner::runner_run,
        runner::runner_cancel,
        runner::runner_pick_binary,
        runner::runner_set_switches,
        runner::runner_resume,
        spike::schedule_delayed_notification,
        spike::open_artifact_run_window
    ]);

    let app = builder
        .manage(PendingSends::default())
        .manage(ForceQuit::default())
        .manage(runner::RunnerState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            runner::sweep_leftovers(&handle);
            let config = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .cloned()
                .ok_or("main window config missing")?;
            let nav_app = handle.clone();
            let win_app = handle.clone();
            WebviewWindowBuilder::from_config(&handle, &config)?
                .on_navigation(move |url| {
                    #[cfg(feature = "spike")]
                    if url.scheme() == "artifact" {
                        return true;
                    }
                    let ok = is_app_origin(&nav_app, url);
                    if !ok {
                        emit_blocked(&nav_app, url);
                    }
                    ok
                })
                .on_new_window(move |url, _features| {
                    emit_blocked(&win_app, &url);
                    NewWindowResponse::Deny
                })
                .build()?;

            app.set_menu(build_menu(&handle)?)?;
            let menu_app = handle.clone();
            app.on_menu_event(move |_app, event| {
                let id = event.id().0.clone();
                if id == "quit" {
                    if !request_quit(&menu_app) {
                        menu_app.exit(0);
                    }
                    return;
                }
                show_main(&menu_app);
                let _ = menu_app.emit_to("main", "parley:menu", id);
            });

            first_run_autostart(&handle);

            #[cfg(feature = "spike")]
            spike::maybe_start_selftest(&handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Parley");

    app.run(|handle, event| match event {
        RunEvent::Reopen { has_visible_windows, .. } => {
            if !has_visible_windows {
                show_main(handle);
            }
        }
        // Dock > Quit and other system quits: same guard as the menu item (code is None for user-initiated exits).
        RunEvent::ExitRequested { code: None, api, .. } => {
            if request_quit(handle) {
                api.prevent_exit();
            }
        }
        // Any run still going dies with the app; its job is requeued by the server when the lease lapses.
        RunEvent::Exit => handle.state::<runner::RunnerState>().kill_all(),
        _ => {}
    });
}
