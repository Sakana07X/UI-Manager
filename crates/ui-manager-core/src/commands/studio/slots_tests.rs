use super::*;

fn parse<'a>(source: &str, expected: &BTreeSet<&'a str>) -> Option<Slots<'a>> {
    page_slots(source, expected, &mut Vec::new())
}

#[test]
fn headings_omit_local_paths_after_entity_decoding() {
    let mut summary = Summary::default();
    for raw in [
        r"Log X:\demo\log",
        "z:/tmp/demo",
        r"\\server\share\demo",
        "//server/share",
        "File:///tmp/demo",
        "http://localhost/@fs/demo",
        "/Users/guest",
        "/home/test",
        "日志：/etc/config",
        "Path (/opt/demo)",
        "X&#58;&#92;demo",
        "&#x2f;home/test",
        "&#92;&#92;share&#92;file",
        "&sol;Users&sol;guest",
        "&nbsp;X&#58;/demo",
    ] {
        summary.heading(raw);
        assert!(summary.headings.is_empty(), "{raw}");
    }
    let source = "<template><h2>&#x2f;etc/demo</h2><h3>A/B &amp; C</h3><Real/></template>";
    let slots = parse(source, &BTreeSet::from(["content"])).unwrap();
    assert_eq!(slots["content"].headings, ["A/B & C"]);
    assert_eq!(slots["content"].components, ["Real"]);
}

#[test]
fn comments_cannot_start_or_end_interpolations() {
    let source = "<template><!-- {{ --><Real/><!-- }} --></template>";
    let slots = parse(source, &BTreeSet::from(["content"])).unwrap();
    assert_eq!(slots["content"].components, ["Real"]);
}

#[test]
fn only_inline_html_and_layout_slots_are_recognized() {
    let expected = BTreeSet::from(["main"]);
    let body = "<Panel><template #main><Real/></template></Panel></template>";
    let source = format!("<template lang='HTML'>{body}");
    assert!(parse(&source, &expected).unwrap().is_empty());
    for attr in ["LANG='pug'", "SrC='view.html'"] {
        assert!(parse(&format!("<template {attr}>{body}"), &expected).is_none());
    }
}

#[test]
fn named_slots_keep_only_static_content() {
    let source = r#"<script setup>const fake='<template><Fake/></template>'</script>
    <template><Layout><template #main><Diagnostics/><h2>项目诊断</h2>
    <template v-if="ready"><project-picker/><Diagnostics/></template>
    <h3>{{ '<Dynamic/>' }}</h3><!-- <Fake/> --><button>Open</button></template>
    <template v-slot:side><form><input><select/></form></template></Layout></template>"#;
    let slots = parse(source, &BTreeSet::from(["main", "side"])).unwrap();
    assert_eq!(slots["main"].components, ["Diagnostics", "project-picker"]);
    assert_eq!(slots["main"].headings, ["项目诊断"]);
    assert_eq!(slots["main"].controls, ["button"]);
    assert_eq!(slots["side"].controls, ["form", "input", "select"]);
}

#[test]
fn nested_slots_stay_with_their_declaring_block() {
    let source = r#"<template><page-layout><template #main>
        <Panel><template #side><Action/></template></Panel>
    </template><template #side><Summary/></template></page-layout></template>"#;
    let expected = BTreeSet::from(["main", "side"]);
    let slots = parse(source, &expected).unwrap();
    assert_eq!(slots["main"].components, ["Panel", "Action"]);
    assert_eq!(slots["side"].components, ["Summary"]);
    assert!(parse("<template lang='pug'><Panel/></template>", &expected).is_none());
}

#[test]
fn single_content_uses_full_template_only_when_unbound() {
    let expected = BTreeSet::from(["content"]);
    let slots = parse(
        "<template><Panel/><h1>Overview</h1><table/></template>",
        &expected,
    )
    .unwrap();
    assert_eq!(slots["content"].components, ["Panel"]);
    assert_eq!(slots["content"].headings, ["Overview"]);
    let bound = parse(
        "<template><Layout><template #content><FormView/></template></Layout></template>",
        &expected,
    )
    .unwrap();
    assert_eq!(bound["content"].components, ["FormView"]);
    assert!(parse("<template><Foo></template>", &expected).is_none());
}

#[test]
fn skips_missing_oversize_and_linked_views() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("project");
    let src = root.join("src");
    fs::create_dir_all(&src).unwrap();
    let page = json!({"id":"home","view":"src/Home.vue","regions":{"main":[{"blocks":[{"id":"content"}]}]}});
    assert!(describe_page(&root, &page).is_none());
    let file = src.join("Home.vue");
    let outside = temp.path().join("outside.vue");
    fs::write(&outside, "<template><Secret/></template>").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, &file).unwrap();
    #[cfg(windows)]
    if let Err(err) = std::os::windows::fs::symlink_file(&outside, &file) {
        assert_eq!(err.raw_os_error(), Some(1314));
    }
    assert!(describe_page(&root, &page).is_none());
    if file.is_symlink() {
        fs::remove_file(&file).unwrap();
    }
    fs::write(
        &file,
        format!("<template><Panel/></template>{}", " ".repeat(512 * 1024)),
    )
    .unwrap();
    assert!(describe_page(&root, &page).is_none());
    assert!(describe_page(&root, &json!({"view":"src/../../outside.vue"})).is_none());
}
