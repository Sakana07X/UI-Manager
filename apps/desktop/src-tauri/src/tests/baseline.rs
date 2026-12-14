//! Staged, isolated Windows regression for both desktop onboarding paths.
//! The real companion compiler runs next to the test executable; no client or
//! system profile is used. The approval callback replaces the Windows dialog.
use crate::{diagnostics, project::Project};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs, path::Path, time::SystemTime};
use ui_manager_core::commands::{apply_project_setup, prepare_project};

pub(super) type Snapshot = BTreeMap<String, ([u8; 32], SystemTime)>;

pub(super) fn snapshot(root: &Path) -> Snapshot {
    let mut result = BTreeMap::new();
    let mut dirs = vec![root.to_owned()];
    while let Some(dir) = dirs.pop() {
        for entry in fs::read_dir(dir).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            let kind = entry.file_type().unwrap();
            if kind.is_dir() {
                dirs.push(path);
            } else {
                assert!(kind.is_file());
                let key = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_str()
                    .unwrap()
                    .replace('\\', "/");
                let digest = Sha256::digest(fs::read(&path).unwrap()).into();
                result.insert(key, (digest, entry.metadata().unwrap().modified().unwrap()));
            }
        }
    }
    result
}

pub(super) fn seed(root: &Path) {
    let pages = root.join("app/pages");
    fs::create_dir_all(&pages).unwrap();
    fs::write(root.join("package.json"),
        r#"{"name":"baseline-portal","dependencies":{"nuxt":"^4.6.4"},"scripts":{"build":"exit 97"}}"#).unwrap();
    fs::write(root.join("app/app.vue"), "<template><NuxtPage/></template>").unwrap();
    for i in 0..71 {
        fs::write(
            pages.join(format!("page{i:02}.vue")),
            format!("<template><main>Content {i}</main></template>"),
        )
        .unwrap();
    }
}

fn verify(root: &Path, before: Snapshot, files: &Value, ready: &Value) {
    assert_eq!(ready["ready"], true);
    assert_eq!(ready["bindingPending"].as_array().unwrap().len(), 71);
    assert!(
        ready["pages"]
            .as_array()
            .unwrap()
            .iter()
            .all(|page| page["imported"] == true)
    );
    let report =
        serde_json::to_value(diagnostics::report(root, &diagnostics::base().unwrap())).unwrap();
    assert_eq!(report["layoutDetail"]["matchedCount"], 78);
    assert_eq!(report["layoutDetail"]["reason"], "ok");
    assert!(
        report["checks"]
            .as_object()
            .unwrap()
            .values()
            .all(|v| v == true)
    );
    let mut after = snapshot(root);
    for file in files.as_array().unwrap() {
        let path = file.as_str().unwrap();
        assert!(
            matches!(
                path,
                ".ui-manager.json" | ".ui-manager/lock.json" | ".ui-manager/generated.json"
            ) || path.starts_with("src/ui-gen/")
        );
        assert!(
            after.remove(path).is_some(),
            "Missing or repeated output: {path}"
        );
    }
    assert_eq!(before, after, "An unreviewed file was changed");
}

pub(super) fn acceptance(temp: &Path, home: &Path) {
    let fresh = temp.join("nuxt-fresh");
    seed(&fresh);
    let before = snapshot(&fresh);
    let mut project = Project::open(&fresh, home).unwrap();
    let plan = project.describe().unwrap();
    let id = plan["id"].as_str().unwrap();
    let token = plan["review"].as_str().unwrap();
    let files = &plan["setup"]["files"];
    assert_eq!(files.as_array().unwrap().len(), 81);
    assert_eq!(before, snapshot(&fresh));
    assert_eq!(
        project.setup(id, token, |_, _| false).unwrap_err(),
        "operation cancelled"
    );
    assert_eq!(before, snapshot(&fresh));
    let ready = project
        .setup(id, token, |_, op| op == "setup project")
        .unwrap();
    verify(&fresh, before, files, &ready);
    check_page_binding(&fresh, &project, id);

    // Reproduce a project previously adopted with only a brief and lock.
    let old = temp.join("nuxt-existing");
    seed(&old);
    let plan = prepare_project(&old, home).unwrap();
    apply_project_setup(&old, home, plan["review"].as_str().unwrap()).unwrap();
    let before = snapshot(&old);
    let mut project = Project::open(&old, home).unwrap();
    let status = project.describe().unwrap();
    let id = status["id"].as_str().unwrap();
    let report =
        serde_json::to_value(diagnostics::report(&old, &diagnostics::base().unwrap())).unwrap();
    assert_eq!(report["layoutDetail"]["reason"], "manifest-missing");
    let preview = project.preview_initial_layout(id).unwrap();
    let revision = preview["revision"].as_str().unwrap();
    assert_eq!(preview["files"].as_array().unwrap().len(), 79);
    assert_eq!(before, snapshot(&old));
    assert!(
        project
            .confirm_initial_layout("expired", revision, |_, _| panic!())
            .is_err()
    );
    assert_eq!(
        project
            .confirm_initial_layout(id, revision, |_, _| false)
            .unwrap_err(),
        "operation cancelled"
    );
    assert_eq!(before, snapshot(&old));
    let preview = project.preview_initial_layout(id).unwrap();
    let revision = preview["revision"].as_str().unwrap();
    let ready = project
        .confirm_initial_layout(id, revision, |_, op| op == "initial layout")
        .unwrap();
    verify(&old, before, &preview["files"], &ready);

    let complete = snapshot(&old);
    assert!(
        project
            .confirm_initial_layout(id, revision, |_, _| panic!())
            .is_err()
    );
    assert_eq!(complete, snapshot(&old));

    // A missing manifest with locally edited outputs must never be treated as
    // an empty project. Only this disposable fixture is changed here.
    fs::remove_file(old.join(".ui-manager/generated.json")).unwrap();
    fs::write(old.join("src/ui-gen/layout.css"), "/* local edit */").unwrap();
    let edited = snapshot(&old);
    assert!(project.preview_initial_layout(id).is_err());
    assert_eq!(edited, snapshot(&old));
}

// Scope a diagnostic to one page without bypassing the project-wide gate.
// The fixture alone is edited between calls; reads must preserve all files.
fn check_page_binding(root: &Path, project: &Project, id: &str) {
    let read = |key: &str, payload, studio| {
        project.run(key, "binding status", payload, studio, |_, _| {
            panic!("read prompted for write approval")
        })
    };
    let one = || read(id, json!({"pageId":"page00"}), false).unwrap();
    let before = snapshot(root);
    assert!(read("expired", json!({"pageId":"page00"}), false).is_err());
    assert!(read(id, json!({"pageId":"page00"}), true).is_err());
    for invalid in [
        json!({}),
        json!({"pageId":false}),
        json!({"pageId":"unknown"}),
        json!({"pageId":"../page00"}),
        json!({"pageId":"page00","view":"app/pages/page01.vue"}),
        json!({"pageId":"page00","approve":true}),
    ] {
        assert!(read(id, invalid, false).is_err());
    }
    let report = one();
    assert_eq!(report["pageId"], "page00");
    assert_eq!(report["view"], "app/pages/page00.vue");
    assert_eq!(report["layout"], "src/ui-gen/page00.layout.vue");
    assert_eq!(report["expectedSlots"], json!(["content"]));
    assert_eq!(report["status"], "pending");
    assert_eq!(report["scope"], "page");
    assert_eq!(report["runtimeVerified"], false);
    assert_eq!(snapshot(root), before);

    let page = root.join("app/pages/page00.vue");
    let alias = r#"<script setup lang="ts">import PageLayout from '~~/src/ui-gen/page00.layout.vue'</script>
<template><PageLayout><template #content><main>Business content</main></template></PageLayout></template>"#;
    fs::write(&page, alias).unwrap();
    let before = snapshot(root);
    let report = one();
    assert_eq!(report["status"], "bound", "{report}");
    assert_eq!(report["reason"], "ok");
    assert_eq!(report["importKind"], "nuxt-root");
    assert_eq!(report["runtimeVerified"], false);
    assert_eq!(
        read(id, json!({"pageId":"page01"}), false).unwrap()["status"],
        "pending"
    );
    assert_eq!(
        project.describe().unwrap()["bindingPending"]
            .as_array()
            .unwrap()
            .len(),
        71
    );
    assert_eq!(snapshot(root), before);

    fs::write(&page, alias.replace("#content", "#wrong")).unwrap();
    let before = snapshot(root);
    let report = one();
    assert_eq!(report["status"], "pending");
    assert_eq!(report["reason"], "slots");
    assert_eq!(report["issue"], "slot-mismatch");
    assert_eq!(snapshot(root), before);
    // The prior baseline exists but is stale. Native diagnostics must not
    // refresh it, leak file contents, or promote a structural result to pass.
    for (text, reason, issue) in [
        (
            alias.replace("page00.layout", "page01.layout"),
            "import",
            "wrong-import",
        ),
        (
            alias.replace("#content", "#[name]"),
            "unsupported",
            "dynamic-slot",
        ),
        (
            "<template>\r\n  <div>PRIVATE_MARKER\r\n</template>".to_owned(),
            "syntax",
            "missing-end-tag",
        ),
    ] {
        fs::write(&page, text).unwrap();
        let before = snapshot(root);
        let data = project.describe().unwrap();
        assert_eq!(data["bindingStatus"], "unverified");
        assert_eq!(data["pages"][0]["imported"], true);
        let row = one();
        assert_eq!(row["reason"], reason);
        assert_eq!(row["issue"], issue);
        assert_eq!(row["status"], "pending");
        assert_eq!(row["runtimeVerified"], false);
        assert!(!row.to_string().contains("PRIVATE_MARKER"));
        if issue == "missing-end-tag" {
            assert_eq!(row["line"], 2);
            assert_eq!(row["column"], 3);
        }
        assert_eq!(project.describe().unwrap(), data);
        assert_eq!(snapshot(root), before);
    }
}
