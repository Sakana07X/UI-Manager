//! Dependency-free Web Components. Filesystem writes belong to the build transaction.
use crate::{
    compose::{spans, validate_pages},
    registry::{array, find, slug, text},
    tokens,
};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt::Write,
};

#[path = "html_icon.rs"]
mod html_icon;
mod layout;

mod sprite;
pub(crate) use sprite::icon_names;
use sprite::sprite_with;

const REGION: &str = "\n.ui-region { display:grid; gap:var(--ui-gap); min-inline-size:0; }";
const TRACKS: &str = "\n@media (min-width:1024px) { .ui-row--tracks { grid-template-columns:var(--ui-cols); } .ui-row--tracks > .ui-block { grid-column:auto; } }";

const LAYOUT: &str = r#":host { display:block; color:var(--ui-text-primary); font:var(--ui-body)/var(--ui-leading) var(--ui-font) }
:host([hidden]) { display:none }
.ui-page,.ui-row { display:grid; gap:var(--ui-gap); min-inline-size:0 }
.ui-row { grid-template-columns:repeat(12,minmax(0,1fr)) }
.ui-block { min-inline-size:0; grid-column:span var(--phone); overflow-wrap:anywhere }
@media (min-width:640px) { .ui-block { grid-column:span var(--tablet) } }
@media (min-width:1024px) { .ui-block { grid-column:span var(--desk) } }
@media (max-width:639px) { [data-mobile="bottom-sheet"] ::slotted(dialog) { margin:auto 0 0; inline-size:100%; max-inline-size:100%; max-block-size:90dvh; padding-block-end:max(1.5rem, env(safe-area-inset-bottom)) } }
nav { display:flex; gap:var(--ui-gap); flex-wrap:wrap }
a { color:var(--ui-brand) }
a:focus-visible { outline:2px solid var(--ui-border-strong) }
@media (prefers-reduced-motion:reduce) { :host { --ui-spring-sm:0ms; --ui-spring-md:0ms; --ui-spring-lg:0ms } }"#;

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn component(id: &str, markup: &str, extra: &str) -> String {
    let region = if markup.contains("class=\"ui-region\"") {
        REGION
    } else {
        ""
    };
    let tracks = if markup.contains("class=\"ui-row ui-row--tracks\"") {
        TRACKS
    } else {
        ""
    };
    let markup = markup
        .replace('\\', "\\\\")
        .replace('\u{60}', "\\u0060")
        .replace('$', "\\u0024");
    format!(
        "customElements.define('ui-{id}-layout', class extends HTMLElement {{\n  constructor() {{\n    super();\n    this.attachShadow({{mode:'open'}}).innerHTML = \u{60}<style>{LAYOUT}{region}{tracks}{extra}</style>\n{markup}\u{60};\n  }}\n}});\n"
    )
}

