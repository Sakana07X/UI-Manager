use serde::Serialize;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use ui_manager_core::workspace_checks::{self, WorkspaceChecks};

use std::{collections::VecDeque, sync::Mutex, time::Instant};

// Only known command names, never payloads or errors. This bounded log is
// process-local; operation timing is not a token or account-usage estimate.
static EVENTS: Mutex<VecDeque<Value>> = Mutex::new(VecDeque::new());
pub fn record(command: &str, ok: bool, started: Instant) {
    let page = match command {
        "doctor"
        | "show cli"
        | "show mcp"
        | "preview project skill"
        | "install project skill"
        | "choose project"
        | "setup project"
        | "initial layout"
        | "preview initial layout" => "connect",
        "studio read" | "studio preview" | "studio apply" | "studio save" | "studio undo" => {
            "studio"
        }
        "review add" | "review pull" | "context" => "review",
        "intake stage" | "intake copy" | "intake candidate" | "intake commit" | "intake cancel" => {
            "settings"
        }
        "desktop_update_inspect_offline" => "settings",
        "icon search" => "library",
        _ => return,
    };
    if let Ok(mut log) = EVENTS.lock() {
        log.push_front(json!({"entry":"desktop","command":command,"page":page,
            "ok":ok,"duration":started.elapsed().as_millis().min(u64::MAX as u128) as u64}));
        log.truncate(8);
    }
}
/// Usage leaves this host only from a real measurement: a missing or unknown
/// figure stays `None` (JSON `null`) and never becomes a response byte count
/// or a `0`.
fn reported_usage() -> Value {
    Value::Null
}
fn activity() -> Value {
    let events = EVENTS.lock().map(|log| log.clone()).unwrap_or_default();
    json!({"events":events,"usage":reported_usage()})
}
/// The desktop status payload; `usage` is always present, so a reader can tell
/// an unknown figure (`null`) apart from an unused quota (`0`).
pub(crate) fn status_payload(
    version: String,
    source_id: Option<&str>,
    ready: bool,
    project: Value,
    updater: &Value,
) -> Value {
    json!({
        "appVersion": version,
        "sourceId": source_id,
        "usage": reported_usage(),
        "activity": activity(),
        "updates": "unconfigured",
        "updateInfo": crate::update::info(updater, ui_manager_core::storage::home()),
        "studio": if ready { "available" } else { "missing" },
        "project": project
    })
}

#[derive(Serialize)]
struct DesktopChecks {
    #[serde(flatten)]
    workspace: WorkspaceChecks,
    mcp: bool,
}

#[derive(Serialize)]
pub struct Doctor {
    kind: &'static str,
    scope: &'static str,
    checks: DesktopChecks,
    #[serde(rename = "skillStatus")]
    skill_status: Value,
    #[serde(rename = "layoutDetail")]
    layout_detail: workspace_checks::LayoutDetail,
}

pub fn base() -> Result<PathBuf, &'static str> {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_owned))
        .ok_or("desktop location unavailable")
}

pub fn no_args<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    request: &tauri::ipc::Request<'_>,
) -> Result<(), &'static str> {
    if window.label() != "main"
        || !matches!(request.body(), tauri::ipc::InvokeBody::Json(data) if data.as_object().is_some_and(|args| args.is_empty()))
    {
        return Err("invalid request");
    }
    Ok(())
}

pub fn report(root: &Path, desktop: &Path) -> Doctor {
    let (mut checks, layout_detail) =
        workspace_checks::inspect_detailed(root, &desktop.join("ui-manager.exe"));
    // A non-empty file is not evidence of the packaged CLI. Disclosure
    // independently repeats this check after the user approves the request.
    checks.cli = checks.cli && crate::project::verified(desktop, "ui-manager.exe").is_ok();
    Doctor {
        kind: "doctor",
        scope: "selected-workspace",
        checks: DesktopChecks {
            workspace: checks,
            mcp: crate::project::verified(desktop, "ui-manager-mcp.exe").is_ok(),
        },
        skill_status: json!({
            "codex": crate::project::skill::status(root, "codex"),
            "dshApp": crate::project::skill::status(root, "dsh"),
            "claude":crate::project::skill::status(root,"claude"),
            "opencode":crate::project::skill::status(root,"opencode"),
            "repository":crate::project::skill::repository(root)
        }),
        layout_detail,
    }
}

