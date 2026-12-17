//! All entry points return a preview. Persisting a choice is a separate operation.
use crate::{
    registry::{array, slug, text},
    search::SearchIndex,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;

pub const GRAMMAR: &str = "PageLayoutTree = {id,route,view,title,regions:{main:[{grid,blocks:[{id,span}]}]},overlays:[]}. Use unique kebab-case ids; grid 12|6+6|8+4|4+8|3+9|9+3|4+4+4|3+6+3, one block per span in order. Return JSON only.";

mod recipes;
pub use recipes::{propose, resolve};

fn check_columns(values: &Value, count: usize) -> Result<(), String> {
    static TRACK: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(
 r"(?-u)^(?:\d+(?:\.\d+)?(?:px|rem)|[1-9]\d*fr|minmax\((?:0|\d+(?:\.\d+)?(?:px|rem)),(?:1fr|\d+(?:\.\d+)?(?:px|rem))\))$").unwrap()
    });
    let columns = array(values)?;
    if !(1..=4).contains(&count)
        || columns.len() != count
        || columns
            .iter()
            .any(|v| !v.as_str().is_some_and(|s| TRACK.is_match(s)))
    {
        return Err("invalid row columns".into());
    }
    Ok(())
}
pub(crate) fn spans(row: &Value, width: u32) -> Result<Vec<u8>, String> {
    let blocks = array(&row["blocks"])?;
    if let Some(columns) = row.get("columns") {
        check_columns(columns, blocks.len())?;
    }
    let spans = blocks
        .iter()
        .map(|b| {
            b["span"]
                .as_u64()
                .and_then(|v| u8::try_from(v).ok())
                .ok_or("invalid block span")
        })
        .collect::<Result<Vec<_>, _>>()?;
    let grid = |key: &str| row.get(key).map(text).transpose();
    crate::row_spans(
        grid("grid")?.ok_or("missing grid")?,
        &spans,
        grid("tabletGrid")?,
        grid("mobileGrid")?,
        width,
    )
    .map_err(|e| format!("invalid row {e:?}"))
}

/// Validate the same tree for saved pages, recipe pages and proposed free-form layouts.
pub fn validate_page(page: &Value) -> Result<(), String> {
    crate::rules::layout_mode(page)?;
    let id = slug(&page["id"])?;
    if id == "app-shell" {
        return Err("reserved page id".into());
    }
    let route = text(&page["route"])?;
    let view = text(&page["view"])?;
    if !route.starts_with('/')
        || !route
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/:_-".contains(&b))
        || !(view.starts_with("src/") || crate::commands::vue_view(view))
        || view.starts_with("src/ui-gen/")
        || !view
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/._-".contains(&b))
        || view.split('/').any(|p| matches!(p, "" | ".." | "."))
    {
        return Err(format!("invalid route or view: {id}"));
    }
    validate_slots(page)
}
fn validate_slots(page: &Value) -> Result<(), String> {
    let mut slots = BTreeSet::new();
    for (region, rows) in page["regions"].as_object().ok_or("missing regions")? {
        slug(&json!(region))?;
        let rows = array(rows)?;
        if rows.is_empty() {
            return Err("empty region".into());
        }
        for row in rows {
            validate_row(row, &mut slots)?;
        }
    }
    if slots.is_empty() {
        return Err("empty page".into());
    }
    for overlay in page
        .get("overlays")
        .map(array)
        .transpose()?
        .unwrap_or_default()
    {
        if !slots.insert(slug(&overlay["id"])?) {
            return Err("duplicate overlay id".into());
        }
    }
    Ok(())
}

fn validate_row<'a>(row: &'a Value, slots: &mut BTreeSet<&'a str>) -> Result<(), String> {
    spans(row, 1024)?;
    for block in array(&row["blocks"])? {
        crate::rules::block_label(block)?;
        if !slots.insert(slug(&block["id"])?) {
            return Err("duplicate block id".into());
        }
    }
    Ok(())
}

type Pages<'a> = std::collections::BTreeMap<&'a str, &'a Value>;
fn route_key(route: &str) -> String {
    route
        .split('/')
        .map(|s| if s.starts_with(':') { ":" } else { s })
        .collect::<Vec<_>>()
        .join("/")
        .to_ascii_lowercase()
}
/// A layout is not complete until its actions and hierarchy fit the other pages.
pub fn validate_pages(pages: &[Value], transitions: &Value) -> Result<(), String> {
    if pages.is_empty() {
        return Err("empty page list".into());
    }
    let mut by_id = std::collections::BTreeMap::new();
    let mut routes = BTreeSet::new();
    let mut views = BTreeSet::new();
    for page in pages {
        validate_page(page)?;
        let id = slug(&page["id"])?;
        let route = route_key(text(&page["route"])?);
        if by_id.insert(id, page).is_some()
            || !routes.insert(route)
            || !views.insert(text(&page["view"])?.to_ascii_lowercase())
        {
            return Err(format!("duplicate page, route or view: {id}"));
        }
    }
    for (&id, &page) in &by_id {
        validate_links(id, page, &by_id)?;
    }
    for pair in transitions
        .get("overrides")
        .map(array)
        .transpose()?
        .unwrap_or_default()
    {
        if !by_id.contains_key(slug(&pair["from"])?) || !by_id.contains_key(slug(&pair["to"])?) {
            return Err("orphan transition".into());
        }
    }
    Ok(())
}

fn validate_links(id: &str, page: &Value, by_id: &Pages<'_>) -> Result<(), String> {
    let mut path = BTreeSet::from([id]);
    let mut ancestor = page.get("parentPageId");
    while let Some(parent) = ancestor {
        let key = slug(parent)?;
        if !path.insert(key) {
            return Err("cyclic page hierarchy".into());
        }
        ancestor = by_id
            .get(key)
            .ok_or("missing parent page")?
            .get("parentPageId");
    }
    let overlays = page["overlays"].as_array();
    for block in page["regions"]
        .as_object()
        .unwrap()
        .values()
        .filter_map(Value::as_array)
        .flatten()
        .flat_map(|row| row["blocks"].as_array().unwrap())
    {
        for action in block
            .get("interactions")
            .map(array)
            .transpose()?
            .unwrap_or_default()
        {
            validate_action(action, overlays, by_id)?;
        }
    }
    Ok(())
}
fn validate_action(
    action: &Value,
    overlays: Option<&Vec<Value>>,
    by_id: &Pages<'_>,
) -> Result<(), String> {
    let (kind, target) = text(&action["target"])?
        .split_once(':')
        .ok_or("invalid action")?;
    match kind {
        "overlay" if overlays.is_some_and(|items| items.iter().any(|o| o["id"] == target)) => {}
        "route" => {
            let dest = by_id.get(target).ok_or("missing action page")?;
            for arg in text(&dest["route"])?
                .split('/')
                .filter_map(|x| x.strip_prefix(':'))
            {
                text(&action["params"][arg]).map_err(|_| format!("missing route param {arg}"))?;
            }
        }
        _ => return Err(format!("unknown action target {kind}:{target}")),
    }
    Ok(())
}

#[cfg(test)]
mod tests;
