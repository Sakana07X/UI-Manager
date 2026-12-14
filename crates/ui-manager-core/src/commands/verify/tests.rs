//! Declared shared styles are page entry points, not leaked page styles.
use super::*;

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
