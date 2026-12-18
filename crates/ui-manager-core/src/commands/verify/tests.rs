//! Declared shared styles are page entry points, not leaked page styles.
use super::*;

#[test]
fn snapshot_uses_the_hashed_target_lock_or_package_default() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let snapshot = |target: &str| {
        let brief = json!({"target":target,"pages":[]});
        snapshot_for(root, "project", &brief, &json!({})).unwrap()
    };
    assert_eq!(snapshot("vue3")["targetVersion"], env!("CARGO_PKG_VERSION"));
    fs::create_dir(root.join(".ui-manager")).unwrap();
    let path = ".ui-manager/lock.json";
    for (target, version) in [("vue3", "1.2.3"), ("html", "0.1.0")] {
        let id = format!("@ui-manager/target-{target}");
        let raw = json!({"target":{"id":id,"version":version}}).to_string();
        fs::write(root.join(path), &raw).unwrap();
        let result = snapshot(target);
        assert_eq!(result["targetVersion"], version);
        assert_eq!(result["files"][path], sha(raw));
    }
}

fn rules_for<'a>(rows: &'a [Value], file: &str) -> Vec<&'a str> {
    let mut rules = rows
        .iter()
        .filter(|row| row["file"] == file)
        .map(|row| row["rule"].as_str().unwrap_or_default())
        .collect::<Vec<_>>();
    rules.sort();
    rules
}

#[test]
fn shared_entry_skips_leak_but_keeps_literal_color_findings() {
    let brief = json!({"schemaVersion":1,"target":"vue3","icons":{"pack":"lucide"},
        "sharedStyles":["src/shell/chrome.css"],"pages":[]});
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("src/shell")).unwrap();
    fs::write(
        root.join("src/shell/chrome.css"),
        ".chrome { color: #123456; }",
    )
    .unwrap();
    fs::write(
        root.join("src/shell/other.css"),
        ".other { background: #654321; }",
    )
    .unwrap();
    let mut request = json!({});
    inspect_with(root, &brief, &["lucide:plus".into()], &mut request, None).unwrap();
    let rows = array(&request["diagnostics"]).to_vec();
    assert_eq!(rules_for(&rows, "src/shell/chrome.css"), ["UI001"]);
    assert_eq!(rules_for(&rows, "src/shell/other.css"), ["UI001", "UI002"]);
}

#[test]
fn declared_styles_supply_motion_fallbacks() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir_all(root.join("src/shell")).unwrap();
    fs::write(
        root.join("src/shell/chrome.css"),
        "@media (prefers-reduced-motion: reduce){.a{transform:none}}",
    )
    .unwrap();
    let paths =
        rules::shared_paths(&json!({"sharedStyles":["src/shell/chrome.css","src/missing.less"]}))
            .unwrap();
    let css = shared_styles(root, &paths).unwrap();
    assert!(
        rules::scan_with_css(
            "src/App.vue",
            "<style scoped>.a{transform:scale(2)}</style>",
            &[],
            &css
        )
        .is_empty()
    );
    assert!(shared_styles(root, &[]).unwrap().is_empty());
}
