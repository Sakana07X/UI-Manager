use super::*;
use project::Companion::{Cli, Mcp};
use std::{fs, path::Path};
pub(super) fn run() {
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

    check_files(temp.path(), &root, &managed);
    check_report(&root, &managed);
    check_access(&root, &managed, &home);
    let project = project::Project::open(&managed, &home).unwrap();
    baseline::acceptance(temp.path(), &home);
    skill::acceptance(temp.path(), &home);
    binding::acceptance(temp.path(), &home);
    project::binding::failure_tests(temp.path(), &home);
    project::discovery::acceptance(temp.path(), &home, &managed);
    project::intake::acceptance(&project, temp.path());

    let selected = project.describe().unwrap();
    let id = selected["id"].as_str().unwrap();
    review(&project, id);
    studio(&project, id);
    setup(temp.path(), &home);
}
fn check_files(temp: &Path, root: &Path, managed: &Path) {
    // Only synthetic directories are changed; these files are never run.
    let cli_only = temp.join("cli-only");
    let mcp_only = temp.join("mcp-only");
    fs::create_dir(&cli_only).unwrap();
    fs::create_dir(&mcp_only).unwrap();
    let cli = "ui-manager.exe";
    let mcp = "ui-manager-mcp.exe";
    fs::copy(root.join(cli), cli_only.join(cli)).unwrap();
    fs::copy(root.join(mcp), mcp_only.join(mcp)).unwrap();
    let companions = |folder: &std::path::Path| {
        let report = serde_json::to_value(diagnostics::report(managed, folder)).unwrap();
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

    assert!(Cli.record(&cli_only, managed).is_ok());
    assert!(Mcp.record(&cli_only, managed).is_err());
    assert!(Mcp.record(&mcp_only, managed).is_ok());
    assert!(Cli.record(&mcp_only, managed).is_err());
}

fn check_report(root: &Path, managed: &Path) {
    let report = serde_json::to_value(diagnostics::report(managed, root)).unwrap();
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
}

fn check_access(root: &Path, managed: &Path, home: &Path) {
    assert!(project::Project::open(managed, &managed.join("data")).is_err());
    assert!(project::Project::open(&root.join("workspace"), home).is_err());
    let project = project::Project::open(managed, home).unwrap();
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

    handoff(&project, id, root, managed);
}
fn handoff(project: &project::Project, id: &str, root: &Path, managed: &Path) {
    for (program, op, file) in [
        (Cli, "show cli", "ui-manager.exe"),
        (Mcp, "show mcp", "ui-manager-mcp.exe"),
    ] {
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
}
fn review(project: &project::Project, id: &str) {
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
}
fn studio(project: &project::Project, id: &str) {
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
    undo(studio, applied, initial);
}
fn undo(studio: impl Fn(&str, Value) -> Value, applied: Value, initial: Value) {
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
}
fn setup(temp: &Path, home: &Path) {
    let vue = temp.join("existing");
    fs::create_dir_all(vue.join("src/views")).unwrap();
    fs::write(
        vue.join("package.json"),
        r#"{"name":"portal","dependencies":{"vue":"^3.5.0"}}"#,
    )
    .unwrap();
    let view = vue.join("src/views/Home.vue");
    let original = "<template><main>My content</main></template>";
    fs::write(&view, original).unwrap();
    let pending = project::Project::open(&vue, home).unwrap();
    let plan = pending.describe().unwrap();
    assert_eq!(plan["ready"], false);
    let id = plan["id"].as_str().unwrap();
    for program in [Cli, Mcp] {
        assert!(pending.handoff(id, program, |_, _| panic!()).is_err());
    }
    apply(pending, &plan, &vue, &view, original);
}
fn apply(mut pending: project::Project, plan: &Value, vue: &Path, view: &Path, original: &str) {
    let id = plan["id"].as_str().unwrap();
    let token = plan["review"].as_str().unwrap();
    assert!(pending.setup(id, "stale", |_, _| panic!()).is_err());
    assert_eq!(
        pending.setup(id, token, |_, _| false).unwrap_err(),
        "operation cancelled"
    );
    assert!(!vue.join(".ui-manager.json").exists() && !vue.join(".ui-manager").exists());
    fs::write(view, "<template>Concurrent edit</template>").unwrap();
    assert_eq!(
        pending.setup(id, token, |_, _| panic!()).unwrap_err(),
        "STALE_REVISION"
    );
    fs::write(view, original).unwrap();
    let ready = pending
        .setup(id, token, |_, op| op == "setup project")
        .unwrap();
    assert_eq!(ready["ready"], true);
    assert_eq!(ready["id"], id);
    assert!(vue.join(".ui-manager.json").is_file() && vue.join(".ui-manager/lock.json").is_file());
    assert_eq!(fs::read_to_string(view).unwrap(), original);
    assert!(pending.setup(id, token, |_, _| panic!()).is_err());
}
