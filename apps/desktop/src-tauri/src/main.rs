#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod diagnostics;
mod picker;
mod project;
#[cfg(windows)]
mod taskbar;
#[cfg(test)]
mod tests;
#[cfg(windows)]
mod tray;
mod update;
#[cfg(test)]
mod updater_tests;

use diagnostics::desktop_status;
use project::{
    project_choose, project_cli, project_mcp, project_review, project_setup, studio,
    workspace_doctor,
};
use tauri::Manager;

fn main() {
    #[cfg(windows)]
    let mut icons = None;
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            app.add_capability(batch_access())?;
            #[cfg(windows)]
            if tray::install(app).is_err() {
                // A shell notification-area failure must not block startup.
                eprintln!("The Windows tray icon is unavailable");
            }
            Ok(())
        })
        .invoke_handler(handler())
        .build(tauri::generate_context!())
        .expect("UI Manager desktop initialization failed")
        .run(move |_app, event| {
            #[cfg(windows)]
            taskbar::on_event(_app, &event, &mut icons);
            if matches!(event, tauri::RunEvent::Exit) {
                project::preview::disconnect();
                project::intake::on_exit();
            }
        });
}

fn batch_access() -> tauri::ipc::CapabilityBuilder {
    tauri::ipc::CapabilityBuilder::new("local-batch-import")
        .window("main")
        .permission("allow-intake-choose-batch")
        .permission("allow-intake-commit-batch")
        .permission("allow-intake-cancel-batch")
}

fn handler() -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        workspace_doctor,
        desktop_status,
        picker::desktop_set_locale,
        project::history::project_reopen,
        project::history::project_forget,
        update::desktop_update_inspect_offline,
        studio,
        project_choose,
        project::discovery::project_pick,
        project_setup,
        project::preview_initial_layout,
        project::confirm_initial_layout,
        project_cli,
        project_mcp,
        project::skill::project_skill_preview,
        project::skill::project_skill_install,
        project::binding::project_binding_scan,
        project::binding::project_binding_preview,
        project::binding::project_binding_apply,
        project::binding::project_binding_undo_preview,
        project::binding::project_binding_undo,
        project_review,
        project::preview::project_preview,
        project::intake::intake_choose,
        project::intake::batch::intake_choose_batch,
        project::intake::batch::intake_commit_batch,
        project::intake::batch::intake_cancel_batch,
        project::intake::intake_copy,
        project::intake::intake_candidate,
        project::intake::intake_commit,
        project::intake::intake_cancel,
        project::intake::intake_list,
        project::intake::project_icon_search,
    ]
}
