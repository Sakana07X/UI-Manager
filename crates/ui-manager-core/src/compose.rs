//! All entry points return a preview. Persisting a choice is a separate operation.
use crate::{
    registry::{array, slug, text},
    search::SearchIndex,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;

pub const GRAMMAR: &str = "PageLayoutTree = {id,route,view,title,regions:{main:[{grid,blocks:[{id,span}]}]},overlays:[]}. Use unique kebab-case ids; grid 12|6+6|8+4|4+4+4, one block per span in order. Return JSON only.";

pub(crate) fn spans(row: &Value, width: u32) -> Result<Vec<u8>, String> {
    let blocks = array(&row["blocks"])?;
    let spans = blocks
        .iter()
        .map(|b| {
            b["span"]
                .as_u64()
                .and_then(|v| u8::try_from(v).ok())
                .ok_or("invalid block span")
        })
        .collect::<Result<Vec<_>, _>>()?;
    let grid = |key: &str| -> Result<Option<&str>, String> {
        let Some(value) = row.get(key) else {
            return Ok(None);
        };
        let grid = text(value)?;
        if !matches!(grid, "12" | "6+6" | "8+4" | "4+4+4") {
            return Err(format!("unsupported {key}: {grid}"));
        }
        Ok(Some(grid))
    };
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
    let mut slots = BTreeSet::new();
    for (region, rows) in page["regions"].as_object().ok_or("missing regions")? {
        slug(&json!(region))?;
        let rows = array(rows)?;
        if rows.is_empty() {
            return Err("empty region".into());
        }
        for row in rows {
            spans(row, 1024)?;
            for block in array(&row["blocks"])? {
                if !slots.insert(slug(&block["id"])?) {
                    return Err("duplicate block id".into());
                }
            }
        }
    }
    if slots.is_empty() {
        return Err("empty page".into());
    }
    if let Some(overlays) = page.get("overlays") {
        for overlay in array(overlays)? {
            if !slots.insert(slug(&overlay["id"])?) {
                return Err("duplicate overlay id".into());
            }
        }
    }
    Ok(())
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
        let route = text(&page["route"])?
            .split('/')
            .map(|segment| {
                if segment.starts_with(':') {
                    ":"
                } else {
                    segment
                }
            })
            .collect::<Vec<_>>()
            .join("/")
            .to_ascii_lowercase();
        if by_id.insert(id, page).is_some()
            || !routes.insert(route)
            || !views.insert(text(&page["view"])?.to_ascii_lowercase())
        {
            return Err(format!("duplicate page, route or view: {id}"));
        }
    }
    for (&id, &page) in &by_id {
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
        for row in page["regions"]
            .as_object()
            .unwrap()
            .values()
            .filter_map(Value::as_array)
            .flatten()
        {
            for block in array(&row["blocks"])? {
                let Some(interactions) = block.get("interactions") else {
                    continue;
                };
                for action in array(interactions)? {
                    let (kind, target) = text(&action["target"])?
                        .split_once(':')
                        .ok_or("invalid action")?;
                    match kind {
                        "overlay"
                            if overlays
                                .is_some_and(|items| items.iter().any(|o| o["id"] == target)) => {}
                        "route" => {
                            let dest = by_id.get(target).ok_or("missing action page")?;
                            for arg in text(&dest["route"])?
                                .split('/')
                                .filter_map(|x| x.strip_prefix(':'))
                            {
                                text(&action["params"][arg])
                                    .map_err(|_| format!("missing route param {arg}"))?;
                            }
                        }
                        _ => return Err(format!("unknown action target {kind}:{target}")),
                    }
                }
            }
        }
    }
    if let Some(overrides) = transitions.get("overrides") {
        for pair in array(overrides)? {
            for key in ["from", "to"] {
                if !by_id.contains_key(slug(&pair[key])?) {
                    return Err("orphan transition".into());
                }
            }
        }
    }
    Ok(())
}

