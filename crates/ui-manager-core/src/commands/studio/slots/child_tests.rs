use super::*;

fn describe(root: &Path, source: &str) -> Value {
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join("src/View.vue"), source).unwrap();
    let page = json!({"view":"src/View.vue","regions":{},"overlays":[{"id":"content"}]});
    describe_page(root, &page).unwrap()["slots"]["content"].take()
}

#[test]
fn local_components_add_semantics_without_following_their_imports() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    fs::create_dir(root.join("src")).unwrap();
    fs::write(
        root.join("Report.vue"),
        r#"<script setup>
        import Diagnostics from './Report.vue'
        import Secret from './Secret.vue'
        </script><template><UiCard title="检查 &amp; 修复"><h2>工作区诊断</h2>
        <button/><ul/><Diagnostics/><Secret/></UiCard></template>"#,
    )
    .unwrap();
    fs::write(root.join("Secret.vue"), "<template><table/></template>").unwrap();
    fs::write(
        root.join("src/Skill.vue"),
        "<template><header><strong>Skills</strong></header>
        <UiButton/><UiSelect/><ui-input/><UiSwitch/><UiTabs/></template>",
    )
    .unwrap();
    let source = r#"<script setup lang="ts">import Diagnostics from '../Report.vue'</script>
        <template><!-- {{ --><Diagnostics/><diagnostics/><project-skill/>{{name}}</template>
        <script>import ProjectSkill from "./Skill.vue";</script>"#;
    let slot = describe(root, source);
    assert_eq!(slot["title"], "工作区诊断");
    assert_eq!(
        slot["summary"],
        "工作区诊断 · 按钮 · 无序列表 · 选择框 · 输入框"
    );
    let headings = json!(["工作区诊断", "检查 & 修复", "Skills"]);
    let controls = json!(["button", "ul", "select", "input", "nav"]);
    assert_eq!(slot["headings"], headings);
    assert_eq!(slot["controls"], controls);
    let page = describe(root, &source.replace("{{name}}", "<h1>Page</h1>"));
    assert_eq!(
        page["headings"],
        json!(["Page", "工作区诊断", "检查 & 修复"])
    );
    assert_eq!(page["title"], "Page");
}

#[test]
fn desktop_diagnostics_reports_only_first_level_structure() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("apps/desktop");
    let page = json!({"view":"src/views/ConnectView.vue","regions":{},
        "overlays":[{"id":"diagnostics"},{"id":"clients"}]});
    let result = describe_page(&root, &page).unwrap();
    let diagnostics = &result["slots"]["diagnostics"];
    assert_eq!(diagnostics["title"], "Diagnostics");
    assert!(
        diagnostics["summary"]
            .as_str()
            .unwrap()
            .contains("Health Summary")
    );
    assert_eq!(diagnostics["controls"], json!([]));
    assert!(
        result["slots"]["clients"]["controls"]
            .as_array()
            .unwrap()
            .contains(&json!("button"))
    );
}

#[test]
fn static_labels_are_filtered_after_decoding() {
    let temp = tempfile::tempdir().unwrap();
    fs::write(
        temp.path().join("Panel.vue"),
        r#"<template>
        <h2>&#123;&#123;secret&#125;&#125;</h2><h3>&lt;b&gt;hidden&lt;/b&gt;</h3>
        <section aria-label="&#47;opt&#47;private"><UiCard title="X&#58;&#92;file"/>
        <p title="&lt;tag"/><p title="&#123;&#123;value}}"/><UiCard :title="dynamic"/>
        <section aria-label="Profile &amp; settings"/><UiTable/></section></template>"#,
    )
    .unwrap();
    let slot = describe(
        temp.path(),
        "<script>import Panel from '../Panel.vue'</script>
        <template><Panel/></template>",
    );
    assert_eq!(slot["headings"], json!(["Profile & settings"]));
    assert_eq!(slot["summary"], "Profile & settings · 表格");
}

#[test]
fn invalid_children_leave_the_page_intact() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("project");
    fs::create_dir_all(root.join("src")).unwrap();
    let outside = temp.path().join("secret.vue");
    fs::write(&outside, "<template><h2>Private</h2><table/></template>").unwrap();
    let link = root.join("src/Linked.vue");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&outside, &link).unwrap();
    #[cfg(windows)]
    if let Err(err) = std::os::windows::fs::symlink_file(&outside, &link) {
        assert_eq!(err.raw_os_error(), Some(1314));
    }
    fs::write(root.join("src/Bad.vue"), "<template><table></template>").unwrap();
    fs::write(
        root.join("src/Huge.vue"),
        format!("<template><table/></template>{}", " ".repeat(256 * 1024)),
    )
    .unwrap();
    let slot = describe(
        &root,
        r#"<script setup>
        import Escape from '../../secret.vue'
        import Linked from './Linked.vue'
        import Missing from './Missing.vue'
        import Bad from './Bad.vue'
        import Huge from './Huge.vue'
        </script><template><Escape/><Linked/><Missing/><Bad/><Huge/><h1>Page</h1><form/></template>"#,
    );
    assert_eq!(slot["headings"], json!(["Page"]));
    assert_eq!(slot["controls"], json!(["form"]));
}

