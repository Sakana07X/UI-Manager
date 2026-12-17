mod baseline;
mod binding;
mod skill;
mod update;
use crate::{diagnostics, project};
use serde_json::{Value, json};
use tauri::test::{get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;

#[test]
fn ipc_rejects_missing_session_and_renderer_paths() {
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            project::workspace_doctor,
            diagnostics::desktop_status,
            crate::update::desktop_update_inspect_offline,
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
        .unwrap();
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let call = |cmd: &str, url: &str, args: Value| {
        get_ipc_response(
            &webview,
            InvokeRequest {
                cmd: cmd.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: url.parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            },
        )
    };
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
    for command in [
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
    ] {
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

#[test]
#[ignore = "staged release acceptance: run via tools/windows/test.mjs"]
fn staged_package() {
    use std::fs;
    let root = diagnostics::base().unwrap();
    let stage = root.parent().unwrap();
    assert_eq!(stage.file_name().unwrap(), "windows-stage-test");
    let temp = tempfile::tempdir_in(stage).unwrap();
    let home = temp.path().join("data");
    let managed = temp.path().join("workspace");
    for name in project::manifest().unwrap().keys() {
        let bytes = project::verified(&root, name).unwrap();
        if name.starts_with("workspace/") {
            let path = temp.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, bytes).unwrap();
        }
    }
    // Only synthetic directories are changed; these files are never run.
    let cli_only = temp.path().join("cli-only");
    let mcp_only = temp.path().join("mcp-only");
    fs::create_dir(&cli_only).unwrap();
    fs::create_dir(&mcp_only).unwrap();
    let cli = "ui-manager.exe";
    let mcp = "ui-manager-mcp.exe";
    fs::copy(root.join(cli), cli_only.join(cli)).unwrap();
    fs::copy(root.join(mcp), mcp_only.join(mcp)).unwrap();
    let companions = |folder: &std::path::Path| {
        let report = serde_json::to_value(diagnostics::report(&managed, folder)).unwrap();
        ["cli", "mcp"].map(|key| report["checks"][key].as_bool().unwrap())
    };
    assert_eq!(companions(&cli_only), [true, false]);
    assert!(project::verified(&cli_only, cli).is_ok());
    assert!(project::verified(&cli_only, mcp).is_err());
    assert_eq!(companions(&mcp_only), [false, true]);
    assert!(project::verified(&mcp_only, mcp).is_ok());
    fs::write(mcp_only.join(cli), b"not the bundled CLI").unwrap();
    assert!(project::verified(&mcp_only, cli).is_err());
    assert_eq!(
        companions(&mcp_only),
        [false, true],
        "a valid MCP does not authenticate a different CLI"
    );

    use project::Companion::{Cli, Mcp};
    assert!(Cli.record(&cli_only, &managed).is_ok());
    assert!(Mcp.record(&cli_only, &managed).is_err());
    assert!(Mcp.record(&mcp_only, &managed).is_ok());
    assert!(Cli.record(&mcp_only, &managed).is_err());

    let report = serde_json::to_value(diagnostics::report(&managed, &root)).unwrap();
    assert_eq!(report["scope"], "selected-workspace");
    assert_eq!(report["layoutDetail"]["reason"], "ok");
    assert_eq!(
        report["layoutDetail"]["matchedCount"],
        report["layoutDetail"]["expectedCount"]
    );
    assert_eq!(report["checks"].as_object().unwrap().len(), 6);
    assert!(
        report["checks"]
            .as_object()
            .unwrap()
            .values()
            .all(|v| v == true),
        "{report}"
    );
    assert!(project::Project::open(&managed, &managed.join("data")).is_err());
    assert!(project::Project::open(&root.join("workspace"), &home).is_err());
    let project = project::Project::open(&managed, &home).unwrap();
    let selected = project.describe().unwrap();
    assert_eq!(selected["ready"], true);
    let id = selected["id"].as_str().unwrap();
    assert!(!selected.to_string().contains("windows-stage-test"));
    assert!(
        project
            .run("stale", "studio read", json!({}), true, |_, _| panic!())
            .is_err()
    );
    assert!(
        project
            .run(
                id,
                "context",
                json!({"pageId":"nonexistent"}),
                false,
                |_, _| panic!()
            )
            .is_err()
    );
    for (program, op, file) in [(Cli, "show cli", cli), (Mcp, "show mcp", mcp)] {
        assert!(
            project
                .handoff("expired", program, |_, _| panic!())
                .is_err()
        );
        assert_eq!(
            project.handoff(id, program, |_, _| false).unwrap_err(),
            "operation cancelled"
        );
        let handoff = project
            .handoff(id, program, |_, action| action == op)
            .unwrap();
        let cmd = std::path::Path::new(handoff["command"].as_str().unwrap());
        assert_eq!(
            cmd.canonicalize().unwrap(),
            root.join(file).canonicalize().unwrap()
        );
        assert_eq!(handoff["args"].as_array().unwrap().len(), 2);
        assert_eq!(handoff["args"][0], "--workspace-dir");
        assert_eq!(
            std::path::Path::new(handoff["args"][1].as_str().unwrap())
                .canonicalize()
                .unwrap(),
            managed.canonicalize().unwrap()
        );
        assert!(!project.describe().unwrap().to_string().contains(file));
    }
    baseline::acceptance(temp.path(), &home);
    skill::acceptance(temp.path(), &home);
    binding::acceptance(temp.path(), &home);
    project::binding::failure_tests(temp.path(), &home);
    project::discovery::acceptance(temp.path(), &home, &managed);
    project::intake::acceptance(&project, temp.path());
    let review = |op: &str, data: Value| {
        project
            .run(id, op, data, false, |_, op| op == "review add")
            .unwrap()
    };
    let _context = review("context", json!({"pageId":"connect"}));
    let data = json!({"pageId":"connect","message":"Check spacing"});
    assert_eq!(
        project
            .run(id, "review add", data.clone(), false, |_, _| false)
            .unwrap_err(),
        "operation cancelled"
    );
    let list = review("review pull", json!({"pageId":"connect"}));
    assert!(!list.to_string().contains("Check spacing"));
    review("review add", data);
    let list = review("review pull", json!({"pageId":"connect"}));
    assert!(list.to_string().contains("Check spacing"));
    let projection = review(
        "review pull",
        json!({"pageId":"connect","includeResolved":true}),
    );
    assert!(
        projection["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["message"] == "Check spacing" && row["slot"].is_null())
    );
    assert!(matches!(
        projection["validation"]["status"].as_str(),
        Some("unknown" | "current" | "stale")
    ));
    let studio = |op: &str, data: Value| {
        project
            .run(id, op, data, true, |_, op| {
                matches!(op, "studio apply" | "studio undo")
            })
            .unwrap()
    };
    let initial = studio("studio read", json!({}));
    let mut draft = initial["draft"].clone();
    let page = draft["pages"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|page| page["id"] == "connect")
        .unwrap();
    page["regions"]["main"].as_array_mut().unwrap().swap(0, 1);
    let preview = studio(
        "studio preview",
        json!({"base":initial["revision"],"draft":draft}),
    );
    let refused = json!({"approved":true,"base":initial["revision"],"review":preview["review"],"draft":draft});
    assert_eq!(
        project
            .run(id, "studio apply", refused, true, |_, _| false)
            .unwrap_err(),
        "operation cancelled"
    );
    assert_eq!(studio("studio read", json!({}))["draft"], initial["draft"]);
    let applied = studio(
        "studio apply",
        json!({"approved":true,"base":initial["revision"],"review":preview["review"],"draft":draft}),
    );
    assert_ne!(initial["revision"], applied["revision"]);
    let back = studio(
        "studio preview",
        json!({"base":applied["revision"],"undo":true}),
    );
    studio(
        "studio undo",
        json!({"approved":true,"base":applied["revision"],"review":back["review"]}),
    );
    let restored = studio("studio read", json!({}));
    assert_eq!(initial["draft"], restored["draft"]);

    let vue = temp.path().join("existing");
    fs::create_dir_all(vue.join("src/views")).unwrap();
    fs::write(
        vue.join("package.json"),
        r#"{"name":"portal","dependencies":{"vue":"^3.5.0"}}"#,
    )
    .unwrap();
    let view = vue.join("src/views/Home.vue");
    let original = "<template><main>My content</main></template>";
    fs::write(&view, original).unwrap();
    let mut pending = project::Project::open(&vue, &home).unwrap();
    let plan = pending.describe().unwrap();
    assert_eq!(plan["ready"], false);
    let id = plan["id"].as_str().unwrap();
    for program in [Cli, Mcp] {
        assert!(pending.handoff(id, program, |_, _| panic!()).is_err());
    }
    let token = plan["review"].as_str().unwrap();
    assert!(pending.setup(id, "stale", |_, _| panic!()).is_err());
    assert_eq!(
        pending.setup(id, token, |_, _| false).unwrap_err(),
        "operation cancelled"
    );
    assert!(!vue.join(".ui-manager.json").exists() && !vue.join(".ui-manager").exists());
    fs::write(&view, "<template>Concurrent edit</template>").unwrap();
    assert_eq!(
        pending.setup(id, token, |_, _| panic!()).unwrap_err(),
        "STALE_REVISION"
    );
    fs::write(&view, original).unwrap();
    let ready = pending
        .setup(id, token, |_, op| op == "setup project")
        .unwrap();
    assert_eq!(ready["ready"], true);
    assert_eq!(ready["id"], id);
    assert!(vue.join(".ui-manager.json").is_file() && vue.join(".ui-manager/lock.json").is_file());
    assert_eq!(fs::read_to_string(view).unwrap(), original);
    assert!(pending.setup(id, token, |_, _| panic!()).is_err());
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