fn rename_page(pages: &mut [Value], old: &str, new: &str) {
    for page in pages {
        if page["id"] == old {
            page["id"] = json!(new);
        }
        if page["parentPageId"] == old {
            page["parentPageId"] = json!(new);
        }
        if let Some(regions) = page["regions"].as_object_mut() {
            for row in regions
                .values_mut()
                .filter_map(Value::as_array_mut)
                .flatten()
            {
                for block in row["blocks"].as_array_mut().into_iter().flatten() {
                    for action in block
                        .get_mut("interactions")
                        .and_then(Value::as_array_mut)
                        .into_iter()
                        .flatten()
                    {
                        if action["target"] == format!("route:{old}") {
                            action["target"] = json!(format!("route:{new}"));
                        }
                    }
                }
            }
        }
    }
}

/// Build only editable structure, and only from an explicitly reviewed catalog pattern.
/// Paths are derived for validation, never returned to the editor or written here.
pub fn propose(
    brief: &Value,
    page_id: &str,
    title: &str,
    design: &Value,
    lang: &str,
) -> Result<Value, String> {
    slug(&json!(page_id))?;
    if page_id.ends_with('-')
        || page_id.len() > 64
        || page_id == "app-shell"
        || title.trim().is_empty()
        || title.trim() != title
        || title.len() > 200
        || title.chars().any(|c| c.is_control() || "<>{}".contains(c))
        || !matches!(lang, "zh" | "en")
        || design["status"] != "ready"
    {
        return Err("Invalid page or missing design evidence".into());
    }
    let mut pages = array(&brief["pages"])?.to_vec();
    if pages.iter().any(|p| p["id"] == page_id) {
        return Err("Use the existing page tree".into());
    }
    let catalog: Value = serde_json::from_str(include_str!(
        "../../../packages/design-knowledge/extended.json"
    ))
    .map_err(|_| "Invalid design catalog")?;
    let card = array(&catalog["entries"])?
        .iter()
        .find(|c| {
            c["id"] == design["scenarioId"]
                && c["kind"] == "scenario"
                && c["sourceId"] == "ui-ux-pro-max"
        })
        .ok_or("Select a reviewed scenario")?;
    let pattern = &card["design"]["pattern"];
    if text(&design["layout"])? != text(&pattern[lang])?
        || !array(&design["upstreamEvidence"])?.iter().any(|e| {
            e["id"] == card["id"]
                && e["source"] == card["sourceId"]
                && e["sourceKey"] == card["sourceKey"]
                && e["url"] == card["url"]
        })
    {
        return Err("Scenario and source do not match".into());
    }
    // Keep section IDs independent of display language. Each source phrase
    // supplies a single editable full-width region, not a business component.
    let mut rows = Vec::new();
    for part in text(&pattern["en"])?.split(['+', '/', '&']) {
        let id = part
            .split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("-")
            .to_ascii_lowercase();
        rows.push(json!({"grid":"12","blocks":[{"id":id,"span":12}]}));
    }
    let page = json!({"id":page_id,"title":title,"regions":{"main":rows},"overlays":[]});
    let mut check = page.clone();
    check["route"] = format!("/{page_id}").into();
    check["view"] = format!("src/views/{page_id}.vue").into();
    pages.push(check);
    validate_pages(&pages, &brief["routeTransitions"])?;
    Ok(page)
}

