use super::Context;

pub(super) fn leak(ctx: &mut Context, at: usize) {
    ctx.emit(
        at,
        "UI002",
        "Unscoped page styles can leak",
        "Use scoped styles, a CSS module or an explicit shared entry",
        false,
    );
}

pub(super) fn color(ctx: &mut Context, at: usize, value: &str) {
    // var(--token, fallback) is intentional. A URL fragment is not a color.
    let value = super::mask(
        value,
        re!(r"(?i)\b(?:var\(\s*--[\w-]+\s*,|url\()(?:[^()]|\([^()]*\))*\)"),
    );
    for m in re!(r"(?i)#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})\b|\b(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb|color)\(").find_iter(&value) {
        ctx.emit(at+m.start(),"UI001","Literal color in business code","Use a semantic var(--ui-…) token",false);
    }
}

pub(super) fn script(ctx: &mut Context, at: usize, source: &str) {
    let code = super::mask(source, re!(r"(?m)//[^\n]*"));
    for c in re!(r#"(?i)(?:\b(?:\w*color|background|fill|stroke|shadow|border)\s*[:=]\s*|\.style\.\w+\s*=\s*)['"]([^'"]+)['"]"#).captures_iter(&code) {
        let value=c.get(1).unwrap();
        color(ctx,at+value.start(),value.as_str());
    }
}

struct Block<'a> {
    selector: &'a str,
    body: &'a str,
    start: usize,
    reduced: bool,
    safe: bool,
}

fn blocks(css: &str) -> Vec<Block<'_>> {
    let mut stack = Vec::new();
    let mut out = Vec::new();
    let mut from = 0;
    for (pos, c) in css.match_indices(['{', '}']) {
        if c == "{" {
            let sel = css[from..pos].trim();
            let (mut reduced, mut safe) = stack.last().copied().unwrap_or((false, false));
            reduced |= re!(r"(?i)prefers-reduced-motion\s*:\s*reduce\b").is_match(sel);
            safe |= re!(r"(?i)prefers-reduced-motion\s*:\s*no-preference\b").is_match(sel);
            stack.push((reduced, safe));
            if let Some(end) = css[pos + 1..].find(['{', '}']) {
                let stop = pos + 1 + end;
                if css.as_bytes()[stop] == b'}' {
                    out.push(Block {
                        selector: sel,
                        body: &css[pos + 1..stop],
                        start: pos + 1,
                        reduced,
                        safe,
                    });
                }
            }
        } else {
            stack.pop();
        }
        from = pos + 1;
    }
    out
}

fn reduced_for(selector: &str, styles: &[Block<'_>]) -> bool {
    selector.split(',').all(|sel| styles.iter().any(|b| {
        b.reduced && b.selector.split(',').any(|s| {
            let s=s.trim();
            s=="*" || !s.is_empty() && s==sel.trim()
        }) && re!(r"(?i)(?:^|;)\s*(?:(?:transform|scale|translate|animation|transition)\s*:\s*none\b|(?:animation|transition)-duration\s*:\s*(?:0(?:\.0+)?(?:ms|s)?|0?\.01ms)\b)").is_match(b.body)
    }))
}

pub(super) fn sheet(ctx: &mut Context, offset: usize, css: &str, shared: &str) {
    let mut styles = blocks(css);
    let count = styles.len();
    styles.extend(blocks(shared));
    for b in &styles[..count] {
        declarations(
            ctx,
            offset + b.start,
            b.body,
            b.safe || b.reduced || reduced_for(b.selector, &styles),
        );
    }
}

pub(super) fn inline(ctx: &mut Context, at: usize, value: &str, shared: &str) {
    declarations(ctx, at, value, reduced_for("", &blocks(shared)));
}

fn declarations(ctx: &mut Context, base: usize, body: &str, reduced: bool) {
    let mut start = 0;
    for field in body.split(';') {
        let offset = base + start;
        start += field.len() + 1;
        let Some((key, value)) = field.split_once(':') else {
            continue;
        };
        let at = offset + key.len() + 1;
        let key = key.trim().to_ascii_lowercase();
        let prop = key.as_str();
        if !prop.starts_with("--ui-") && !matches!(prop, "content" | "font-family" | "font") {
            color(ctx, at, value);
        }
        if !reduced
            && ((prop == "transform"
                && re!(r"(?i)\b(?:translate|scale)(?:[xyz]|3d)?\(").is_match(value))
                || (matches!(prop, "translate" | "scale")
                    && !matches!(value.trim(), "none" | "0" | "1")))
        {
            ctx.emit(
                at,
                "UI003",
                "Movement lacks a reduced-motion alternative",
                "Disable motion for the same selector in prefers-reduced-motion: reduce",
                false,
            );
        }
        let number = |unit: &str| {
            value
                .trim()
                .split('!')
                .next()?
                .trim()
                .strip_suffix(unit)?
                .parse::<f64>()
                .ok()
        };
        let responsive = |property: &str, allowed: &[&str]| {
            body.split(';')
                .filter_map(|field| field.split_once(':'))
                .any(|(key, v)| property == key.trim() && allowed.contains(&v.trim()))
        };
        let exceeds = match prop {
            "z-index" => number("").is_some_and(|n| n > 70.0),
            "width" | "inline-size" | "min-width" | "min-inline-size" => {
                let narrow = responsive("max-width", &["100%", "100vw"])
                    || responsive("max-inline-size", &["100%", "100vw"]);
                (!narrow || prop.starts_with("min-")) && number("px").is_some_and(|n| n > 375.0)
            }
            "height" | "block-size" | "min-height" | "min-block-size" => {
                number("vh") == Some(100.0) && !responsive(prop, &["100dvh", "100svh"])
            }
            _ => false,
        };
        if exceeds {
            ctx.emit(
                at,
                "UI005",
                "Layer or size exceeds the viewport contract",
                "Use a registered layer (≤70), responsive width or 100dvh",
                false,
            );
        }
    }
}
