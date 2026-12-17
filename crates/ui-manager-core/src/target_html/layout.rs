use super::*;

pub(super) const WORKBENCH: &str = r#"
.ui-page[data-layout-mode="workbench"] { box-sizing:border-box; inline-size:100%; max-inline-size:none; }
@media (min-width:1024px) {
  :host { block-size:100vh; block-size:100dvh; min-block-size:0; }
  .ui-page[data-layout-mode="workbench"] { block-size:100%; min-block-size:0; overflow:hidden; }
  .ui-page,.ui-region { grid-auto-rows:minmax(0,1fr); }
  .ui-region,.ui-row,.ui-row--tracks { align-items:stretch; min-block-size:0; }
  .ui-block { min-block-size:0; overflow-y:auto; overscroll-behavior:contain; }
  [data-overlay] { display:contents; }
}"#;

const SHELL: &str = r#"
@media (min-width:1024px) {
  :host([data-shell-mode="workbench"]) .ui-shell { display:flex; flex-direction:column; block-size:100vh; block-size:100dvh; min-block-size:0; overflow:hidden; }
  :host([data-shell-mode="workbench"]) main { display:flex; flex-direction:column; flex:1; min-block-size:0; }
  :host([data-shell-mode="workbench"]) nav { max-block-size:40%; overflow-y:auto; }
}"#;

const PREVIEW_WORKBENCH: &str = r#"body:has(ui-app-shell-layout[data-shell-mode="workbench"]) { max-width:none; padding:0; }
@media (min-width:1024px) {
  [data-preview][data-layout-mode="workbench"]:not([hidden]) { display:flex; flex-direction:column; flex:1; min-block-size:0; }
  [data-preview][data-layout-mode="workbench"] > :last-child { flex:1; min-block-size:0; }
}
"#;

const GROUP: &str = r#"
.ui-nav-group { display:grid; gap:var(--ui-gap); min-inline-size:0; overflow-wrap:anywhere; }
.ui-nav-group-label { font-weight:600; }"#;

pub(super) fn mode(page: &Value) -> &'static str {
    if page["layoutMode"] == "workbench" {
        r#" data-layout-mode="workbench""#
    } else {
        ""
    }
}

pub(super) fn preview_css(workbench: bool) -> String {
    if workbench {
        format!("{PREVIEW}{PREVIEW_WORKBENCH}")
    } else {
        PREVIEW.into()
    }
}

pub(super) fn shell_css(workbench: bool, nav: &[Value]) -> String {
    let mut css = String::new();
    if workbench {
        css.push_str(SHELL);
    }
    if nav.iter().any(|item| item.get("group").is_some()) {
        css.push_str(GROUP);
    }
    css
}

pub(super) const SWITCH: &str = r#"
  active.parentElement.dataset.shellMode = active.dataset.layoutMode || 'document';"#;

pub(super) fn navigation(items: &[Value], pages: &[Value]) -> Result<String, String> {
    let mut groups = BTreeMap::new();
    let mut sections: Vec<(Option<&str>, String)> = Vec::new();
    for nav in items {
        let page = pages
            .iter()
            .find(|p| p["route"] == nav["route"])
            .ok_or("orphan navigation")?;
        let id = slug(&page["id"])?;
        let label = esc(text(&nav["label"])?);
        let group = crate::rules::navigation_group(nav)?;
        let index = group.map_or(sections.len(), |key| {
            *groups.entry(key).or_insert(sections.len())
        });
        if index == sections.len() {
            sections.push((group, String::new()));
        }
        writeln!(sections[index].1, "    <a href=\"#{id}\">{label}</a>").unwrap();
    }
    let mut markup = String::new();
    for (group, links) in sections {
        if let Some(name) = group {
            let name = esc(name).replace('"', "&quot;").replace('\'', "&#39;");
            writeln!(
                markup,
                r#"    <div class="ui-nav-group" data-nav-group="{name}">"#
            )
            .unwrap();
            writeln!(
                markup,
                r#"      <span class="ui-nav-group-label">{name}</span>"#
            )
            .unwrap();
            writeln!(markup, "{links}    </div>").unwrap();
        } else {
            markup.push_str(&links);
        }
    }
    Ok(markup)
}
