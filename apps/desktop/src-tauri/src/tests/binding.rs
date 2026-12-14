//! Staged native acceptance, against a disposable Nuxt project only.
//! No dialog or client is launched: callbacks represent the user's decision.
use super::baseline::{seed, snapshot};
use crate::project::Project;
use serde_json::{Value, json};
use std::{fs, path::Path, time::Instant};

fn view(page: &str) -> String {
    format!("app/pages/{page}.vue")
}

fn review(plan: &Value, kind: &str, selected: &[String]) -> String {
    assert_eq!(plan["kind"], kind);
    let revision = plan["revision"].as_str().unwrap();
    assert_eq!(revision.len(), 64);
    assert!(revision.bytes().all(|v| v.is_ascii_hexdigit()));

    let files = plan["files"].as_array().unwrap();
    assert_eq!(files.len(), selected.len());
    for key in selected {
        let item = files.iter().find(|row| row["pageId"] == *key).unwrap();
        assert_eq!(item["view"], view(key));
        assert_eq!(item["reason"], "ok");
        let edits = item["edits"].as_array().unwrap();
        assert!(!edits.is_empty());
        for edit in edits {
            assert!(edit["line"].is_number() && edit["column"].is_number());
            let (before, after) = (
                edit["before"].as_str().unwrap(),
                edit["after"].as_str().unwrap(),
            );
            assert_ne!(before, after);
            assert_eq!(after.len() > before.len(), kind == "bind");
            assert!(before.len() <= 8192 && after.len() <= 8192);
        }
    }
    revision.to_owned()
}

// Replay the local before/after fragments, not the compiler patch, and compare
// them to the exact bytes written by the user-approved operation.
fn projected(root: &Path, plan: &Value) -> Vec<(String, String)> {
    plan["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|file| {
            let path = file["view"].as_str().unwrap();
            let mut text = fs::read_to_string(root.join(path)).unwrap();
            for edit in file["edits"].as_array().unwrap().iter().rev() {
                let line = edit["line"].as_u64().unwrap() as usize;
                let start: usize = text
                    .split_inclusive('\n')
                    .take(line - 1)
                    .map(str::len)
                    .sum();
                let old = edit["before"].as_str().unwrap();
                let new = edit["after"].as_str().unwrap();
                assert!(text[start..].starts_with(old));
                text.replace_range(start..start + old.len(), new);
            }
            (path.to_owned(), text)
        })
        .collect()
}

fn check_projected(root: &Path, rendered: Vec<(String, String)>) {
    for (name, expected) in rendered {
        assert_eq!(fs::read_to_string(root.join(name)).unwrap(), expected);
    }
}

fn prepare(root: &Path, home: &Path) -> (Project, String) {
    seed(root);
    let mut project = Project::open(root, home).unwrap();
    let plan = project.describe().unwrap();
    let id = plan["id"].as_str().unwrap();
    let fresh = project
        .setup(id, plan["review"].as_str().unwrap(), |_, op| {
            op == "setup project"
        })
        .unwrap();
    assert_eq!(fresh["bindingPending"].as_array().unwrap().len(), 71);
    assert_eq!(fresh["bindingUndoAvailable"], false);
    let bound = r#"<script setup lang="ts">import Layout from '~~/src/ui-gen/page00.layout.vue'</script>
<template><Layout><template #content><main>Already bound</main></template></Layout></template>"#;
    fs::write(root.join(view("page00")), bound).unwrap();
    fs::write(
        root.join(view("page01")),
        "<template><NuxtLayout><main>Nested</main></NuxtLayout></template>",
    )
    .unwrap();
    fs::write(root.join(view("page02")), "<template><main>Bad</template>").unwrap();
    fs::write(
        root.join(view("page03")),
        "<template>\r\n  <main>保留此业务文字 📝</main>\r\n</template>\r\n",
    )
    .unwrap();
    (project, id.to_owned())
}

fn assert_bound(project: &Project, id: &str, key: &str) {
    let row = project
        .run(
            id,
            "binding status",
            json!({"pageId":key}),
            false,
            |_, _| panic!(),
        )
        .unwrap();
    assert_eq!(row["status"], "bound", "{row}");
    assert_eq!(row["runtimeVerified"], false);
}

