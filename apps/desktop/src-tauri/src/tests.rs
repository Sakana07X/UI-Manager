mod baseline;
mod binding;
mod skill;
mod update;
use crate::{diagnostics, project};
use serde_json::{Value, json};
use tauri::test::{get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;
mod staged;

pub(crate) fn mock_app() -> tauri::App<tauri::test::MockRuntime> {
    mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            project::workspace_doctor,
            diagnostics::desktop_status,
            crate::picker::desktop_set_locale,
            project::history::project_reopen,
            project::history::project_forget,
            project::project_choose,
            project::discovery::project_pick,
            project::project_setup,
            project::preview_initial_layout,
            project::confirm_initial_layout,
            project::preview::project_preview,
            project::intake::intake_choose,
            project::intake::intake_copy,
            project::intake::intake_candidate,
            project::intake::intake_commit,
            project::intake::intake_cancel,
            project::intake::intake_list,
            project::intake::project_icon_search,
            project::project_cli,
            project::project_mcp,
            project::skill::project_skill_preview,
            project::skill::project_skill_install,
            project::binding::project_binding_scan,
            project::binding::project_binding_preview,
            project::binding::project_binding_apply,
            project::binding::project_binding_undo_preview,
            project::binding::project_binding_undo,
            project::project_review,
            project::studio
        ])
        .build(tauri::generate_context!())
        .unwrap()
}
pub(crate) fn request(cmd: &str, url: &str, args: Value) -> InvokeRequest {
    InvokeRequest {
        cmd: cmd.into(),
        callback: tauri::ipc::CallbackFn(0),
        error: tauri::ipc::CallbackFn(1),
        url: url.parse().unwrap(),
        body: tauri::ipc::InvokeBody::Json(args),
        headers: Default::default(),
        invoke_key: tauri::test::INVOKE_KEY.into(),
    }
}
#[test]
fn ipc_rejects_missing_session_and_renderer_paths() {
    let app = mock_app();
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();

    let call =
        |cmd: &str, url: &str, args: Value| get_ipc_response(&webview, request(cmd, url, args));
    let invoke = |data| call("workspace_doctor", "http://tauri.localhost", data);
    assert!(invoke(json!({"path":"unapproved"})).is_err());
    assert!(call("workspace_doctor", "https://example.invalid", json!({})).is_err());
    let status = call("desktop_status", "http://tauri.localhost", json!({}))
        .unwrap()
        .deserialize::<Value>()
        .unwrap();
    assert_eq!(status["updates"], "unconfigured");
    if let Ok(id) = std::env::var("UIM_SOURCE_ID") {
        assert_eq!(id.len(), 12);
        assert_eq!(status["sourceId"], id);
    } else {
        assert!(status["sourceId"].is_null());
    }
    assert_eq!(status["usage"], Value::Null);

    assert!(status["project"].is_null());
    assert!(invoke(json!({})).is_err());
    assert!(invoke(json!({"projectId":"unselected"})).is_err());

    assert_eq!(status["recentProjects"], json!([]));
}

#[test]
fn only_main_can_set_a_string_locale() {
    let app = mock_app();
    let main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let other = tauri::WebviewWindowBuilder::new(&app, "other", Default::default())
        .build()
        .unwrap();
    let call = |cmd: &str, url: &str, args: Value| get_ipc_response(&main, request(cmd, url, args));
    let url = "http://tauri.localhost";
    assert!(call("desktop_set_locale", url, json!(["en"])).is_err());
    for lang in ["zh", "en"] {
        assert!(
            call(
                "desktop_set_locale",
                "http://tauri.localhost",
                json!({"locale":lang})
            )
            .is_ok()
        );
    }
    for value in [json!("other"), json!({"zh":null}), json!(1), Value::Null] {
        assert!(call("desktop_set_locale", url, json!({"locale":value})).is_err());
    }
    for (cmd, args) in [
        ("desktop_set_locale", json!({"locale":"en"})),
        ("project_forget", json!({"key":"a".repeat(32)})),
        ("project_reopen", json!({"key":"a".repeat(32)})),
    ] {
        assert!(get_ipc_response(&other, request(cmd, url, args)).is_err());
    }
}
#[test]
fn strict_requests() {
    let app = mock_app();
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();

    let call =
        |cmd: &str, url: &str, args: Value| get_ipc_response(&webview, request(cmd, url, args));
    let url = "http://tauri.localhost";
    for cmd in ["project_reopen", "project_forget"] {
        assert!(call(cmd, url, json!({"key":"invalid"})).is_err());
        assert!(call(cmd, url, json!({"key":"a".repeat(32),"path":"extra"})).is_err());
    }
    assert!(
        call(
            "desktop_set_locale",
            url,
            json!({"locale":"en","text":"other"})
        )
        .is_err()
    );
    for command in COMMANDS {
        assert!(
            call(
                command,
                "http://tauri.localhost",
                json!({"path":"unapproved"})
            )
            .is_err()
        );
    }
    assert!(call("project_choose", "https://example.invalid", json!({})).is_err());
}

const COMMANDS: &[&str] = &[
    "project_choose",
    "project_pick",
    "project_setup",
    "preview_initial_layout",
    "confirm_initial_layout",
    "project_cli",
    "project_mcp",
    "project_skill_preview",
    "project_skill_install",
    "project_binding_scan",
    "project_binding_preview",
    "project_binding_apply",
    "project_binding_undo_preview",
    "project_binding_undo",
    "project_preview",
    "intake_choose",
    "intake_copy",
    "intake_candidate",
    "intake_commit",
    "intake_cancel",
    "intake_list",
    "project_icon_search",
    "project_review",
    "studio",
    "orders_preview",
    "orders_review",
];
#[test]
#[ignore = "staged release acceptance: run via tools/windows/test.mjs"]
fn staged_package() {
    staged::run()
}

#[cfg(windows)]
#[test]
fn main_window_has_one_resizable_app_bar() {
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let windows = &context.config().app.windows;
    assert_eq!(windows.len(), 1);
    let window = &windows[0];
    assert_eq!(window.label, "main");
    assert!(
        !window.decorations
            && window.resizable
            && window.maximizable
            && window.minimizable
            && window.closable
    );
    assert!(
        window.theme.is_none(),
        "Appearance must still follow the Windows setting"
    );
    titlebar_permissions();
}
fn titlebar_permissions() {
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let cap = config["app"]["security"]["capabilities"]
        .as_array()
        .unwrap()
        .iter()
        .find(|cap| cap["identifier"] == "windows-titlebar")
        .unwrap();
    assert_eq!(cap["windows"], json!(["main"]));
    assert_eq!(cap["platforms"], json!(["windows"]));
    assert!(cap.get("remote").is_none());
    assert_eq!(
        cap["permissions"],
        json!([
            "core:window:allow-minimize",
            "core:window:allow-toggle-maximize",
            "core:window:allow-close",
            "core:window:allow-start-dragging",
            "core:window:allow-is-maximized",
            "core:window:allow-is-focused"
        ])
    );
}
