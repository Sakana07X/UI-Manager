use super::*;
use quick_xml::{
    Reader,
    escape::unescape,
    events::{BytesStart, Event},
};
use std::sync::LazyLock;

#[derive(Default, serde::Serialize)]
struct Summary {
    components: Vec<String>,
    headings: Vec<String>,
    controls: Vec<String>,
}

fn add(list: &mut Vec<String>, value: &str, limit: usize) {
    if list.len() < limit && !list.iter().any(|v| v == value) {
        list.push(value.to_owned());
    }
}

impl Summary {
    fn tag(&mut self, name: &str) {
        const CONTROLS: &[&str] = &[
            "table", "form", "input", "select", "textarea", "button", "dialog", "nav", "details",
            "ul", "ol",
        ];
        if CONTROLS.contains(&name) {
            add(&mut self.controls, name, 5);
        } else if name.len() <= 96
            && (name.starts_with(|c: char| c.is_ascii_uppercase()) || name.contains('-'))
            && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        {
            add(&mut self.components, name, 6);
        }
    }

    fn heading(&mut self, raw: &str) {
        if raw.len() > 512 || raw.contains("{{") || raw.contains('<') {
            return;
        }
        let text = unescape(raw)
            .unwrap_or(raw.into())
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if !text.is_empty() && text.chars().count() <= 40 {
            add(&mut self.headings, &text, 3);
        }
    }
}

// Skip raw SFC blocks without interpreting script text as markup.
fn template(mut source: &str) -> Option<&str> {
    loop {
        let mut reader = Reader::from_str(source);
        let event = reader.read_event().ok()?;
        let rest = source.get(reader.buffer_position() as usize..)?;
        source = match event {
            Event::Start(tag) if tag.name().0 == "template" => {
                let external = tag
                    .html_attributes()
                    .flatten()
                    .any(|a| a.key.0 == "src" || (a.key.0 == "lang" && a.value != "html"));
                return (!external).then_some(source);
            }
            Event::Start(tag) => rest.split_once(&format!("</{}>", tag.name().0))?.1,
            Event::Comment(_) | Event::Text(_) | Event::Empty(_) => rest,
            _ => return None,
        };
    }
}

fn named<'a>(tag: &BytesStart, expected: &BTreeSet<&'a str>) -> Option<&'a str> {
    if tag.name().0 != "template" {
        return None;
    }
    tag.html_attributes().flatten().find_map(|attr| {
        let key = attr.key.0;
        let name = key
            .strip_prefix('#')
            .or_else(|| key.strip_prefix("v-slot:"))?;
        expected.get(name).copied()
    })
}

const VOID: &[&str] = &[
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];

type Slots<'a> = BTreeMap<&'a str, Summary>;
#[derive(Default)]
struct Scan<'a> {
    slots: Slots<'a>,
    stack: Vec<(String, &'a str, usize)>,
}

impl<'a> Scan<'a> {
    fn open(&mut self, tag: &BytesStart, expected: &BTreeSet<&'a str>, offset: usize, empty: bool) {
        let name = tag.name().0;
        let active = match self.stack.last() {
            Some((parent, "", _)) if parent.ends_with("Layout") || parent.ends_with("-layout") => {
                named(tag, expected).unwrap_or("")
            }
            Some((_, slot, _)) => *slot,
            None => "",
        };
        self.slots.entry(active).or_default().tag(name);
        if !empty && !VOID.contains(&name) {
            self.stack.push((name.to_owned(), active, offset));
        }
    }

    fn close(&mut self, end: &str, source: &str) -> Option<()> {
        let (name, active, offset) = self.stack.pop()?;
        if name != end {
            return None;
        }
        if matches!(end, "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
            self.slots.get_mut(active)?.heading(source.get(offset..)?);
        }
        Some(())
    }
}

fn parse<'a>(source: &str, expected: &BTreeSet<&'a str>) -> Option<Slots<'a>> {
    static EXPRESSION: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"(?s)\{\{.*?\}\}").unwrap());
    let source = EXPRESSION.replace_all(template(source)?, "{{}}");
    let mut reader = Reader::from_str(&source);
    reader.config_mut().allow_dangling_amp = true;
    reader.config_mut().check_end_names = false; // Vue also accepts HTML void elements.
    let mut scan = Scan::default();
    loop {
        let start = reader.buffer_position() as usize;
        let event = reader.read_event().ok()?;
        let offset = reader.buffer_position() as usize;
        if scan.stack.len() > 128 {
            return None;
        }
        match &event {
            Event::Start(tag) if matches!(tag.name().0, "script" | "style") => return None,
            Event::Start(tag) => scan.open(tag, expected, offset, false),
            Event::Empty(tag) => scan.open(tag, expected, offset, true),
            Event::End(tag) => scan.close(tag.name().0, source.get(..start)?)?,
            Event::Eof => return None,
            _ => continue,
        }
        if scan.stack.is_empty() {
            break;
        }
    }
    let mut slots = scan.slots;
    let fallback = slots.remove("")?;
    if expected.len() == 1 && expected.contains("content") {
        slots.entry("content").or_insert(fallback);
    }
    Some(slots)
}

fn describe_page(root: &Path, page: &Value) -> Option<Value> {
    crate::storage::check_path(root).ok()?;
    let view = page["view"].as_str()?;
    if !vue_view(view) {
        return None;
    }
    let bytes = workspace::bounded(root, view, 512 * 1024).ok()?;
    let expected = page["regions"]
        .as_object()?
        .values()
        .flat_map(array)
        .flat_map(|row| array(&row["blocks"]))
        .chain(array(&page["overlays"]))
        .filter_map(|block| block["id"].as_str())
        .collect();
    let slots = parse(std::str::from_utf8(&bytes).ok()?, &expected)?;
    Some(json!({"view":view,"slots":slots}))
}

pub(super) fn summaries(root: &Path, pages: &[Value]) -> Value {
    let mut out = json!({});
    for page in pages {
        if let Some(value) = describe_page(root, page) {
            out[page["id"].as_str().unwrap_or_default()] = value;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