pub(super) fn acceptance(temp: &Path, home: &Path) {
    let root = temp.join("nuxt-batch");
    let (mut project, id) = prepare(&root, home);
    let id = id.as_str();
    let before = snapshot(&root);
    let now = Instant::now();
    assert!(project.binding_scan("expired").is_err());
    let scan = project.binding_scan(id).unwrap();
    let scan_ms = now.elapsed().as_millis();
    let files = scan["files"].as_array().unwrap();
    assert_eq!(files.len(), 71);
    assert_eq!(files.iter().filter(|f| f["reason"] == "ok").count(), 68);
    for n in 0..71 {
        let key = format!("page{n:02}");
        let row = files.iter().find(|item| item["pageId"] == key).unwrap();
        assert_eq!(row["view"], view(&key));
        assert_eq!(
            row["reason"],
            match n {
                0 => "bound",
                1 => "unsupported",
                2 => "syntax",
                _ => "ok",
            },
            "{row}"
        );
        assert!(row.get("edits").is_none());
    }
    assert!(!scan.to_string().contains("保留此业务文字"));
    let one = ["page03".to_owned()];
    let five: Vec<_> = (3..=7).map(|n| format!("page{n:02}")).collect();
    assert!(project.binding_preview("expired", &one).is_err());
    assert!(project.binding_preview(id, &[]).is_err());
    assert!(
        project
            .binding_preview(id, &["page03".into(), "page03".into()])
            .is_err()
    );
    assert!(project.binding_preview(id, &["../page03".into()]).is_err());
    assert!(project.binding_preview(id, &["unknown".into()]).is_err());
    assert!(
        project
            .binding_preview(
                id,
                &(3..=8).map(|n| format!("page{n:02}")).collect::<Vec<_>>()
            )
            .is_err()
    );
    for blocked in ["page00", "page01", "page02"] {
        let mixed = project
            .binding_preview(id, &[one[0].clone(), blocked.into()])
            .unwrap();
        assert!(mixed["revision"].is_null());
        let files = mixed["files"].as_array().unwrap();
        assert_eq!(files.len(), 2);
        assert!(
            files
                .iter()
                .any(|f| f["pageId"] == blocked && f["reason"] != "ok")
        );
    }
    let rev = review(&project.binding_preview(id, &one).unwrap(), "bind", &one);
    assert!(
        project
            .binding_apply("expired", &rev, |_, _| panic!())
            .is_err()
    );
    assert!(
        project
            .binding_apply(id, &"0".repeat(64), |_, _| panic!())
            .is_err()
    );
    let rev = review(&project.binding_preview(id, &one).unwrap(), "bind", &one);
    assert_eq!(
        project.binding_apply(id, &rev, |_, _| false).unwrap_err(),
        "operation cancelled"
    );
    assert_eq!(snapshot(&root), before);

    // Change only the last selected view while the approval dialog is up.
    // No earlier view may be patched, and the external edit must survive.
    let stale = root.join(view("page07"));
    let original = fs::read(&stale).unwrap();
    let rev = review(&project.binding_preview(id, &five).unwrap(), "bind", &five);
    let mut expected = None;
    assert!(
        project
            .binding_apply(id, &rev, |_, _| {
                fs::write(&stale, "<template><main>External edit</main></template>").unwrap();
                expected = Some(snapshot(&root));
                true
            })
            .is_err()
    );
    assert_eq!(snapshot(&root), expected.unwrap());
    fs::write(&stale, &original).unwrap();
    assert_eq!(project.describe().unwrap()["bindingUndoAvailable"], false);

    let key = root.canonicalize().unwrap();
    let journal = home
        .join("projects")
        .join(ui_manager_core::projects::identity(&key).unwrap())
        .join("binding-last.json");
    for selection in [&one[..], &five[..]] {
        let now = Instant::now();
        let preview = project.binding_preview(id, selection).unwrap();
        let rev = review(&preview, "bind", selection);
        let preview_ms = now.elapsed().as_millis();
        let rendered = projected(&root, &preview);
        let before = snapshot(&root);
        let now = Instant::now();
        let done = project
            .binding_apply(id, &rev, |path, op| path == key && op == "bind pages")
            .unwrap();
        let apply_ms = now.elapsed().as_millis();
        assert_eq!(done["kind"], "bind");
        assert_eq!(done["pageIds"], json!(selection));
        assert_eq!(done["undoAvailable"], true);
        check_projected(&root, rendered);
        let entry: Value = serde_json::from_slice(&fs::read(&journal).unwrap()).unwrap();
        assert!(entry.get("originals").is_none());
        assert_eq!(entry["patches"].as_array().unwrap().len(), selection.len());
        assert!(!entry.to_string().contains("保留此业务文字"));
        let bound = snapshot(&root);
        assert_eq!(
            before.keys().collect::<Vec<_>>(),
            bound.keys().collect::<Vec<_>>()
        );
        let changed: Vec<_> = before
            .keys()
            .filter(|f| before[*f] != bound[*f])
            .cloned()
            .collect();
        assert_eq!(
            changed,
            selection.iter().map(|key| view(key)).collect::<Vec<_>>()
        );
        for name in selection {
            assert_bound(&project, id, name);
        }
        let text = fs::read_to_string(root.join(view(&one[0]))).unwrap();
        assert!(text.contains("<main>保留此业务文字 📝</main>"));
        assert!(project.binding_apply(id, &rev, |_, _| panic!()).is_err());
        assert_eq!(snapshot(&root), bound);

        // Reload the app state. The private undo entry must survive, but the
        // prior project session must not authorize anything in the new one.
        let mut reopened = Project::open(&root, home).unwrap();
        let state = reopened.describe().unwrap();
        let session = state["id"].as_str().unwrap();
        assert_eq!(state["bindingUndoAvailable"], true);
        assert_eq!(state["bindingRecoveryPending"], false);
        assert!(reopened.binding_undo_preview("expired").is_err());
        let rev = review(
            &reopened.binding_undo_preview(session).unwrap(),
            "undo",
            selection,
        );
        assert_eq!(
            reopened
                .binding_undo(session, &rev, |_, _| false)
                .unwrap_err(),
            "operation cancelled"
        );
        assert_eq!(snapshot(&root), bound);

        if selection.len() == 5 {
            let bytes = fs::read(&stale).unwrap();
            let rev = review(
                &reopened.binding_undo_preview(session).unwrap(),
                "undo",
                selection,
            );
            let mut expected = None;
            assert!(
                reopened
                    .binding_undo(session, &rev, |_, _| {
                        fs::write(&stale, "<template><aside>Keep this edit</aside></template>")
                            .unwrap();
                        expected = Some(snapshot(&root));
                        true
                    })
                    .is_err()
            );
            assert_eq!(snapshot(&root), expected.unwrap());
            fs::write(&stale, &bytes).unwrap();
        }
        let reverse = reopened.binding_undo_preview(session).unwrap();
        let rev = review(&reverse, "undo", selection);
        let rollback = projected(&root, &reverse);
        let now = Instant::now();
        let undone = reopened
            .binding_undo(session, &rev, |path, op| {
                path == key && op == "undo bindings"
            })
            .unwrap();
        let undo_ms = now.elapsed().as_millis();
        assert_eq!(undone["kind"], "undo");
        assert_eq!(undone["undoAvailable"], false);
        assert_eq!(undone["pageIds"], json!(selection));
        check_projected(&root, rollback);
        assert!(!journal.exists());
        let after = snapshot(&root);
        assert_eq!(
            after.keys().collect::<Vec<_>>(),
            before.keys().collect::<Vec<_>>()
        );
        for (file, stamp) in &before {
            assert_eq!(
                after[file].0, stamp.0,
                "Not byte-identical after undo: {file}"
            );
            if !changed.contains(file) {
                assert_eq!(after[file].1, stamp.1, "Unselected file touched: {file}");
            }
        }
        assert!(
            reopened
                .binding_undo(session, &rev, |_, _| panic!())
                .is_err()
        );
        assert_eq!(snapshot(&root), after);
        eprintln!(
            "Nuxt synthetic pages=71 selected={} scan_ms={scan_ms} preview_ms={preview_ms} apply_ms={apply_ms} undo_ms={undo_ms}",
            selection.len()
        );
    }
    // A link created after a valid preview must not redirect edits to another file name.
    let rev = review(&project.binding_preview(id, &one).unwrap(), "bind", &one);
    let original = root.join(view("page03"));
    let outside = temp.join("same-data.vue");
    let data = fs::read(&original).unwrap();
    fs::hard_link(&original, &outside).unwrap();
    let before = snapshot(&root);
    assert!(
        project
            .binding_apply(id, &rev, |_, _| panic!("stale preview reached approval"))
            .is_err()
    );
    let blocked = project.binding_preview(id, &one).unwrap();
    assert_eq!(blocked["files"][0]["reason"], "conflict");
    assert!(blocked["revision"].is_null());
    assert_eq!(fs::read(&outside).unwrap(), data);
    assert_eq!(snapshot(&root), before);
}
