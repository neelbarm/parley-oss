// Tauri build script: every app command is declared in the app manifest so the ACL gates it
// (spike-only commands are declared only when the `spike` feature is on).
const APP_COMMANDS: &[&str] = &[
    "session_get",
    "session_set",
    "session_clear",
    "set_pending_sends",
    "runner_status",
    "runner_run",
    "runner_cancel",
    "runner_pick_binary",
    "runner_set_switches",
    "runner_resume",
];
const SPIKE_COMMANDS: &[&str] = &[
    "session_get",
    "session_set",
    "session_clear",
    "set_pending_sends",
    "runner_status",
    "runner_run",
    "runner_cancel",
    "runner_pick_binary",
    "runner_set_switches",
    "runner_resume",
    "open_artifact_run_window",
    "schedule_delayed_notification",
];

fn main() {
    let commands = if std::env::var_os("CARGO_FEATURE_SPIKE").is_some() { SPIKE_COMMANDS } else { APP_COMMANDS };
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run tauri-build");
}
