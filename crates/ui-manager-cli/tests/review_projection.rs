//! Actual CLI writes to a disposable project; native history reads never write.
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};
use ui_manager_core::commands::{dispatch, dispatch_at};
mod support;
const EXE: &str = env!("CARGO_BIN_EXE_ui-manager");
type Tree = BTreeMap<PathBuf, (SystemTime, Vec<u8>)>;
fn tree(root: &Path) -> Tree {
    let mut files = Tree::new();
    for item in fs::read_dir(root).unwrap() {
        let path = item.unwrap().path();
        if path.is_dir() {
            files.extend(tree(&path))
        } else {
            files.insert(
                path.clone(),
                (
                    path.metadata().unwrap().modified().unwrap(),
                    fs::read(path).unwrap(),
                ),
            );
        }
    }
    files
}
#[test]
fn evidence_is_scoped_fresh_read_only_and_desktop_only() {
    let scratch = tempfile::Builder::new()
        .prefix("review-")
        .tempdir_in(Path::new(EXE).parent().unwrap())
        .unwrap();
    let home = scratch.path().join("data");
    let root = scratch.path().join("app");
    fs::create_dir(&root).unwrap();
    let run = |args: &[&str], pass: bool| {
        let out = ui_manager_core::captured_command(EXE)
            .args(args)
            .arg("--json")
            .current_dir(&root)
            .env("UI_MANAGER_HOME", &home)
            .output()
            .unwrap();
        assert_eq!(
            out.status.success(),
            pass,
            "{args:?} {}",
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice::<Value>(if pass { &out.stdout } else { &out.stderr }).unwrap()
    };
    let cli = |args: &[&str]| run(args, true);
    support::seed_orders(&home);
    cli(&["new", "--target", "vue3", "--recipe", "fixture-orders"]);
    cli(&["build"]);
    let read = |page: &str| {
        dispatch_at(
            &root,
            &home,
            "review pull",
            &json!({"includeResolved":true,"pageId":page}),
        )
        .unwrap()
    };
    let request = json!({"includeResolved":true,"pageId":"orders-list"});
    let empty = scratch.path().join("unseen");
    let initial = dispatch_at(&root, &empty, "review pull", &request).unwrap();
    assert_eq!(initial["validation"]["status"], "unknown");
    assert!(!empty.exists());
    assert!(dispatch(&root, "review pull", &request).is_err());
    for bad in [
        json!({"includeResolved":true}),
        json!({"includeResolved":true,"pageId":"other"}),
        json!({"includeResolved":true,"pageId":"orders-list","path":"extra"}),
    ] {
        assert!(dispatch_at(&root, &home, "review pull", &bad).is_err());
    }
    let note = cli(&[
        "review",
        "add",
        "--page",
        "orders-list",
        "--message",
        "Page-level concern",
    ]);
    cli(&[
        "review",
        "add",
        "--page",
        "orders-list",
        "--slot",
        "toolbar",
        "--message",
        "Slot-level concern",
    ]);
    cli(&[
        "review",
        "add",
        "--page",
        "order-detail",
        "--message",
        "Do not mix pages",
    ]);
    assert_eq!(read("order-detail")["items"].as_array().unwrap().len(), 1);
    let check = cli(&["check", "--page", "orders-list"]);
    let receipt = check["receipt"].as_str().unwrap();
    cli(&[
        "review",
        "resolve",
        "--id",
        note["reviewId"].as_str().unwrap(),
        "--rev",
        check["snapshot"].as_str().unwrap(),
        "--receipt",
        receipt,
    ]);
    let open = cli(&["review", "pull", "--page", "orders-list"]);
    assert_eq!(open["items"].as_array().unwrap().len(), 1);
    assert!(open.get("validation").is_none());
    let before = tree(scratch.path());
    let current = read("orders-list");
    assert_eq!(current["items"][0]["status"], "resolved");
    assert!(current["items"][0]["slot"].is_null());
    assert_eq!(current["items"][0]["resolutionCurrent"], true);
    assert_eq!(current["items"][1]["slot"], "toolbar");
    assert_eq!(current["items"][1]["status"], "open");
    assert_eq!(current["validation"]["receipt"], receipt);
    assert_eq!(current["validation"]["status"], "current");
    assert_eq!(current["validation"]["revision"], check["snapshot"]);
    assert_eq!(read("order-detail")["validation"]["status"], "unknown");
    assert!(!current.to_string().contains("priorReceipt"));
    let mut paged = request.clone();
    paged["limit"] = 1.into();
    let first = dispatch_at(&root, &home, "review pull", &paged).unwrap();
    paged["cursor"] = first["cursor"].clone();
    assert_eq!(
        dispatch_at(&root, &home, "review pull", &paged).unwrap()["items"][0]["status"],
        "open"
    );
    assert_eq!(before, tree(scratch.path()));
    let path = root.join("src/views/OrdersView.vue");
    let original = fs::read_to_string(&path).unwrap();
    fs::write(
        &path,
        format!("{original}\n<style scoped>.preview {{color:#123456}}</style>\n"),
    )
    .unwrap();
    let changed = read("orders-list");
    assert_eq!(changed["items"][0]["status"], "resolved");
    assert_eq!(changed["items"][0]["resolutionCurrent"], false);
    assert_eq!(changed["validation"]["status"], "stale");
    assert!(changed["validation"]["receipt"].is_null());
    assert!(dispatch_at(&root, &home, "review pull", &paged).is_err());
    run(&["check", "--page", "orders-list"], false);
    let findings = read("orders-list");
    assert_eq!(findings["validation"]["result"], "blocked");
    let hits = findings["validation"]["diagnostics"].as_array().unwrap();
    assert!(
        hits.iter().any(|hit| hit["rule"] == "UI001"
            && hit["severity"] == "blocker"
            && hit["line"].is_u64()),
        "{findings}"
    );
    assert!(!findings.to_string().contains("OrdersView.vue"));
    fs::write(&path, original).unwrap();
    assert_eq!(read("orders-list")["validation"]["diagnostics"], json!([]));
    cli(&["check", "--all"]);
    assert_eq!(read("order-detail")["validation"]["scope"], "all");
    assert_eq!(read("orders-list")["items"][0]["resolutionCurrent"], false);
    let state = home
        .join("projects")
        .join(ui_manager_core::projects::identity(&root).unwrap());
    fs::write(state.join("pending.json"), "[]").unwrap();
    let prior = tree(scratch.path());
    assert_eq!(
        dispatch_at(&root, &home, "review pull", &request)
            .unwrap_err()
            .code,
        "PENDING_RECOVERY"
    );
    assert_eq!(prior, tree(scratch.path()));
}
