//! Shared, read-only source checks. Offsets refer to the original UTF-8
//! source. Ambiguous dynamic values get review notes, not invented failures.
use serde::Serialize;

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
            let html = mask(&cleaned, re!(r"(?is)<script\b[^>]*>.*?</script\s*>"));
            for c in re!(r"(?is)<style\b([^>]*)>(.*?)</style\s*>").captures_iter(&html) {
                let body = c.get(2).unwrap();
                let scoped = re!(r"(?i)(?:^|\s)(?:scoped|module)(?:\s|=|$)").is_match(&c[1]);
                if ext == "vue"
                    && !scoped
                    && (!body.as_str().trim().is_empty() || c[1].contains("src="))
                {
                    styles::leak(&mut ctx, c.get(0).unwrap().start());
                }
                styles::sheet(&mut ctx, body.start(), body.as_str(), &shared);
            }
            let markup = mask(&html, re!(r"(?is)<style\b[^>]*>.*?</style\s*>"));
            markup::check(&mut ctx, &markup, &shared);
            for c in re!(r"(?is)<script\b[^>]*>(.*?)</script\s*>").captures_iter(&cleaned) {
                let script = c.get(1).unwrap();
                styles::script(&mut ctx, script.start(), script.as_str());
            }
        }
        "css" | "scss" | "less" => {
            let name = path.rsplit('/').next().unwrap_or_default();
            if !cleaned.trim().is_empty()
                && !path.starts_with("src/styles/")
                && !name.contains(".module.")
                && !matches!(
                    name,
                    "app.css" | "global.css" | "main.css" | "tokens.css" | "index.css"
                )
            {
                styles::leak(&mut ctx, 0);
            }
            styles::sheet(&mut ctx, 0, &cleaned, &shared);
        }
        "ts" | "js" | "tsx" | "jsx" => styles::script(&mut ctx, 0, &cleaned),
        _ => {}
    }
    ctx.findings.sort_by_key(|d| (d.line, d.column, d.rule));
    ctx.findings
}
