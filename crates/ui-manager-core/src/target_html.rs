//! Dependency-free Web Components. Filesystem writes belong to the build transaction.
use crate::{
    compose::{spans, validate_pages},
    registry::{array, find, slug, text},
    tokens,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt::Write,
};

#[path = "html_icon.rs"]
mod html_icon;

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

fn component(id: &str, markup: &str) -> String {
    let markup = markup
        .replace('\\', "\\\\")
        .replace('\u{60}', "\\u0060")
        .replace('$', "\\u0024");
    format!(
        "customElements.define('ui-{id}-layout', class extends HTMLElement {{\n  constructor() {{\n    super();\n    this.attachShadow({{mode:'open'}}).innerHTML = \u{60}<style>{LAYOUT}</style>\n{markup}\u{60};\n  }}\n}});\n"
    )
}

fn page_markup(page: &Value) -> Result<(String, Vec<&str>), String> {
    let mut slot_ids = Vec::new();

    let id = slug(&page["id"])?;
    let mut markup = format!("<div class=\"ui-page\" data-page=\"{id}\">\n");
    for rows in page["regions"].as_object().unwrap().values() {
        for row in array(rows)? {
            let desktop = spans(row, 1280)?;
            let tablet = spans(row, 768)?;
            let phone = spans(row, 375)?;
            markup.push_str("  <div class=\"ui-row\">\n");
            for (i, block) in array(&row["blocks"])?.iter().enumerate() {
                let name = slug(&block["id"])?;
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
                slot_ids.push(name);
                writeln!(markup,r#"    <div class="ui-block" data-slot="{name}" style="--desk:{};--tablet:{};--phone:{}">{icon}<slot name="{name}"></slot></div>"#,desktop[i],tablet[i],phone[i]).unwrap();
            }
            markup.push_str("  </div>\n");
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

fn shell_markup(shell: &Value, pages: &[Value]) -> Result<String, String> {
    let id = slug(&shell["blueprint"])?;
    let mut markup = format!(
        "<div class=\"ui-shell\" data-shell=\"{id}\">\n  <nav aria-label=\"Navigation\">\n"
    );
    for nav in array(&shell["navigation"])? {
        let page = pages
            .iter()
            .find(|p| p["route"] == nav["route"])
            .ok_or("orphan navigation")?;
        writeln!(
            markup,
            "    <a href=\"#{}\">{}</a>",
            slug(&page["id"])?,
            esc(text(&nav["label"])?)
        )
        .unwrap();
    }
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

fn icon_refs(v: &Value, names: &mut BTreeSet<String>) -> Result<(), String> {
    match v {
        Value::Object(o) => {
            for (k, v) in o {
                if k == "icon" {
                    names.insert(text(v)?.to_owned());
                } else {
                    icon_refs(v, names)?;
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                icon_refs(item, names)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn notice(index: &Value) -> Result<String, String> {
    // Overrides cannot borrow an official package's provenance for unrelated paths.
    macro_rules! snapshot {
        ($id:literal) => {
            (
                include_bytes!(concat!(
                    "../../../registry/core/shared/icons/",
                    $id,
                    ".index.json"
                ))
                .as_slice(),
                include_str!(concat!(
                    "../../../registry/core/shared/icons/licenses/",
                    $id,
                    ".txt"
                )),
            )
        };
    }
    let (bytes, license) = match text(&index["prefix"])? {
        "lucide" => snapshot!("lucide"),
        "ph" => snapshot!("ph"),
        "tabler" => snapshot!("tabler"),
        "heroicons" => snapshot!("heroicons"),
        _ => return Err("unlocked icon set".into()),
    };
    // Embed only reviewed public icon proofs, never the maintainer synchronization ledger.
    let lock: Value =
        serde_json::from_str(include_str!("../../../registry/public-icons.lock.json"))
            .map_err(|e| e.to_string())?;
    let src = &index["source"];
    let row = array(&lock["entries"])?
        .iter()
        .find(|e| e["sourceId"] == src["sourceId"])
        .ok_or("missing icon lock")?;
    let canonical: Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    if &canonical != index
        || row["status"] != "verified"
        || src["verification"] != "verified"
        || row["indexSha256"] != format!("{:x}", Sha256::digest(bytes))
        || row["licenseSha256"] != format!("{:x}", Sha256::digest(license.as_bytes()))
        || [
            "upstreamRef",
            "licenseSha256",
            "version",
            "integrity",
            "licensePath",
        ]
        .iter()
        .any(|k| row[*k] != src[*k])
    {
        return Err("unverified icon index or license".into());
    }
    Ok(format!(
        "<metadata>{}\n{}</metadata>\n",
        esc(text(&src["upstreamRef"])?),
        esc(license)
    ))
}

pub(crate) fn icon_names(project: &Value) -> Result<BTreeSet<String>, String> {
    let config = &project["icons"];
    let mut names = BTreeSet::new();
    for item in config["candidates"].as_array().into_iter().flatten() {
        names.insert(text(item)?.to_owned());
    }
    icon_refs(&project["appShell"], &mut names)?;
    icon_refs(&project["pages"], &mut names)?;
    Ok(names)
}

#[cfg(test)]
fn sprite(project: &Value, assets: &[Value]) -> Result<String, String> {
    sprite_with(project, assets, &BTreeMap::new())
}
fn sprite_with(
    project: &Value,
    assets: &[Value],
    custom: &BTreeMap<String, String>,
) -> Result<String, String> {
    let names = icon_names(project)?;
    let config = &project["icons"];
    let mut svg = String::from("<svg xmlns=\"http://www.w3.org/2000/svg\">\n");
    if !names.is_empty() {
        let pack = slug(&config["pack"])?;
        let index = find(assets, "icon", pack)?;
        if config["demo"] == true {
            return Err("Unavailable project asset: icons/demo.json".into());
        }
        svg.push_str(&notice(index)?);
        let box_size = text(&index["viewBox"])?;
        let width = if index["strokeWidth"] == 0 {
            0.
        } else {
            config
                .get("strokeWidth")
                .unwrap_or(&index["strokeWidth"])
                .as_f64()
                .ok_or("invalid stroke")?
        };
        if !(0.0..=6.0).contains(&width) {
            return Err("invalid stroke".into());
        }
        let style = if width == 0. {
            "fill=\"currentColor\" stroke=\"none\"".to_owned()
        } else {
            format!(
                r#"fill="none" stroke="currentColor" stroke-width="{width}" stroke-linejoin="round" stroke-linecap="round""#
            )
        };
        for name in names {
            let (prefix, key) = name.split_once(':').ok_or("icon requires pack:name")?;
            if prefix == "custom" {
                let raw = custom
                    .get(&name)
                    .ok_or("Private SVG not present in project")?;
                writeln!(svg, "{}", html_icon::symbol(&name, raw)?).unwrap();
                continue;
            }
            if prefix != pack {
                return Err(format!("icon outside selected pack: {name}"));
            }
            slug(&json!(key))?;
            let icon = &index["icons"][key];
            let glyph = icon;
            let d = text(&glyph["d"]).map_err(|_| {
                format!(
                    "missing offline icon {name} at {}; import locked icons.json",
                    index["source"]["upstreamRef"]
                )
            })?;
            if !d
                .bytes()
                .all(|b| b"ACHLMQSTVZachlmqstvz0123456789 -+.,".contains(&b))
            {
                return Err("invalid glyph data".into());
            }
            writeln!(
                svg,
                r#"<symbol id="{name}" viewBox="{box_size}" {style}><path d="{d}"/></symbol>"#
            )
            .unwrap();
        }
    }
    svg.push_str("</svg>\n");
    Ok(svg)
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
    let pages = array(&project["pages"])?;
    validate_pages(pages, &project["routeTransitions"])?;
    let mut files = BTreeMap::new();
    let mut scripts = String::new();
    let mut nav = String::new();
    let mut views = String::new();
    for page in pages {
        let id = slug(&page["id"])?;
        let (markup, slots) = page_markup(page)?;
        let title = esc(page["title"].as_str().unwrap_or(id));
        files.insert(format!("{id}.layout.js"), component(id, &markup));
        writeln!(scripts, "<script defer src=\"./{id}.layout.js\"></script>").unwrap();
        writeln!(nav, "<a href=\"#{id}\">{title}</a>").unwrap();
        writeln!(
            views,
            "<section data-preview=\"{id}\" hidden><h1>{title}</h1><ui-{id}-layout>"
        )
        .unwrap();
        for slot in slots {
            writeln!(views, "<div slot=\"{slot}\">{slot}</div>").unwrap();
        }
        writeln!(views, "</ui-{id}-layout></section>").unwrap();
    }
    let lang = if project["lang"] == "zh" {
        "zh-CN"
    } else {
        "en"
    };
    let title = esc(project["projectName"].as_str().unwrap_or("UI-Manager"));
    let index = format!(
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
  for (const page of pages) page.hidden = page !== active;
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
    );
    files.insert("index.html".into(), index);
    files.insert("layout.css".into(), PREVIEW.into());
    files.insert(
        "app-shell.layout.js".into(),
        component("app-shell", &shell_markup(&project["appShell"], pages)?),
    );
    files.insert("tokens.css".into(), tokens::css(project, assets)?);
    files.insert(
        "icons-sprite.svg".into(),
        sprite_with(project, assets, custom)?,
    );
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn project() -> Value {
        let mut p = crate::registry::orders();
        p["target"] = json!("html");
        for page in p["pages"].as_array_mut().unwrap() {
            page["view"] = json!(page["view"].as_str().unwrap().replace(".vue", ".html"));
        }
        p["icons"]["candidates"] = json!([
            "lucide:plus",
            "lucide:search",
            "lucide:arrow-left",
            "lucide:search"
        ]);
        p
    }
    fn attributes<'a>(markup: &'a str, attr: &str) -> Vec<&'a str> {
        markup
            .split(attr)
            .skip(1)
            .map(|s| s.split('"').next().unwrap())
            .collect()
    }
    #[test]
    fn vue_fixture_slots_widths_and_sprite() {
        let p = project();
        let assets = crate::registry::fixture();
        let files = compile(&p, &assets).unwrap();
        assert_eq!(compile(&p, &assets).unwrap(), files);
        for (id, vue) in [
            (
                "orders-list",
                include_str!(
                    "../../../packages/target-vue3/example/src/ui-gen/orders-list.layout.vue"
                ),
            ),
            (
                "order-detail",
                include_str!(
                    "../../../packages/target-vue3/example/src/ui-gen/order-detail.layout.vue"
                ),
            ),
            (
                "app-shell",
                include_str!(
                    "../../../packages/target-vue3/example/src/ui-gen/app-shell.layout.vue"
                ),
            ),
        ] {
            let script = &files[&format!("{id}.layout.js")];
            assert!(script.contains("attachShadow"));
            for attr in [
                "<slot name=\"",
                "data-overlay=\"",
                "data-slot=\"",
                "style=\"--desk:",
                "data-page=\"",
            ] {
                assert_eq!(
                    attributes(script, attr),
                    attributes(vue, attr),
                    "{id}: {attr}"
                );
            }
        }
        let vue = include_str!("../../../packages/target-vue3/example/src/ui-gen/icons-sprite.svg");
        assert_eq!(
            files["icons-sprite.svg"].trim(),
            vue.split_once('\n').unwrap().1.trim()
        );
    }
    #[test]
    fn all_offline_glyphs_and_notice_integrity() {
        let mut assets = crate::registry::fixture();
        let mut p = project();
        for prefix in ["lucide", "heroicons", "tabler", "ph"] {
            let index = find(&assets, "icon", prefix).unwrap();
            let names = index["icons"]
                .as_object()
                .unwrap()
                .keys()
                .map(|name| format!("{prefix}:{name}"))
                .collect::<Vec<_>>();
            p["icons"]["pack"] = json!(prefix);
            p["icons"]["candidates"] = json!(names);
            let svg = sprite(&p, &assets).unwrap();
            assert_eq!(svg.matches("<symbol ").count(), 9);
            assert!(svg.contains("Copyright"));
            assert_eq!(
                svg.contains("fill=\"currentColor\" stroke=\"none\""),
                prefix == "ph"
            );
        }
        let index = assets.iter_mut().find(|a| a["id"] == "ph").unwrap();
        index["icons"]["plus"]["d"] = json!("M1 1");
        assert!(sprite(&p, &assets).is_err());
    }
    #[test]
    fn all_recipes_render_without_external_runtime() {
        let assets = crate::registry::fixture();
        let index = crate::search::SearchIndex::memory(&assets).unwrap();
        let mut project = project();
        for asset in assets.iter().filter(|a| a["kind"] == "recipe") {
            project["pages"] = json!([]);
            let preview = crate::compose::resolve(
                &project,
                "preview",
                asset["id"].as_str(),
                "",
                &index,
                &assets,
            )
            .unwrap();
            for key in ["pages", "appShell", "routeTransitions"] {
                project[key] = preview[key].clone();
            }
            let files = compile(&project, &assets).unwrap();
            assert!(files["index.html"].contains("<ui-preview-layout>"));
            assert!(!files["index.html"].contains("https://"));
        }
    }
    #[test]
    fn invalid_layout_and_missing_glyph_do_not_emit_partial_files() {
        let mut p = project();
        let assets = crate::registry::fixture();
        p["icons"]["candidates"] = json!(["lucide:not-available"]);
        assert!(compile(&p, &assets).unwrap_err().contains("not-available"));
        p["icons"]["candidates"] = json!([]);
        p["pages"][0]["overlays"][0]["id"] = json!("toolbar");
        assert!(compile(&p, &assets).is_err());
    }
}
