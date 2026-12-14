use super::*;
use tempfile::tempdir;

fn full() -> Value {
    json!({"project":"demo","worktree":"main","scope":"all","target":"vue3","targetVersion":"1",
        "gate":"L1","via":"cli","rev":"a1","snapshot":"s1","after":"s1","files":{"src/App.vue":"v1"},
        "outputs":{"src/ui-gen/layout.vue":"g1"},"compiled":true,"bindings":true,"vueAst":true,
        "typecheck":true,"general":true,"all":true,"diagnostics":[],"skipped":[],"snapshotKind":"workspace"})
}

#[test]
fn full_evidence_is_required_and_html_does_not_fake_vue_checks() {
    let v = full();
    let pass = validate(&v);
    assert!(is_current(&pass, &v));
    for key in [
        "vueAst",
        "typecheck",
        "bindings",
        "compiled",
        "general",
        "files",
        "outputs",
        "rev",
        "targetVersion",
        "snapshot",
        "after",
        "diagnostics",
        "skipped",
    ] {
        let mut missing = v.clone();
        missing.as_object_mut().unwrap().remove(key);
        let denied = validate(&missing);
        assert_ne!(denied["exitCode"], 0, "{key}");
        assert!(denied["receipt"].is_null(), "{key}");
    }
    let mut html = v;
    html["target"] = "html".into();
    html["vueAst"] = false.into();
    html["typecheck"] = false.into();
    let checked = validate(&html);
    assert_eq!(checked["status"], "pass");
    assert_eq!(checked["notApplicable"].as_array().unwrap().len(), 4);
    for key in ["paused", "quick"] {
        let mut partial = html.clone();
        partial[key] = true.into();
        assert!(validate(&partial)["receipt"].is_null());
    }
}

#[test]
fn stale_records_and_changed_policy_never_authorize_delivery() {
    let mut v = full();
    let pass = validate(&v);
    for key in [
        "project",
        "worktree",
        "snapshot",
        "rev",
        "targetVersion",
        "gate",
        "snapshotKind",
    ] {
        let mut other = v.clone();
        other[key] = match key {
            "gate" => "L2",
            "snapshotKind" => "candidate",
            _ => "changed",
        }
        .into();
        assert!(!is_current(&pass, &other), "{key}");
    }
    let mut altered = pass;
    altered["rulesRevision"] = "expired".into();
    assert!(!is_current(&altered, &v));
    v["after"] = "s2".into();
    assert_eq!(validate(&v)["status"], "stale");
    assert!(validate(&v)["receipt"].is_null());
}

#[test]
fn snapshot_kinds_are_disjoint_and_ci_does_not_inherit_a_pause_or_weak_gate() {
    let dir = tempdir().unwrap();
    let mut v = full();
    let w = record_validation(dir.path(), &v).unwrap();
    v["snapshotKind"] = "staged".into();
    assert!(!is_current(&w, &v));
    let s = record_validation(dir.path(), &v).unwrap();
    v["snapshotKind"] = "candidate".into();
    v["via"] = "ci".into();
    assert!(validate(&v)["receipt"].is_null());
    v["gate"] = "L3".into();
    assert!(!is_current(&s, &v));
    let c = record_validation(dir.path(), &v).unwrap();
    for (file, expected) in [
        ("last-validation.json", w),
        ("last-staged-validation.json", s),
        ("last-candidate-validation.json", c),
    ] {
        assert_eq!(expected["status"], "pass");
        assert_eq!(read_state(&dir.path().join(file)).unwrap(), expected);
    }
}

#[test]
fn strict_gate_requires_full_and_blocks_vue_warnings_but_not_review_notes() {
    let mut v = full();
    v["diagnostics"] = json!([{"rule":"VUE001","severity":"warning"}]);
    assert_eq!(validate(&v)["status"], "pass");
    v["gate"] = "L3".into();
    assert_eq!(validate(&v)["exitCode"], 2);
    v["diagnostics"][0]["severity"] = "review".into();
    assert_eq!(validate(&v)["status"], "pass");
    v["all"] = false.into();
    assert!(validate(&v)["receipt"].is_null());
    v["diagnostics"] = json!([{"rule":"UI004","severity":"blocker"}]);
    v["gate"] = "L0".into();
    assert_eq!(validate(&v)["status"], "blocked");
}

#[test]
fn capabilities_preflight_and_pause_expiry_are_honest() {
    let mut v = json!({"file":"src/views/Test.vue","view":true,"gate":"L2","compiled":false,
        "capability":"pre-write","now":100,"pauseUntil":1000,"diagnostics":[],"skipped":[]});
    assert_eq!(evaluate(&v)["remainingSeconds"], 900);
    v["now"] = 999.into();
    assert_eq!(evaluate(&v)["decision"], "allow");
    v["now"] = 1000.into();
    assert_eq!(evaluate(&v)["decision"], "deny");
    v["gate"] = "L1".into();
    assert_eq!(evaluate(&v)["decision"], "allow");
    v["gate"] = "L0".into();
    v["file"] = r"src\UI-GEN\layout.vue".into();
    v["now"] = 101.into();
    for (capability, expected) in [
        ("pre-write", "deny"),
        ("post-write", "report"),
        ("none", "report"),
    ] {
        v["capability"] = capability.into();
        let result = evaluate(&v);
        assert_eq!(result["decision"], expected);
        assert_eq!(result["rule"], "OWNERSHIP");
        assert_eq!(result["exitCode"], 2);
        assert!(result["receipt"].is_null());
    }
    v["file"] = "../external".into();
    assert_eq!(evaluate(&v)["exitCode"], 1);
}

#[test]
fn quick_and_delivery_records_never_overwrite_one_another() {
    let dir = tempdir().unwrap();
    let pass = record_validation(dir.path(), &full()).unwrap();
    let mut v = json!({"file":"src/views/Test.vue","gate":"L1","capability":"post-write",
        "diagnostics":[{"rule":"UI004","severity":"blocker","message":"No\nname","fix":"Add\naria-label"}],"skipped":[]});
    let first = run_hook(dir.path(), &v).unwrap();
    assert_eq!(first["stopRetry"], false);
    v["capability"] = "pre-write".into();
    run_hook(dir.path(), &v).unwrap();
    v["capability"] = "post-write".into();
    let second = run_hook(dir.path(), &v).unwrap();
    assert_eq!(second["stopRetry"], true);
    assert!(second["lines"][2].as_str().unwrap().contains("maintainer"));
    assert_eq!(second["lines"].as_array().unwrap().len(), 3);
    assert!(!second["lines"][0].as_str().unwrap().contains('\n'));
    v["file"] = "src/views/Else.vue".into();
    assert_eq!(run_hook(dir.path(), &v).unwrap()["stopRetry"], false);
    v["action"] = "pause".into();
    assert_eq!(run_hook(dir.path(), &v).unwrap()["remainingSeconds"], 900);
    v["action"] = "check".into();
    assert_eq!(run_hook(dir.path(), &v).unwrap()["rule"], "ON_DEMAND");
    v["action"] = "resume".into();
    assert_eq!(run_hook(dir.path(), &v).unwrap()["remainingSeconds"], 0);
    assert_eq!(
        read_state(&dir.path().join("last-validation.json")).unwrap(),
        pass
    );
}