#[test]
fn linked_directories_cannot_supply_children() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("project");
    let src = root.join("src");
    fs::create_dir_all(&src).unwrap();
    let other = temp.path().join("other");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("Panel.vue"), "<template><table/></template>").unwrap();
    #[cfg(windows)]
    assert!(
        std::process::Command::new("cmd")
            .current_dir(&src)
            .args(["/D", "/C", "mklink", "/J", "linked", r"..\..\other"])
            .output()
            .unwrap()
            .status
            .success()
    );
    #[cfg(unix)]
    std::os::unix::fs::symlink(other, src.join("linked")).unwrap();
    let slot = describe(
        &root,
        "<script>import Panel from './linked/Panel.vue'</script>
        <template><Panel/></template>",
    );
    assert_eq!(slot["controls"], json!([]));
    assert!(slot["title"].is_null());
}

#[test]
fn only_literal_relative_default_imports_are_used() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    for dir in ["src", "src/node_modules", "src/.git", "src/ui-gen"] {
        fs::create_dir_all(root.join(dir)).unwrap();
        fs::write(
            root.join(dir).join("Secret.vue"),
            "<template><table/></template>",
        )
        .unwrap();
    }
    for spec in [
        "Secret.vue",
        "/Secret.vue",
        "./Secret.vue?raw",
        "./Secret.vue#id",
        "https://site/Secret.vue",
        ".\\Secret.vue",
        "./Secret\0.vue",
        "./node_modules/Secret.vue",
        "./.git/Secret.vue",
        "./ui-gen/Secret.vue",
    ] {
        let source =
            format!("<script>import Hide from '{spec}'</script><template><Hide/></template>");
        assert_eq!(describe(root, &source)["controls"], json!([]), "{spec}");
    }
    let source = r#"<script setup>
        // import Hide from './Secret.vue'
        /*
        import Hide from './Secret.vue'
        */
        const x = "import Hide from './Secret.vue'"
        const Hide = import('./Secret.vue')
        </script><template><Hide/></template>"#;
    assert_eq!(describe(root, source)["controls"], json!([]));
}

#[test]
fn script_language_and_type_ignore_ascii_case() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    fs::write(root.join("Demo.vue"), "<template><button/></template>").unwrap();
    for attrs in [
        r#"lang="TS" setup"#,
        r#"type="Module""#,
        "lang='Js' type='Text/JavaScript'",
    ] {
        let source = format!(
            "<script {attrs}>import Demo from '../Demo.vue'</script>
            <template><Demo/></template>"
        );
        assert_eq!(
            describe(root, &source)["controls"],
            json!(["button"]),
            "{attrs}"
        );
    }
}

#[test]
fn ignores_non_script_blocks_and_non_declarations() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    fs::write(root.join("Demo.vue"), "<template><button/></template>").unwrap();
    let import = "import Demo from '../Demo.vue'";
    for block in [
        format!("<style>{import}</style>"),
        format!("<!-- <script>{import}</script> -->"),
        format!("<script src='external.js'>{import}</script>"),
        format!("<script type='application/json'>{import}</script>"),
        format!("<script>{import} + suffix</script>"),
        format!("<script>const text = \x60\n{import}\n\x60</script>"),
        format!("<script>function f() {{\n{import}\n}}</script>"),
    ] {
        let slot = describe(root, &format!("{block}<template><Demo/></template>"));
        assert_eq!(slot["controls"], json!([]), "{block}");
    }
}

fn budget_page(root: &Path, count: usize, size: usize) -> String {
    let mut imports = String::from("import Alias from '../File0.vue';");
    let mut tags = String::from("<Alias/>");
    for i in 0..=count {
        imports.push_str(&format!("import File{i} from '../File{i}.vue';"));
        tags.push_str(&format!("<File{i}/>"));
        let tag = if i == count { "table" } else { "input" };
        let mut file = format!("<template><{tag}/></template>").into_bytes();
        file.resize(size, b' ');
        fs::write(root.join(format!("File{i}.vue")), file).unwrap();
    }
    format!("<script>{imports}</script><template>{tags}</template>")
}

#[test]
fn budgets_count_unique_files_and_bytes_per_page() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    for (count, size) in [(12, 128), (4, 256 * 1024)] {
        let source = budget_page(root, count, size);
        assert_eq!(describe(root, &source)["controls"], json!(["input"]));
        fs::write(
            root.join(format!("File{}.vue", count - 1)),
            "<template><form/></template>",
        )
        .unwrap();
        let slot = describe(root, &source);
        assert!(
            slot["controls"]
                .as_array()
                .unwrap()
                .contains(&json!("form"))
        );
    }
}
