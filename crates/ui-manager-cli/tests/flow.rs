//! End-to-end subprocess contract: fresh isolated state and real CLI stdout/stderr.
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tempfile::TempDir;

mod support;
const EXE: &str = env!("CARGO_BIN_EXE_ui-manager");

struct Fixture {
    _dir: TempDir,
    project: PathBuf,
    state: PathBuf,
}
impl Fixture {
    fn new(target: &str) -> Self {
        let dir = tempfile::Builder::new()
            .prefix("commands-")
            .tempdir_in(Path::new(EXE).parent().unwrap())
            .unwrap();
        let state = dir.path().join("data");
        let project = dir.path().join("工作目录");
        fs::create_dir(&project).unwrap();
        support::seed_orders(&state);
        let s = Self {
            _dir: dir,
            project,
            state,
        };
        assert_eq!(
            s.invoke(&["new", "--target", target, "--recipe", "fixture-orders"])["target"],
            target
        );
        s
    }
    fn invoke(&self, args: &[&str]) -> Value {
        self.status(args, 0)
    }
    fn status(&self, args: &[&str], code: i32) -> Value {
        let output = ui_manager_core::captured_command(EXE)
            .args(args)
            .arg("--json")
            .current_dir(&self.project)
            .env("UI_MANAGER_HOME", &self.state)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(code), "{args:?}: {output:?}");
        if code == 0 {
            assert!(output.stderr.is_empty());
            serde_json::from_slice(&output.stdout).unwrap()
        } else {
            assert!(output.stdout.is_empty());
            serde_json::from_slice(&output.stderr).unwrap()
        }
    }
    fn read(&self, path: &str) -> String {
        fs::read_to_string(self.project.join(path)).unwrap()
    }
    fn change(&self, f: impl FnOnce(&mut Value)) {
        let mut data: Value = serde_json::from_str(&self.read(".ui-manager.json")).unwrap();
        f(&mut data);
        fs::write(
            self.project.join(".ui-manager.json"),
            serde_json::to_vec_pretty(&data).unwrap(),
        )
        .unwrap()
    }
}
#[test]
fn task_delta_reorder_deletion_fallback_pagination() {
    let app = Fixture::new("html");
    let first = app.invoke(&["context", "--page", "orders-list"]);
    let task = first["task"].as_str().unwrap();
    let base = first["rev"].as_str().unwrap();
    let ctx = |since: &str| {
        app.invoke(&[
            "context",
            "--page",
            "orders-list",
            "--task",
            task,
            "--since",
            since,
        ])
    };
    assert_eq!(ctx(base)["mode"], "unchanged");
    assert_eq!(ctx("expired")["reason"], "baseline-unavailable");
    assert_eq!(
        app.status(&["context", "--page", "order-detail", "--task", task], 1)["code"],
        "INVALID_ARGUMENT"
    );
    app.invoke(&["build", "--task", task]);
    let view = app.read("src/views/OrdersView.html");
    let part = app.invoke(&[
        "context",
        "--page",
        "orders-list",
        "--limit",
        "1",
        "--task",
        task,
    ]);
    assert_eq!(part["complete"], false);
    let cursor = part["cursor"].as_str().unwrap();
    let next = [
        "context",
        "--page",
        "orders-list",
        "--limit",
        "1",
        "--task",
        task,
        "--cursor",
        cursor,
    ];
    assert_eq!(app.invoke(&next), app.invoke(&next));
    app.change(|p| {
        p["pages"][0]["regions"]["main"]
            .as_array_mut()
            .unwrap()
            .swap(0, 1)
    });
    assert_eq!(app.status(&next, 2)["code"], "STALE_CURSOR");
    let delta = ctx(base);
    assert_eq!(delta["mode"], "delta");
    assert_eq!(delta["set"]["rows"][1][0], "toolbar");
    let changed = app.invoke(&["build", "--task", task]);
    assert_eq!(changed["rev"], delta["rev"]);
    assert_eq!(app.invoke(&["build", "--task", task])["changed"], json!([]));
    assert_eq!(view, app.read("src/views/OrdersView.html"));
    app.change(|p| {
        p["pages"][0]["regions"]["main"][1]["blocks"][0]
            .as_object_mut()
            .unwrap()
            .remove("interactions");
        p["pages"][0]["overlays"] = json!([])
    });
    let removed = ctx(delta["rev"].as_str().unwrap());
    assert_eq!(removed["remove"], json!(["overlays"]));
    let stats = app.invoke(&["stats", "--task", task]);
    assert!(stats["calls"].as_u64().unwrap() > 8);
    assert_eq!(stats["billing"], "unknown");
}
#[test]
fn html_backup_check_undo_and_review_freshness() {
    let app = Fixture::new("html");
    app.status(&["new"], 2);
    app.invoke(&["build"]);
    let original = app.read(".ui-manager.json");
    app.change(|b| {
        b["pages"][0]["regions"]["main"]
            .as_array_mut()
            .unwrap()
            .swap(0, 1)
    });
    app.invoke(&["build"]);
    assert_eq!(app.invoke(&["history", "undo"])["restored"], true);
    assert_eq!(app.read(".ui-manager.json"), original);
    app.invoke(&["build"]);
    let args = [
        "review",
        "add",
        "--page",
        "orders-list",
        "--slot",
        "toolbar",
        "--message",
        "Check toolbar",
    ];
    let note = app.invoke(&args);
    assert_eq!(
        app.invoke(&["review", "pull"])["items"][0]["slot"],
        "toolbar"
    );
    let id = note["reviewId"].as_str().unwrap();
    let run = || app.invoke(&["check", "--all"]);
    let checked = run();
    let resolve = |v: &Value, code| {
        app.status(
            &[
                "review",
                "resolve",
                "--id",
                id,
                "--rev",
                v["snapshot"].as_str().unwrap(),
            ],
            code,
        )
    };
    let path = "src/views/OrdersView.html";
    fs::write(app.project.join(path), app.read(path) + "\n").unwrap();
    assert_eq!(resolve(&checked, 2)["code"], "STALE_REVISION");
    let checked = run();
    assert_eq!(resolve(&checked, 0), resolve(&checked, 0));
    assert_eq!(app.invoke(&["review", "pull"])["items"], json!([]));
    fs::write(app.project.join("src/ui-gen/index.html"), "edited").unwrap();
    assert_eq!(app.status(&["build"], 2)["code"], "CONFLICT");
    assert_eq!(app.read("src/ui-gen/index.html"), "edited");
    assert!(
        fs::read_dir(app.project.join("src/ui-gen"))
            .unwrap()
            .flatten()
            .any(|e| e.path().extension().is_some_and(|s| s == "bak"))
    );
}
#[test]
fn vue_build_details_check_and_explicit_fix() {
    let app = Fixture::new("vue3");
    let page = app.invoke(&["context", "--page", "orders-list"]);
    let task = page["task"].as_str().unwrap();
    app.invoke(&["build", "--task", task]);
    let asset = |id: &str| {
        app.invoke(&[
            "context",
            "--page",
            "orders-list",
            "--task",
            task,
            "--asset",
            id,
        ])
    };
    assert_eq!(asset("ui-icon")["props"], json!(["name"]));
    assert!(asset("uupm-ux-35")["recommendation"].is_string());
    assert_eq!(
        app.invoke(&["icon", "search", "搜索"])["items"][0]["id"],
        "tabler:search"
    );
    let transition = json!({"kind":"transition","id":"test-transition","schemaVersion":1,"private":true,
       "pack":"private","version":"1","reduced":{"durationMs":0},"enter":{"durationMs":120}});
    fs::write(
        app.state.join("user-registry/test-transition.json"),
        transition.to_string(),
    )
    .unwrap();
    assert_eq!(
        app.invoke(&["motion", "get", "test-transition"])["reduced"]["durationMs"],
        0
    );
    let path = "src/components/Label.vue";
    let component = r#"<template><div class="flex"><p class="truncate">Label</p></div></template>"#;
    fs::write(app.project.join(path), component).unwrap();
    let diff = app.invoke(&["check", "--diff", "--file", path]);
    assert_eq!(diff["diff"].as_array().unwrap().len(), 1);
    assert_eq!(app.read(path), component);
    let fix = app.invoke(&["check", "--task", task, "--fix", "--file", path]);
    assert_eq!(fix["fixed"], json!([path]));
    assert!(app.read(path).contains("min-w-0"));
    assert_eq!(
        app.invoke(&["check", "--task", task, "--fix", "--file", path])["fixed"],
        json!([])
    );
    let check = app.invoke(&["check", "--all", "--task", task]);
    assert_eq!(check["status"], "pass");
    assert!(app.invoke(&["stats", "--task", task])["firstCheck"].is_object());
    fs::remove_file(app.project.join("tsconfig.json")).unwrap();
    assert_eq!(
        app.status(&["check", "--all"], 1)["details"]["status"],
        "incomplete"
    );
}
#[test]
fn preview_compose_obeys_precedence_and_never_writes() {
    let app = Fixture::new("html");
    let before = app.read(".ui-manager.json");
    let preview =
        |page: &str, query: &str| app.invoke(&["compose", "--page", page, "--query", query]);
    assert_eq!(preview("orders-list", "galactic")["source"], "existing");
    assert_eq!(preview("new-page", "订单筛选")["source"], "search");
    let fallback = preview("new-page", "galactic");
    assert_eq!(fallback["source"], "fallback");
    assert_eq!(fallback["preview"], true);
    assert_eq!(
        app.invoke(&[
            "compose",
            "--page",
            "new-page",
            "--recipe",
            "fixture-orders"
        ])["source"],
        "recipe"
    );
    app.status(&["compose", "--page", "new-page", "--recipe", "missing"], 1);
    app.status(&["compose", "--page", "../oops", "--query", "orders"], 1);
    assert_eq!(before, app.read(".ui-manager.json"));
    assert!(!app.project.join("src/ui-gen").exists());
}

#[test]
fn default_workspace_is_neutral_and_builds_without_order_data() {
    for target in ["vue3", "html"] {
        let dir = tempfile::Builder::new()
            .prefix("clean-init-")
            .tempdir_in(Path::new(EXE).parent().unwrap())
            .unwrap();
        let project = dir.path().join("project");
        let state = dir.path().join("state");
        fs::create_dir(&project).unwrap();
        let app = Fixture {
            _dir: dir,
            project,
            state,
        };
        let result = app.invoke(&["new", "--target", target, "--name", "Research & Design"]);
        assert_eq!(result["pages"], json!(["home"]));
        let brief = app.read(".ui-manager.json");
        assert!(!brief.contains("orders") && !brief.contains("fixture"));
        assert!(!app.project.join("src/orders.ts").exists());
        if target == "vue3" {
            assert!(app.read("index.html").contains("Research &amp; Design"))
        }
        assert_eq!(app.invoke(&["build"])["build"], "ok");
        assert_eq!(app.invoke(&["context", "--page", "home"])["page"], "home");
        assert_eq!(app.invoke(&["check", "--all"])["status"], "pass");
    }
}
