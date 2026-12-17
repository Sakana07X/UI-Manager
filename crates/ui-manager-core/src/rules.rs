//! Shared, read-only source checks. Offsets refer to the original UTF-8
//! source. Ambiguous dynamic values get review notes, not invented failures.
use serde::Serialize;
use serde_json::Value;

pub(crate) fn layout_mode(page: &Value) -> Result<(), String> {
    if let Some(mode) = page.get("layoutMode")
        && !matches!(mode.as_str(), Some("document" | "workbench"))
    {
        return Err("Invalid layoutMode".into());
    }
    Ok(())
}

fn caption(value: &Value, limit: usize) -> bool {
    value.as_str().is_some_and(|s| {
        !s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
            .is_empty()
            && s.chars().count() <= limit
            && !s.contains(['<', '>', '{', '}'])
            && !s.chars().any(char::is_control)
    })
}

pub(crate) fn block_label(block: &Value) -> Result<(), String> {
    if block.get("label").is_some_and(|v| !caption(v, 80)) {
        return Err("Invalid block label".into());
    }
    Ok(())
}

pub(crate) fn navigation_group(nav: &Value) -> Result<Option<&str>, String> {
    if nav.get("group").is_some_and(|v| !caption(v, 64)) {
        return Err("Invalid navigation group".into());
    }
    Ok(nav["group"].as_str())
}

macro_rules! re {
    ($pattern:literal) => {{
        static PATTERN: std::sync::LazyLock<regex::Regex> =
            std::sync::LazyLock::new(|| regex::Regex::new($pattern).unwrap());
        &*PATTERN
    }};
}

mod markup;
mod styles;
#[cfg(test)]
mod tests;

#[derive(Debug, Serialize)]
pub struct Diagnostic {
    pub file: String,
    pub line: usize,
    pub column: usize,
    pub rule: &'static str,
    pub severity: &'static str,
    pub message: &'static str,
    pub fix: &'static str,
}

struct Context<'a> {
    path: &'a str,
    source: &'a str,
    icons: &'a [String],
    findings: Vec<Diagnostic>,
}

impl Context<'_> {
    fn emit(
        &mut self,
        offset: usize,
        rule: &'static str,
        message: &'static str,
        fix: &'static str,
        review: bool,
    ) {
        let before = &self.source[..offset];
        self.findings.push(Diagnostic {
            file: self.path.into(),
            rule,
            message,
            fix,
            severity: if review { "review" } else { "blocker" },
            line: before.bytes().filter(|b| *b == b'\n').count() + 1,
            column: before
                .rsplit('\n')
                .next()
                .unwrap_or_default()
                .chars()
                .count()
                + 1,
        });
    }
}

/// Remove comments without shifting byte positions (including non-ASCII text).
fn mask(source: &str, pattern: &regex::Regex) -> String {
    let mut text = source.to_owned();
    for m in pattern.find_iter(source) {
        text.replace_range(m.range(), &" ".repeat(m.len()));
    }
    text
}

pub fn scan(path: &str, source: &str, icons: &[String]) -> Vec<Diagnostic> {
    scan_with_css(path, source, icons, "")
}

/// shared_css must contain only styles actually loaded by the target page.
pub fn scan_with_css(
    path: &str,
    source: &str,
    icons: &[String],
    shared_css: &str,
) -> Vec<Diagnostic> {
    scan_with_options(path, source, icons, shared_css, &[])
}

pub fn scan_with_options(
    path: &str,
    source: &str,
    icons: &[String],
    shared_css: &str,
    allowed: &[String],
) -> Vec<Diagnostic> {
    let mut ctx = Context {
        path,
        source,
        icons,
        findings: Vec::new(),
    };
    let ext = path
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let cleaned = mask(source, re!(r"(?s)<!--.*?-->|/\*.*?\*/"));
    let shared = mask(shared_css, re!(r"(?s)/\*.*?\*/"));
    match ext.as_str() {
        "vue" | "html" | "htm" => {
            scan_markup(&mut ctx, &cleaned, &shared, ext == "vue");
        }
        "css" | "scss" | "less" => {
            check_entry(&mut ctx, &cleaned, allowed);
            styles::sheet(&mut ctx, 0, &cleaned, &shared);
        }
        "ts" | "js" | "tsx" | "jsx" => styles::script(&mut ctx, 0, &cleaned),
        _ => {}
    }
    ctx.findings.sort_by_key(|d| (d.line, d.column, d.rule));
    ctx.findings
}

fn scan_markup(ctx: &mut Context<'_>, cleaned: &str, shared: &str, vue: bool) {
    let html = mask(cleaned, re!(r"(?is)<script\b[^>]*>.*?</script\s*>"));
    for c in re!(r"(?is)<style\b([^>]*)>(.*?)</style\s*>").captures_iter(&html) {
        let body = c.get(2).unwrap();
        let scoped = re!(r"(?i)(?:^|\s)(?:scoped|module)(?:\s|=|$)").is_match(&c[1]);
        if vue && !scoped && (!body.as_str().trim().is_empty() || c[1].contains("src=")) {
            styles::leak(ctx, c.get(0).unwrap().start());
        }
        styles::sheet(ctx, body.start(), body.as_str(), shared);
    }
    let markup = mask(&html, re!(r"(?is)<style\b[^>]*>.*?</style\s*>"));
    markup::check(ctx, &markup, shared);
    for c in re!(r"(?is)<script\b[^>]*>(.*?)</script\s*>").captures_iter(cleaned) {
        let script = c.get(1).unwrap();
        styles::script(ctx, script.start(), script.as_str());
    }
}

fn check_entry(ctx: &mut Context<'_>, cleaned: &str, allowed: &[String]) {
    let path = ctx.path;
    let name = path.rsplit('/').next().unwrap_or_default();
    if !cleaned.trim().is_empty()
        && !allowed.iter().any(|entry| entry == path)
        && !path.starts_with("src/styles/")
        && !name.contains(".module.")
        && !matches!(
            name,
            "app.css" | "global.css" | "main.css" | "tokens.css" | "index.css"
        )
    {
        styles::leak(ctx, 0);
    }
}

pub(crate) fn shared_paths(b: &serde_json::Value) -> Result<Vec<String>, String> {
    let Some(entries) = b.get("sharedStyles") else {
        return Ok(vec![]);
    };
    let paths: Vec<String> =
        serde_json::from_value(entries.clone()).map_err(|_| "Expected sharedStyles paths")?;
    let mut seen = std::collections::BTreeSet::new();
    for path in &paths {
        if !path.starts_with("src/")
            || path.to_ascii_lowercase().starts_with("src/ui-gen/")
            || path.contains("..")
            || path.contains([':', '\\'])
            || path.chars().any(char::is_control)
            || path
                .split('/')
                .any(|p| p.is_empty() || p.ends_with(['.', ' ']))
            || !matches!(path.rsplit_once('.'), Some((stem, "css" | "scss" | "less")) if !stem.ends_with('/'))
            || !seen.insert(path)
        {
            return Err("Invalid or duplicate sharedStyles path".into());
        }
    }
    Ok(paths)
}