fn page_markup(page: &Value) -> Result<(String, Vec<&str>), String> {
    let mut slot_ids = Vec::new();

    let id = slug(&page["id"])?;
    let mode = layout::mode(page);
    let mut markup = format!("<div class=\"ui-page\" data-page=\"{id}\"{mode}>\n");

    let regions = page["regions"].as_object().ok_or("missing regions")?;
    let wrap = regions.len() != 1 || !regions.contains_key("main");
    for (name, rows) in regions {
        if wrap {
            writeln!(
                markup,
                r#"  <section class="ui-region" data-region="{name}">"#
            )
            .unwrap();
        }
        for row in array(rows)? {
            render_row(row, &mut markup, &mut slot_ids)?;
        }
        if wrap {
            markup.push_str("  </section>\n");
        }
    }
    for overlay in page["overlays"].as_array().into_iter().flatten() {
        let name = slug(&overlay["id"])?;
        slot_ids.push(name);
        writeln!(markup,r#"  <div data-overlay="{name}" data-mobile="bottom-sheet"><slot name="{name}"></slot></div>"#).unwrap();
    }
    markup.push_str("</div>");
    Ok((markup, slot_ids))
}

fn render_row<'a>(
    row: &'a Value,
    markup: &mut String,
    slot_ids: &mut Vec<&'a str>,
) -> Result<(), String> {
    let desktop = spans(row, 1280)?;
    let tablet = spans(row, 768)?;
    let phone = spans(row, 375)?;
    if let Some(columns) = row.get("columns") {
        let tracks = array(columns)?
            .iter()
            .map(text)
            .collect::<Result<Vec<_>, _>>()?
            .join(" ");
        writeln!(
            markup,
            r#"  <div class="ui-row ui-row--tracks" style="--ui-cols:{tracks}">"#
        )
        .unwrap();
    } else {
        markup.push_str("  <div class=\"ui-row\">\n");
    }
    for (i, block) in array(&row["blocks"])?.iter().enumerate() {
        let name = slug(&block["id"])?;
        let icon = block_icon(block)?;
        slot_ids.push(name);
        writeln!(markup,r#"    <div class="ui-block" data-slot="{name}" style="--desk:{};--tablet:{};--phone:{}">{icon}<slot name="{name}"></slot></div>"#,desktop[i],tablet[i],phone[i]).unwrap();
    }
    markup.push_str("  </div>\n");
    Ok(())
}
fn block_icon(block: &Value) -> Result<String, String> {
    let icon = if let Some(icon) = block.get("icon") {
        let name = text(icon)?;
        let (pack, id) = name.split_once(':').ok_or("Invalid block icon")?;
        slug(&json!(pack))?;
        slug(&json!(id))?;
        if id.len() > 96 {
            return Err("Invalid block icon".into());
        }
        format!(
            r#"<svg aria-hidden="true" focusable="false" width="1em" height="1em" data-ui-icon="{name}"><use href="./icons-sprite.svg#{name}"></use></svg>"#
        )
    } else {
        String::new()
    };
    Ok(icon)
}
fn shell_markup(shell: &Value, pages: &[Value]) -> Result<String, String> {
    let id = slug(&shell["blueprint"])?;
    let mut markup = format!(
        "<div class=\"ui-shell\" data-shell=\"{id}\">\n  <nav aria-label=\"Navigation\">\n"
    );
    markup.push_str(&layout::navigation(array(&shell["navigation"])?, pages)?);
    markup.push_str("  </nav>\n");
    let mut seen = BTreeSet::from(["default"]);
    for slot in array(&shell["persistentSlots"])? {
        let name = slug(slot)?;
        if !seen.insert(name) {
            return Err("duplicate persistent slot".into());
        }
        writeln!(markup, "  <slot name=\"{name}\"></slot>").unwrap();
    }
    markup.push_str("  <main><slot></slot></main>\n</div>");
    Ok(markup)
}

const PREVIEW: &str = r#"body{margin:0 auto;max-width:78rem;padding:clamp(1rem,4vw,4rem);background:var(--ui-bg-canvas);color:var(--ui-text-primary);font:var(--ui-body)/var(--ui-leading) var(--ui-font)}
h1{font-size:var(--ui-heading);text-wrap:balance}
[slot]{padding:1rem;display:block;overflow-wrap:anywhere;border-radius:.75rem;background:var(--ui-bg-surface);border:1px solid var(--ui-border-subtle)}
.preview-nav{display:flex;flex-wrap:wrap;gap:var(--ui-gap);margin-block:1rem 2rem}
.preview-nav a{color:var(--ui-brand)}
.preview-nav a[aria-current]{font-weight:600;text-decoration-thickness:.15em}
:focus-visible{outline:2px solid var(--ui-border-strong)}
"#;

pub fn compile(project: &Value, assets: &[Value]) -> Result<BTreeMap<String, String>, String> {
    compile_with(project, assets, &BTreeMap::new())
}
pub(crate) fn compile_with(
    project: &Value,
    assets: &[Value],
    custom: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, String> {
    if project["target"] != "html" || project["schemaVersion"] != 1 {
        return Err("expected HTML project v1".into());
    }
    crate::rules::shared_paths(project)?;
    let pages = array(&project["pages"])?;
    validate_pages(pages, &project["routeTransitions"])?;
    let mut files = BTreeMap::new();
    let workbench = pages.iter().any(|p| p["layoutMode"] == "workbench");
    let index = index_html(project, pages, &mut files, workbench)?;
    files.insert("index.html".into(), index);
    let shell = shell_markup(&project["appShell"], pages)?;
    let nav = array(&project["appShell"]["navigation"])?;
    files.insert("layout.css".into(), layout::preview_css(workbench));
    files.insert(
        "app-shell.layout.js".into(),
        component("app-shell", &shell, &layout::shell_css(workbench, nav)),
    );
    files.insert("tokens.css".into(), tokens::css(project, assets)?);
    files.insert(
        "icons-sprite.svg".into(),
        sprite_with(project, assets, custom)?,
    );
    Ok(files)
}

fn index_html(
    project: &Value,
    pages: &[Value],
    files: &mut BTreeMap<String, String>,
    workbench: bool,
) -> Result<String, String> {
    let mut scripts = String::new();
    let mut nav = String::new();
    let mut views = String::new();
    for page in pages {
        let id = slug(&page["id"])?;
        let (markup, slots) = page_markup(page)?;
        let title = esc(page["title"].as_str().unwrap_or(id));
        let mode = layout::mode(page);
        let css = if mode.is_empty() {
            ""
        } else {
            layout::WORKBENCH
        };
        files.insert(format!("{id}.layout.js"), component(id, &markup, css));
        writeln!(scripts, "<script defer src=\"./{id}.layout.js\"></script>").unwrap();
        writeln!(nav, "<a href=\"#{id}\">{title}</a>").unwrap();
        writeln!(
            views,
            "<section data-preview=\"{id}\"{mode} hidden><h1>{title}</h1><ui-{id}-layout>"
        )
        .unwrap();
        for slot in slots {
            writeln!(views, "<div slot=\"{slot}\">{slot}</div>").unwrap();
        }
        writeln!(views, "</ui-{id}-layout></section>").unwrap();
    }
    Ok(document(project, &scripts, &nav, &views, workbench))
}
fn document(project: &Value, scripts: &str, nav: &str, views: &str, workbench: bool) -> String {
    let lang = match project["lang"].as_str() {
        Some("zh") => "zh-CN",
        _ => "en",
    };
    let switch = if workbench { layout::SWITCH } else { "" };
    let title = esc(project["projectName"].as_str().unwrap_or("UI-Manager"));
    format!(
        r#"<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<link rel="stylesheet" href="./tokens.css">
<link rel="stylesheet" href="./layout.css">
<script defer src="./app-shell.layout.js"></script>
{scripts}</head>
<body>
<ui-app-shell-layout>
<nav class="preview-nav" aria-label="Pages">{nav}</nav>
{views}</ui-app-shell-layout>
<script>
function showPage() {{
  const pages = Array.from(document.querySelectorAll('[data-preview]'));
  const active = pages.find(p => p.dataset.preview === location.hash.slice(1)) || pages[0];
  for (const page of pages) page.hidden = page !== active;{switch}
  for (const link of document.querySelectorAll('.preview-nav a')) {{
    if (link.hash.slice(1) === active.dataset.preview) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }}
}}
addEventListener('hashchange', showPage);
showPage();
</script>
</body>
</html>
"#
    )
}
#[cfg(test)]
mod tests;