pub fn resolve(
    project: &Value,
    page_id: &str,
    recipe: Option<&str>,
    query: &str,
    index: &SearchIndex,
    assets: &[Value],
) -> Result<Value, String> {
    slug(&json!(page_id))?;
    if let Some(page) = project["pages"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|p| p["id"] == page_id)
    {
        validate_pages(array(&project["pages"])?, &project["routeTransitions"])?;
        return Ok(
            json!({"source":"existing","routeTransitions":project["routeTransitions"],"appShell":project["appShell"],"page":page,"pages":project["pages"]}),
        );
    }
    let target = project["target"].as_str().unwrap_or("vue3");
    if !matches!(target, "vue3" | "html") {
        return Err("unsupported target".into());
    }
    let visible = |id: &str| {
        assets.iter().find(|a| {
            a["kind"] == "recipe"
                && a["id"] == id
                && a["targets"]
                    .as_array()
                    .is_some_and(|ts| ts.iter().any(|t| t == target))
                && project["enabledPacks"]
                    .as_array()
                    .is_none_or(|packs| packs.contains(&a["pack"]))
        })
    };
    let selected = recipe.or_else(|| project["recipe"].as_str());
    let hit = if let Some(id) = selected {
        Some(visible(id).ok_or_else(|| format!("missing or disabled recipe: {id}"))?)
    } else {
        index
            .query(query, Some("recipe"), 256)?
            .iter()
            .find_map(|doc| visible(doc["id"].as_str()?))
    };
    if let Some(asset) = hit {
        let mut pages = array(&asset["pages"])?.to_vec();
        let old = if pages.iter().any(|p| p["id"] == page_id) {
            page_id.to_owned()
        } else {
            slug(&pages.first().ok_or("empty recipe")?["id"])?.to_owned()
        };
        for page in &mut pages {
            if target == "html" {
                let id = slug(&page["id"])?;
                page["view"] = json!(text(&asset["views"]["html"][id])?);
            }
            validate_page(page)?;
        }
        rename_page(&mut pages, &old, page_id);
        let mut transitions = asset.get("routeTransitions").cloned().unwrap_or_else(|| {
            json!({
                "defaults":{"sibling":"none","drillDown":"none","shellSwitch":"none"},
                "overrides":[],"loadingBarDelayMs":150,"scrollRestore":true
            })
        });
        for pair in transitions
            .get_mut("overrides")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            for key in ["from", "to"] {
                if pair[key] == old {
                    pair[key] = json!(page_id);
                }
            }
        }
        validate_pages(&pages, &transitions)?;
        let page = pages
            .iter()
            .find(|p| p["id"] == page_id)
            .ok_or("missing recipe page")?;
        return Ok(
            json!({"source":if selected.is_some(){"recipe"}else{"search"},"recipe":asset["id"],"routeTransitions":transitions,"appShell":asset["appShell"],"page":page,"pages":pages}),
        );
    }
    let ext = if target == "html" { "html" } else { "vue" };
    let page = json!({"id":page_id,"title":if query.is_empty(){page_id}else{query},"shellMode":"default",
        "view":format!("src/views/{page_id}.{ext}"),"route":format!("/{page_id}"),
        "regions":{"main":[{"grid":"12","blocks":[{"id":"content","span":12}]}]},"overlays":[]});
    validate_page(&page)?;
    let shell = project.get("appShell").cloned().unwrap_or_else(
        || json!({"blueprint":"app-workspace","navigation":[],"persistentSlots":[]}),
    );
    Ok(
        json!({"source":"fallback","applicable":false,"grammar":GRAMMAR,"page":page,"pages":[page],"appShell":shell}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_dangling_references_and_cycles() {
        let p = crate::registry::orders();
        let mut pages = array(&p["pages"]).unwrap().to_vec();
        let check = |nodes: &[Value]| validate_pages(nodes, &p["routeTransitions"]);
        assert!(check(&pages).is_ok());
        assert!(check(&pages[0..1]).is_err());
        pages[0]["parentPageId"] = json!("order-detail");
        assert!(check(&pages).is_err());
        pages[0] = p["pages"][0].clone();
        pages[0]["overlays"] = json!([]);
        assert!(check(&pages).is_err());
        pages[0] = p["pages"][0].clone();
        pages[0]["regions"]["main"][2]["blocks"][0]["interactions"][0]["params"] = json!({});
        assert!(check(&pages).is_err());
    }

    #[test]
    fn draft_requires_correlated_evidence_and_unoccupied_id() {
        let b = crate::registry::orders();
        let original = b.clone();
        let catalog: Value = serde_json::from_str(include_str!(
            "../../../packages/design-knowledge/extended.json"
        ))
        .unwrap();
        let mut count = 0;
        for c in array(&catalog["entries"])
            .unwrap()
            .iter()
            .filter(|c| c["kind"] == "scenario" && c["sourceId"] == "ui-ux-pro-max")
        {
            let mut d = json!({"scenarioId":c["id"],"layout":c["design"]["pattern"]["zh"],"status":"ready",
                "upstreamEvidence":[{"id":c["id"],"source":c["sourceId"],"sourceKey":c["sourceKey"],"url":c["url"]}]});
            let page = propose(&b, "fresh", "Test", &d, "zh").unwrap();
            assert!(page.get("view").is_none() && page.get("route").is_none());
            assert!(propose(&b, "orders-list", "Test", &d, "zh").is_err());
            assert!(propose(&b, "../fresh", "Test", &d, "zh").is_err());
            if c["id"] == "uupm-scenario-1" {
                assert_eq!(page["regions"]["main"][0]["blocks"][0]["id"], "hero");
                assert_eq!(page["regions"]["main"][2]["blocks"][0]["id"], "cta");
            }
            d["upstreamEvidence"] = json!([]);
            assert!(propose(&b, "fresh", "Test", &d, "zh").is_err());
            count += 1;
        }
        assert!(count > 0);
        assert_eq!(b, original);
    }

    #[test]
    fn precedence_and_constrained_fallback() {
        let mut assets = crate::registry::fixture();
        let fixture = crate::registry::orders();
        let mut transitions = fixture["routeTransitions"].clone();
        transitions["overrides"] =
            json!([{"from":"orders-list","to":"order-detail","preset":"none"}]);
        assets.push(json!({"id":"fixture-orders","pack":"core","kind":"recipe",
            "targets":["vue3","html"],"pages":fixture["pages"],"appShell":fixture["appShell"],
            "routeTransitions":transitions,"title":{"zh":"订单筛选","en":"Orders"},
            "views":{"html":{"orders-list":"src/views/Orders.html","order-detail":"src/views/Order.html"}}}));
        let idx = SearchIndex::memory(&assets).unwrap();
        let mut p = crate::registry::orders();
        let original = p.clone();
        let preview = |p: &Value, id: &str, recipe: Option<&str>, q: &str| {
            resolve(p, id, recipe, q, &idx, &assets).unwrap()
        };
        assert_eq!(
            preview(&p, "orders-list", Some("auth"), "")["page"],
            p["pages"][0]
        );
        assert_eq!(p, original);
        p["target"] = json!("html");
        for recipe in assets.iter().filter(|a| a["kind"] == "recipe") {
            let result = preview(&p, "new-page", recipe["id"].as_str(), "orders");
            assert_eq!(result["source"], "recipe");
            assert!(result["page"]["view"].as_str().unwrap().ends_with(".html"));
        }
        let result = preview(&p, "new-page", None, "订单筛选");
        assert_eq!(result["source"], "search");
        assert_eq!(result["pages"][1]["parentPageId"], "new-page");
        assert_eq!(
            result["routeTransitions"]["overrides"][0]["from"],
            "new-page"
        );
        p["enabledPacks"] = json!([]);
        assert!(resolve(&p, "new-page", Some("auth"), "", &idx, &assets).is_err());
        let mut result = preview(&p, "new-page", None, "galactic");
        assert_eq!(result["source"], "fallback");
        validate_page(&result["page"]).unwrap();
        result["page"]["regions"]["main"][0]["blocks"][0]["span"] = json!(4);
        assert!(validate_page(&result["page"]).is_err());
    }
}
