use super::*;

#[test]
fn captions_count_unicode_scalars_and_reject_control_or_template_text() {
    use serde_json::json;
    assert_eq!(navigation_group(&json!({})).unwrap(), None);
    assert!(block_label(&json!({})).is_ok());
    for n in [64, 65, 80, 81] {
        let s = "🧭".repeat(n);
        assert_eq!(navigation_group(&json!({"group":s})).is_ok(), n <= 64);
        assert_eq!(block_label(&json!({"label":s})).is_ok(), n <= 80);
    }
    for value in json!([
        null, 1, "", "　", "\u{feff}", "a\nb", "a\u{80}", "<", ">", "{", "}"
    ])
    .as_array()
    .unwrap()
    {
        assert!(block_label(&json!({"label":value})).is_err());
        assert!(navigation_group(&json!({"group":value})).is_err());
    }
}

fn inspect(file: &str, code: &str) -> Vec<Diagnostic> {
    scan(file, code, &["lucide:plus".into(), "custom:logo".into()])
}

#[test]
fn each_blocker_has_a_minimal_counterexample() {
    for (rule, code) in [
        ("UI001", r##"<div style="color:#12ABef">OK</div>"##),
        (
            "UI001",
            r#"<style scoped>.cta {background:rgba(1, 2, 3, .8)}</style>"#,
        ),
        ("UI001", r##"<p :style="{ color: '#abc' }"/>"##),
        ("UI001", r##"<div class="text-[#aabbee]"/>"##),
        ("UI002", r#"<style>.title {font-weight: bold}</style>"#),
        (
            "UI003",
            r#"<style scoped>.bell{transform:scale(1.1)}</style>"#,
        ),
        (
            "UI003",
            r#"<style scoped>.bell{translate:2px}@media(prefers-reduced-motion:reduce){.other{transform:none}}</style>"#,
        ),
        ("UI004", r#"<div @click.stop="go">Go</div>"#),
        ("UI004", r#"<button><UiIcon name="custom:logo"/></button>"#),
        ("UI004", r#"<img src="cover.png">"#),
        ("UI004", r#"<button><img alt=""/></button>"#),
        ("UI005", r#"<p style="z-index:71"/>"#),
        ("UI005", r#"<aside style="width:960px"/>"#),
        ("UI005", r#"<main style="height:100vh"/>"#),
        ("UI005", r#"<main style="height:100vh; width:100dvh"/>"#),
        ("UI006", r#"<svg style="width:32px;height:24px"/>"#),
        ("UI006", r#"<svg width="48px" height="32"/>"#),
        ("UI006", r#"<UiIcon name="tabler:plus"/>"#),
        (
            "UI006",
            r#"<UiIcon :name="ready ? 'lucide:plus' : 'custom:missing'"/>"#,
        ),
    ] {
        check_blocker(rule, code);
    }
}

#[test]
fn scoped_exceptions_and_real_fallbacks() {
    let code = r##"
        <!-- <div @click="oops"><img></div> -->
        <script setup>const example = '<img>'</script>
        <style module>
          .card {--ui-bg:#123; color: var(--ui-bg,#fff); background:url(#abc); z-index:70;
                 width:960px;max-width:100%;height:100vh;height:100dvh}
          .card:hover {transform:translateY(2px)}
          @media (prefers-reduced-motion: reduce) { .card:hover {transform:none} }
          @media (prefers-reduced-motion: no-preference) { .card { scale: 1.1 } }
        </style>
        <button aria-label="Add"><UiIcon name="lucide:plus"/></button>
        <UiIcon :name="ready ? 'lucide:plus' : 'custom:logo'"/>
        <div @click="go" role="button" tabindex="0" @keydown.enter="go">Go</div>
        <button><img alt="Open" /></button>
        <a :href="url" @click="track">Track</a>
        <svg data-ui-brand width="32"/>
        <div data-ui-chart><svg width="24"/></div>
        <img alt=""><img :alt="desc"><svg width="49"/>
    "##;
    let result = inspect("src/views/Test.vue", code);
    assert!(result.is_empty(), "{result:?}");
    let result = scan_with_css(
        "src/views/Test.vue",
        "<style scoped>.a {transform:scale(2)}</style>",
        &[],
        "@media (prefers-reduced-motion: reduce){.a{transform:none}}",
    );
    assert!(result.is_empty(), "{result:?}");
}

#[test]
fn review_notes_and_source_locations_are_distinct() {
    let d = inspect(
        "src/views/Orders.vue",
        "<!-- 你好 -->\n订单 <UiIcon :name=\"item.icon\"/>",
    );
    assert_eq!(
        (d[0].severity, d[0].rule, d[0].line, d[0].column),
        ("review", "UI006", 2, 4)
    );
    assert!(inspect("src/views/page.module.css", ".a {color: var(--ui-action)}").is_empty());
    assert_eq!(
        inspect("src/views/page.css", ".a {color: var(--ui-action)}")[0].rule,
        "UI002"
    );
    assert_eq!(
        inspect("src/theme.ts", "const color = '#234'")[0].rule,
        "UI001"
    );
    assert_eq!(
        inspect("src/index.html", "<span onclick=\"go()\">Go</span>")[0].rule,
        "UI004"
    );
}

#[test]
fn shared_entries_only_exempt_the_exact_sheet_from_ui002() {
    let allowed: [String; 3] = [
        "src/shell/chrome.css".into(),
        "src/x.scss".into(),
        "src/y.less".into(),
    ];
    for path in &allowed {
        let source = ".a{color:#abc;transform:scale(2);z-index:71}";
        assert!(
            scan_with_options(path, source, &[], "", &[])
                .iter()
                .any(|d| d.rule == "UI002")
        );
        let found = scan_with_options(path, source, &[], "", &allowed);
        assert_eq!(
            found.iter().map(|d| d.rule).collect::<Vec<_>>(),
            ["UI001", "UI003", "UI005"]
        );
    }
    for path in [
        "src/chrome.css",
        "src/shell/other.css",
        "src/shell/chrome.css.css",
    ] {
        assert_eq!(
            scan_with_options(path, ".a{}", &[], "", &allowed)[0].rule,
            "UI002"
        );
    }
}

fn check_blocker(rule: &str, code: &str) {
    let result = inspect("src/views/Orders.vue", code);
    assert_eq!(result.len(), 1, "{code}: {result:?}");
    assert_eq!(
        (result[0].rule, result[0].severity),
        (rule, "blocker"),
        "{code}"
    );
    assert!(!result[0].fix.is_empty());
}

#[test]
fn invalid_shared_paths() {
    use serde_json::json;
    assert!(shared_paths(&json!({})).unwrap().is_empty());
    assert!(
        shared_paths(&json!({"sharedStyles":[]}))
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        shared_paths(&json!({"sharedStyles":["src/base.less","src/shell/chrome.scss"]})).unwrap(),
        ["src/base.less", "src/shell/chrome.scss"]
    );
    for bad in [
        json!(null),
        json!("src/a.css"),
        json!([false]),
        json!(["src/a.css", "src/a.css"]),
    ] {
        assert!(shared_paths(&json!({"sharedStyles":bad})).is_err());
    }
    for bad in [
        "src/../x.css",
        "/src/a.css",
        "src\\a.css",
        "src/ui-gen/x.less",
        "src/UI-GEN/x.css",
        "src/x.ts",
        "src//a.scss",
        "src/./a.css",
        "src/a.css\n",
    ] {
        assert!(
            shared_paths(&json!({"sharedStyles":[bad]})).is_err(),
            "{bad}"
        );
    }
}
