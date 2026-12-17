use super::*;
use regex::Regex;

pub(super) fn script<'s>(tag: &BytesStart, body: &'s str, scripts: &mut Vec<&'s str>) {
    if tag.name().0 != "script" {
        return;
    }
    for attr in tag.html_attributes() {
        let Ok(attr) = attr else { return };
        if attr.key.0.eq_ignore_ascii_case("src")
            || (attr.key.0.eq_ignore_ascii_case("type")
                && !attr.value.eq_ignore_ascii_case("module")
                && !attr.value.eq_ignore_ascii_case("text/javascript"))
            || (attr.key.0.eq_ignore_ascii_case("lang")
                && !attr.value.eq_ignore_ascii_case("js")
                && !attr.value.eq_ignore_ascii_case("ts"))
        {
            return;
        }
    }
    scripts.push(body);
}

fn resolve(view: &str, spec: &str) -> Option<String> {
    if spec.len() > 512 || !(spec.starts_with("./") || spec.starts_with("../")) {
        return None;
    }
    let mut parts: Vec<_> = view.split('/').collect();
    parts.pop();
    for part in spec.split('/') {
        match part {
            "." => continue,
            ".." => {
                parts.pop()?;
            }
            _ if workspace::blocked(part) => return None,
            _ => parts.push(part),
        }
    }
    let path = parts.join("/");
    (path != view).then_some(path)
}

fn kebab(name: &str) -> String {
    let mut tag = String::new();
    for c in name.chars() {
        if c.is_ascii_uppercase() && !tag.is_empty() {
            tag.push('-');
        }
        tag.push(c.to_ascii_lowercase());
    }
    tag
}

// shortcut: stop at ambiguous JS tokens, use a JS parser if imports after them are needed.
fn imports(view: &str, source: &str, out: &mut BTreeMap<String, String>) {
    static TOKEN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r#"(?xs)
            // [^\r\n]* | /\* .*? \*/ | '(?:[^'\\\r\n]|\\.)*' | "(?:[^"\\\r\n]|\\.)*"
            | import\s+ ([a-zA-Z_$][a-zA-Z0-9_$]*) \s+from\s*
              (?: '([a-zA-Z0-9_./-]+\.vue)' | "([a-zA-Z0-9_./-]+\.vue)" )
            | [a-zA-Z0-9_$]+ | \S | [\r\n]
        "#,
        )
        .unwrap()
    });
    let mut start = true;
    let mut depth = 0usize;
    for token in TOKEN.captures_iter(source) {
        let text = &token[0];
        match text {
            "/" | "\\" | "\x60" | "'" | "\"" => break,
            "{" | "[" | "(" => depth += 1,
            "}" | "]" | ")" => depth = depth.saturating_sub(1),
            _ if text.starts_with('/') => continue,
            _ => {}
        }
        if start
            && depth == 0
            && let Some(name) = token.get(1)
            && valid_end(&source[token.get(0).unwrap().end()..])
            && let Some(spec) = token.get(2).or_else(|| token.get(3))
            && let Some(path) = resolve(view, spec.as_str())
        {
            out.insert(kebab(name.as_str()), path.clone());
            out.insert(name.as_str().to_owned(), path);
        }
        start = matches!(text, "\n" | "\r" | ";");
    }
}

fn valid_end(rest: &str) -> bool {
    let tail = rest.trim_start_matches([' ', '\t']);
    tail.is_empty()
        || tail.starts_with([';', '\r', '\n'])
        || tail.starts_with("//")
        || tail.starts_with("/*")
}

fn read(root: &Path, path: &str, budget: &mut u64) -> Option<Summary> {
    let bytes = workspace::bounded(root, path, (*budget).min(256 * 1024)).ok()?;
    *budget -= bytes.len() as u64;
    let markup = template(std::str::from_utf8(&bytes).ok()?, &mut Vec::new())?;
    let (mut slots, _) = scan(markup, &BTreeSet::new())?;
    slots.remove("")
}

pub(super) fn enrich(root: &Path, view: &str, scripts: &[&str], slots: &mut Slots) {
    let mut paths = BTreeMap::new();
    for script in scripts {
        imports(view, script, &mut paths);
    }
    let mut cache = BTreeMap::new();
    let mut budget = 1024 * 1024;
    let used = slots.values().flat_map(|slot| &slot.references);
    for path in used.filter_map(|name| paths.get(name)) {
        if cache.len() >= 12 || budget == 0 {
            break;
        }
        cache
            .entry(path)
            .or_insert_with(|| read(root, path, &mut budget));
    }
    for slot in slots.values_mut() {
        let references = std::mem::take(&mut slot.references);
        let children = references
            .iter()
            .filter_map(|name| Some((name, cache.get(paths.get(name)?)?.as_ref()?)));
        for (name, child) in children {
            slot.merge(name, child);
        }
        slot.finish();
    }
}
