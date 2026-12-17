use super::*;
use quick_xml::{
    Reader,
    events::{BytesStart, Event},
};
use std::sync::LazyLock;

mod child;
mod summary;
use summary::Summary;

// Skip raw SFC blocks without interpreting script text as markup.
fn template<'s>(mut source: &'s str, scripts: &mut Vec<&'s str>) -> Option<&'s str> {
    loop {
        let mut reader = Reader::from_str(source);
        let event = reader.read_event().ok()?;
        let rest = source.get(reader.buffer_position() as usize..)?;
        source = match event {
            Event::Start(tag) if tag.name().0 == "template" => {
                let external = tag.html_attributes().flatten().any(|a| {
                    a.key.0.eq_ignore_ascii_case("src")
                        || (a.key.0.eq_ignore_ascii_case("lang")
                            && !a.value.eq_ignore_ascii_case("html"))
                });
                return (!external).then_some(source);
            }
            Event::Start(tag) => {
                let (body, tail) = rest.split_once(&format!("</{}>", tag.name().0))?;
                child::script(&tag, body, scripts);
                tail
            }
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
        // Match the Vue binding scanner: only direct children of *Layout or *-layout declare page slots.
        let active = match self.stack.last() {
            Some((parent, "", _)) if parent.ends_with("Layout") || parent.ends_with("-layout") => {
                named(tag, expected).unwrap_or("")
            }
            Some((_, slot, _)) => *slot,
            None => "",
        };
        self.slots.entry(active).or_default().tag(tag);
        if !empty && !VOID.contains(&name) {
            self.stack.push((name.to_owned(), active, offset));
        }
    }

    fn close(&mut self, end: &str, source: &str) -> Option<()> {
        let (name, active, offset) = self.stack.pop()?;
        if name != end {
            return None;
        }
        let header_text = matches!(end, "span" | "strong")
            && self.stack.last().is_some_and(|(tag, ..)| tag == "header");
        if header_text || matches!(end, "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "header") {
            self.slots.get_mut(active)?.heading(source.get(offset..)?);
        }
        Some(())
    }
}

// Preserve byte offsets so scripts after the template come from the original SFC.
fn masked(source: &str) -> String {
    static MASK: LazyLock<regex::Regex> =
        LazyLock::new(|| regex::Regex::new(r"(?s)<!--.*?-->|\{\{.*?\}\}").unwrap());
    MASK.replace_all(source, |cap: &regex::Captures| {
        if cap[0].starts_with("{{") {
            format!("{{{{}}}}{}", " ".repeat(cap[0].len() - 4))
        } else {
            " ".repeat(cap[0].len())
        }
    })
    .into_owned()
}

fn scan<'a>(markup: &str, expected: &BTreeSet<&'a str>) -> Option<(Slots<'a>, usize)> {
    let source = masked(markup);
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
    for slot in scan.slots.values_mut() {
        slot.include_labels();
    }
    Some((scan.slots, reader.buffer_position() as usize))
}

fn page_slots<'a, 's>(
    source: &'s str,
    expected: &BTreeSet<&'a str>,
    scripts: &mut Vec<&'s str>,
) -> Option<Slots<'a>> {
    let markup = template(source, scripts)?;
    let (mut slots, end) = scan(markup, expected)?;
    let _ = template(markup.get(end..)?, scripts);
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
    let mut scripts = Vec::new();
    let mut slots = page_slots(std::str::from_utf8(&bytes).ok()?, &expected, &mut scripts)?;
    child::enrich(root, view, &scripts, &mut slots);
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
mod child_tests;
#[cfg(test)]
#[path = "slots_tests.rs"]
mod tests;
