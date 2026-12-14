use super::{Context, styles};
use std::collections::HashMap;

type Attrs<'a> = HashMap<String, (&'a str, usize)>;

fn attrs(tag: &str, start: usize) -> Attrs<'_> {
    re!(r#"(?s)\s+([:@\w.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?"#)
        .captures_iter(tag)
        .map(|c| {
            let val = c.get(2).or(c.get(3)).or(c.get(4));
            (
                c[1].to_ascii_lowercase(),
                val.map_or(("", start), |m| (m.as_str(), start + m.start())),
            )
        })
        .collect()
}

fn value<'a>(a: &Attrs<'a>, key: &str) -> &'a str {
    a.get(key).map_or("", |p| p.0.trim())
}

fn named(a: &Attrs) -> bool {
    [
        "aria-label",
        "aria-labelledby",
        "title",
        ":aria-label",
        ":aria-labelledby",
        "v-bind:aria-label",
        "v-bind:aria-labelledby",
    ]
    .iter()
    .any(|name| !value(a, name).is_empty())
}

fn icon(ctx: &mut Context, at: usize, a: &Attrs) {
    let direct = value(a, "name");
    let dynamic = a.get(":name").or_else(|| a.get("v-bind:name"));
    let mut names = vec![direct];
    if let Some((expression, _)) = dynamic {
        let choices = value(a, "data-ui-icons");
        if !choices.is_empty() {
            names = choices
                .split([',', ' '])
                .filter(|n| !n.is_empty())
                .collect();
        } else {
            // A bound string literal or a two-literal conditional is enumerable.
            if !re!(r#"^\s*(?:[^?'"]+\?\s*['"][\w:-]+['"]\s*:\s*)?['"][\w:-]+['"]\s*$"#)
                .is_match(expression)
            {
                ctx.emit(
                    at,
                    "UI006",
                    "Dynamic icon candidates unknown",
                    "Declare project.icons.candidates and use registered alternatives",
                    true,
                );
                return;
            }
            names = re!(r#"['"]([\w:-]+)['"]"#)
                .captures_iter(expression)
                .map(|c| c.get(1).unwrap().as_str())
                .collect();
        }
    }
    if names.is_empty()
        || names
            .iter()
            .any(|n| !ctx.icons.iter().any(|icon| icon == n))
    {
        ctx.emit(
            at,
            "UI006",
            "Icon outside the primary or custom registry",
            "Use a qualified registered icon name",
            false,
        );
    }
}

fn small(a: &Attrs) -> bool {
    let mut known = false;
    for name in ["width", "height"] {
        let raw = value(a, name);
        let style = value(a, "style");
        let raw = style
            .split(';')
            .filter_map(|field| field.split_once(':'))
            .filter(|(key, _)| key.trim().eq_ignore_ascii_case(name))
            .map(|(_, v)| v.trim())
            .next_back()
            .unwrap_or(raw);
        if raw.is_empty() {
            continue;
        }
        let Ok(size) = raw.trim_end_matches("px").parse::<f32>() else {
            return false;
        };
        if !(0.0..=48.0).contains(&size) {
            return false;
        }
        known = true;
    }
    known
}

fn action(ctx: &mut Context, at: usize, tag: &str, a: &Attrs, rest: &str) {
    let native = matches!(
        tag,
        "input" | "button" | "summary" | "select" | "textarea" | "label" | "option"
    ) || (tag == "a"
        && ["href", ":href", "v-bind:href"]
            .iter()
            .any(|key| a.contains_key(*key)));
    let click = a.keys().any(|k| {
        matches!(
            k.split('.').next(),
            Some("onclick" | "@click" | "v-on:click")
        )
    });
    let key = a.keys().any(|k| {
        matches!(
            k.split('.').next(),
            Some("onkeydown" | "onkeyup" | "@keyup" | "@keydown" | "v-on:keyup" | "v-on:keydown")
        )
    });
    if !native && click && !(key && value(a, "tabindex") == "0" && !value(a, "role").is_empty()) {
        ctx.emit(
            at,
            "UI004",
            "Non-interactive element relies on clicking",
            "Use a native button or provide role, focus and keyboard handling",
            false,
        );
    }
    if tag == "img"
        && !["alt", ":alt", "v-bind:alt"]
            .iter()
            .any(|key| a.contains_key(*key))
    {
        ctx.emit(
            at,
            "UI004",
            "Image lacks alternative text",
            "Add meaningful alt text, or alt=\"\" for decoration",
            false,
        );
    }
    if tag == "button" && !named(a) {
        let body = re!(r"(?i)</button\s*>")
            .find(rest)
            .map_or("", |m| &rest[..m.start()]);
        let visible = re!(r"(?s)<[^>]*>").replace_all(body, "");
        let labelled_image = re!(r"(?i)<img\b[^>]*>").find_iter(body).any(|image| {
            let attr = attrs(image.as_str(), 0);
            ["alt", ":alt", "v-bind:alt"]
                .iter()
                .any(|key| !value(&attr, key).is_empty())
        });
        if visible.trim().is_empty() && !labelled_image && !re!(r"(?i)<slot\b").is_match(body) {
            ctx.emit(
                at,
                "UI004",
                "Button has no accessible name",
                "Add visible text or a localized aria-label",
                false,
            );
        }
    }
}

pub(super) fn check(ctx: &mut Context, markup: &str, shared: &str) {
    let mut stack: Vec<(String, bool)> = Vec::new();
    for c in
        re!(r#"(?s)<(/?)([A-Za-z][\w.-]*)\b(?:[^<>"']|"[^"]*"|'[^']*')*>"#).captures_iter(markup)
    {
        let tag = c[2].to_ascii_lowercase();
        if &c[1] == "/" {
            if let Some(idx) = stack.iter().rposition(|v| v.0 == tag) {
                stack.truncate(idx);
            }
            continue;
        }
        let m = c.get(0).unwrap();
        let at = m.start();
        let a = attrs(m.as_str(), at);
        let exempt = a.contains_key("data-ui-brand")
            || a.contains_key("data-ui-chart")
            || stack.last().is_some_and(|v| v.1);
        if tag == "svg" && !exempt && small(&a) {
            ctx.emit(
                at,
                "UI006",
                "Small inline SVG outside a brand or chart",
                "Replace it with a registered UiIcon",
                false,
            );
        }
        if matches!(tag.as_str(), "uiicon" | "ui-icon") {
            icon(ctx, at, &a);
        }
        if c[2].starts_with(|ch: char| ch.is_ascii_lowercase()) && !tag.contains('-') {
            action(ctx, at, &tag, &a, &markup[m.end()..]);
        }
        if let Some((classes, pos)) = a.get("class") {
            for literal in re!(r"(?i)(?:bg|text|border|fill|stroke|ring)-\[(#[a-f0-9]{3,8})\]")
                .captures_iter(classes)
            {
                let m = literal.get(1).unwrap();
                styles::color(ctx, *pos + m.start(), m.as_str());
            }
        }
        if let Some((inline, pos)) = a.get("style") {
            styles::inline(ctx, *pos, inline, shared);
        }
        for key in [":style", "v-bind:style"] {
            if let Some((expr, pos)) = a.get(key) {
                styles::script(ctx, *pos, expr);
            }
        }
        if !m.as_str().ends_with("/>")
            && !matches!(
                tag.as_str(),
                "img"
                    | "input"
                    | "br"
                    | "link"
                    | "meta"
                    | "hr"
                    | "source"
                    | "area"
                    | "base"
                    | "embed"
                    | "track"
                    | "wbr"
                    | "col"
                    | "param"
            )
        {
            stack.push((tag, exempt));
        }
    }
}
