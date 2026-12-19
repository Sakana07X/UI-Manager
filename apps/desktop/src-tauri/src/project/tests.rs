use super::{ipc::Operation, json, operations::validate};

#[cfg(windows)]
pub(super) fn scratch() -> tempfile::TempDir {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target");
    std::fs::create_dir_all(&root).unwrap();
    tempfile::tempdir_in(root).unwrap()
}

#[test]
fn reject_unbound_or_unexpected_inputs() {
    for op in [
        "check",
        "review resolve",
        "source commit",
        "build",
        "history undo",
        "doctor",
    ] {
        assert!(validate(op, &json!({"pageId":"home"}), false).is_err())
    }
    assert!(validate("studio apply", &json!({"base":"1","review":"2"}), true).is_err());
    assert!(
        serde_json::from_value::<Operation>(
            json!({"projectId":"x","op":"context","payload":{},"path":"elsewhere"})
        )
        .is_err()
    );
}

#[test]
fn review_parameters() {
    assert!(validate("review pull", &json!({"pageId":"home","path":"/"}), false).is_err());
    assert!(validate("review pull", &json!({"pageId":"home","limit":101}), false).is_err());
    assert!(
        validate(
            "review pull",
            &json!({"pageId":"home","includeResolved":true}),
            false
        )
        .is_ok()
    );
    assert!(
        validate(
            "review pull",
            &json!({"pageId":"home","includeResolved":"true"}),
            false
        )
        .is_err()
    );
    assert!(
        validate(
            "review pull",
            &json!({"pageId":"home","limit":10,"cursor":"a"}),
            false
        )
        .is_ok()
    );
}

#[test]
fn studio_proposals_and_layouts() {
    assert!(validate("studio read", &json!({}), true).is_ok());
    let draft = json!({"base":"a".repeat(64),"pageId":"reports","title":"Reports","brief":"Analytics","scenario":"uupm-scenario-7","lang":"en"});
    assert!(validate("studio propose", &draft, true).is_ok());
    assert!(validate("studio propose", &draft, false).is_err());
    let mut selected = draft.clone();
    selected["layoutId"] = "meta-astryx-dashboard".into();
    assert!(validate("studio propose", &selected, true).is_ok());
    selected.as_object_mut().unwrap().remove("title");
    assert!(validate("context", &selected, false).is_ok());
    selected["priority"] = "content".into();
    assert!(validate("context", &selected, false).is_err());
    selected.as_object_mut().unwrap().remove("priority");
    selected.as_object_mut().unwrap().remove("scenario");
    assert!(validate("context", &selected, false).is_err());
    let mut compare = draft.clone();
    compare.as_object_mut().unwrap().remove("scenario");
    assert!(validate("studio propose", &compare, true).is_ok());
    compare["view"] = json!("src/views/new.vue");
    assert!(validate("studio propose", &compare, true).is_err());
    for (key, value) in [
        ("pageId", "../reports"),
        ("title", "<title>"),
        ("view", "src/x.vue"),
        ("scenario", "7"),
        ("layoutId", "../layout"),
        ("base", "old"),
        ("brief", "line\nbreak"),
    ] {
        let mut invalid = draft.clone();
        invalid[key] = json!(value);
        assert!(validate("studio propose", &invalid, true).is_err());
    }
}

#[test]
fn synthesis_is_read_only_and_palette_saves_require_approval() {
    use std::fs;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("project");
    let home = dir.path().join("home");
    fs::create_dir_all(root.join(".ui-manager")).unwrap();
    fs::write(
        root.join(".ui-manager.json"),
        include_str!("../../../../../packages/target-vue3/example/.ui-manager.json"),
    )
    .unwrap();
    fs::write(
        root.join(".ui-manager/lock.json"),
        include_str!("../../../../../packages/target-vue3/example/.ui-manager/lock.json"),
    )
    .unwrap();
    let project = super::Project::open(&root, &home).unwrap();
    let mut p = json!({"seeds":{"primary":"#2563EB","secondary":"#3B82F6","cta":"#F97316","background":"#F8FAFC","text":"#1E293B"}});
    let op = "studio synthesize";
    assert!(validate(op, &p, false).is_err());
    assert!(validate(op, &json!({"seeds":[]}), true).is_err());
    let output = project
        .run(&project.id, op, p.clone(), true, |_, _| panic!())
        .unwrap();
    assert_eq!(output["wcagVerified"], true);
    p["kind"] = "palette".into();
    p["base"] = "old".into();
    p["id"] = "local-example".into();
    let result = project.run(&project.id, "studio save", p, true, |_, _| false);
    assert_eq!(result.unwrap_err(), super::CANCELLED);
    assert!(!home.join("user-registry").exists());
}