#[tauri::command]
pub async fn desktop_status<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value, &'static str> {
    no_args(&window, &request)?;
    let source_id = option_env!("UIM_SOURCE_ID").filter(|id| {
        id.len() == 12
            && id
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'A'..=b'F'))
    });
    let app = tauri::Manager::app_handle(&window);
    let updater = app
        .config()
        .plugins
        .0
        .get("updater")
        .cloned()
        .unwrap_or_default();
    let version = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let root = base()?;
        let ready = crate::project::manifest().is_ok_and(|files| {
            files.contains_key("bin/node.exe") && root.join("bin/node.exe").is_file()
        });
        let (project, recent) = crate::project::history::current()?;
        let mut status = status_payload(version, source_id, ready, project, &updater);
        status["recentProjects"] = recent;
        Ok(status)
    })
    .await
    .map_err(|_| "OPERATION_FAILED")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn doctor_reports_only_local_skill_states_and_verified_companions() {
        use crate::project::skill::publish;
        use std::fs;

        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let doctor = || serde_json::to_value(report(&root, &root)).unwrap();
        let repository = crate::project::skill::repository(&root);
        let expected = |codex: &str, dsh: &str| json!({"codex":codex,"dshApp":dsh,"claude":"new","opencode":"new","repository":repository});
        let empty = doctor();
        assert_eq!(empty["checks"]["mcp"], false);
        assert!(empty["checks"]["cli"].is_boolean());
        assert_eq!(empty["skillStatus"], expected("new", "new"));
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        fs::write(root.join("ui-manager-mcp.exe"), b"tampered").unwrap();
        assert_eq!(doctor()["checks"]["mcp"], false);
        for client in ["codex", "dsh"] {
            publish(&root, client, || Ok(()), || Ok(Value::Null)).unwrap();
        }
        let status = || doctor()["skillStatus"].clone();
        assert_eq!(status(), expected("exact", "exact"));
        let shadow = root.join(".dsh/skills/ui-manager.md");
        fs::write(&shadow, b"shadow").unwrap();
        assert_eq!(status()["dshApp"], "conflict");
        fs::remove_file(shadow).unwrap();
        let folder = root.join(".agents/skills/ui-manager");
        fs::write(folder.join("extra"), b"private").unwrap();
        assert_eq!(status(), expected("conflict", "exact"));
        fs::remove_file(folder.join("extra")).unwrap();
        fs::remove_file(folder.join("SKILL.md")).unwrap();
        fs::write(root.join(".dsh/skills/ui-manager/SKILL.md"), b"changed").unwrap();
        assert_eq!(status(), expected("conflict", "conflict"));
    }

    #[cfg(windows)]
    #[test]
    fn doctor_rejects_linked_skill_directories() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        std::fs::create_dir(root.join("elsewhere")).unwrap();
        let linked = std::process::Command::new("cmd")
            .current_dir(temp.path())
            .args(["/D", "/C", "mklink", "/J", ".agents", "elsewhere"])
            .output()
            .expect("run mklink /J");
        assert!(
            linked.status.success(),
            "mklink /J failed: {}",
            String::from_utf8_lossy(&linked.stderr)
        );
        assert_eq!(crate::project::skill::status(&root, "codex"), "conflict");
    }

    #[test]
    fn logs_only_bounded_known_operations() {
        for _ in 0..10 {
            record("studio read", true, Instant::now());
        }
        record("private request", false, Instant::now());
        let events = activity();
        assert_eq!(events["events"].as_array().unwrap().len(), 8);
        assert!(!events.to_string().contains("private"));
        assert_eq!(events["usage"], Value::Null);
    }

    #[test]
    fn unknown_usage_stays_null_and_is_never_estimated() {
        record("doctor", true, Instant::now());
        let events = activity();
        let usage = events.get("usage").expect("activity publishes usage");
        assert!(usage.is_null(), "unknown usage stays null: {usage}");
        assert_ne!(usage, &json!(0), "an unknown figure is not zero tokens");
        let status = status_payload("0.0.0".into(), None, false, Value::Null, &Value::Null);
        assert_eq!(status["updates"], "unconfigured");
        assert_eq!(status["updateInfo"]["mode"], "offline-only");
        assert_eq!(status["updateInfo"]["pubkeyInvalid"], false);
        assert!(status["updateInfo"]["offlineRelease"]["staged"].is_array());
        let top = status.get("usage").expect("status publishes usage");
        assert_eq!(top, &Value::Null);
        assert_ne!(top, &json!(0));
        for event in events["events"].as_array().unwrap() {
            assert!(event.get("usage").is_none() && event.get("bytes").is_none());
        }
    }
}
