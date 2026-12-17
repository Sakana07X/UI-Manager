use super::*;
fn check_block(
    block: &Value,
    components: &BTreeSet<&str>,
    overlay: bool,
    existing: Option<&Value>,
) -> Result<()> {
    if overlay {
        only(block, &["id", "component"])?
    } else {
        only(block, BLOCK_KEYS)?;
        crate::rules::block_label(block).map_err(invalid)?;
    }
    if let Some(component) = block.get("component")
        && !components.contains(id(component)?)
        && !existing.is_some_and(|old| old.get("component") == Some(component))
    {
        return Err(invalid("Unknown component"));
    }
    if let Some(fallback) = block.get("mobileFallback") {
        id(fallback)?;
    }
    if let Some(actions) = block.get("interactions") {
        let list = array(actions);
        if !(1..=3).contains(&list.len()) {
            return Err(invalid("Expected one to three interactions"));
        }
        list.iter().try_for_each(check_action)?;
    }
    Ok(())
}
fn check_action(action: &Value) -> Result<()> {
    only(action, &["trigger", "target", "params", "feedback"])?;
    id(&action["trigger"])?;
    if let Some(feedback) = action.get("feedback") {
        id(feedback)?;
    }
    if let Some(params) = action.get("params") {
        check_params(params)?;
    }
    Ok(())
}
fn check_params(params: &Value) -> Result<()> {
    for (key, v) in params
        .as_object()
        .ok_or_else(|| invalid("Expected parameters"))?
    {
        if !slug(key)
            || !v.as_str().is_some_and(|v| {
                !v.is_empty()
                    && v.len() <= 96
                    && v.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            })
        {
            return Err(invalid("Invalid route parameter"));
        }
    }
    Ok(())
}

fn check_settings(d: &Value, items: &[Value]) -> Result<()> {
    for (field, kind) in [
        ("palette", "palette"),
        ("iconPack", "icon"),
        ("transition", "transition"),
    ] {
        let value = id(&d[field])?;
        if !matches!(
            (kind, value),
            ("palette", "runtime-neutral") | ("transition", "none")
        ) {
            crate::registry::find(items, kind, value).map_err(invalid)?;
        }
    }
    for (field, allowed) in [
        (
            "typography",
            ["tool-compact", "app-balanced", "editorial-spacious"],
        ),
        ("density", ["compact", "comfortable", "spacious"]),
        ("motion", ["none", "subtle", "expressive"]),
    ] {
        if !allowed.contains(&required(d, field)?) {
            return Err(invalid("Unsupported design setting"));
        }
    }
    if !d["stroke"]
        .as_f64()
        .is_some_and(|n| (0.5..=4.0).contains(&n))
    {
        return Err(invalid("Invalid icon stroke"));
    }
    Ok(())
}
fn page_target(page: &Value, existing: Option<&Value>) -> Result<Value> {
    only(
        page,
        &[
            "id",
            "title",
            "regions",
            "overlays",
            "parentPageId",
            "layoutMode",
        ],
    )?;
    let key = id(&page["id"])?;
    if let Some(old) = existing {
        if old["id"] != key
            || old["title"] != page["title"]
            || old["parentPageId"] != page["parentPageId"]
        {
            return Err(invalid("Existing page identity is immutable"));
        }
        return with_mode(old.clone(), page);
    }
    let title = required(page, "title")?;
    if title.trim().is_empty()
        || title.len() > 200
        || title.contains(['<', '>', '{', '}'])
        || title.chars().any(char::is_control)
    {
        return Err(invalid("Invalid page title"));
    }
    let mut added = json!({"id":key,"title":title,"view":format!("src/views/{key}.vue"),
                "route":format!("/{key}"),"shellMode":"default"});
    if let Some(parent) = page.get("parentPageId") {
        added["parentPageId"] = id(parent)?.into()
    }
    with_mode(added, page)
}
fn with_mode(mut target: Value, page: &Value) -> Result<Value> {
    crate::rules::layout_mode(page).map_err(invalid)?;
    if let Some(mode) = page.get("layoutMode") {
        target["layoutMode"] = mode.clone();
    }
    Ok(target)
}
fn check_row(row: &Value, existing: &Value, components: &BTreeSet<&str>) -> Result<()> {
    only(row, ROW_KEYS)?;
    for block in array(&row["blocks"]) {
        let old = array(existing)
            .iter()
            .flat_map(|row| array(&row["blocks"]))
            .find(|old| old["id"] == block["id"]);
        check_block(block, components, false, old)?;
    }
    Ok(())
}
fn update_page(page: &Value, mut target: Value, components: &BTreeSet<&str>) -> Result<Value> {
    // Retired component labels may only survive on the same original slot.
    for (region, rows) in page["regions"]
        .as_object()
        .ok_or_else(|| invalid("No page regions"))?
    {
        for row in array(rows) {
            check_row(row, &target["regions"][region], components)?;
        }
    }
    let overlays = page["overlays"]
        .as_array()
        .ok_or_else(|| invalid("Invalid overlay list"))?;
    for block in overlays {
        let old = array(&target["overlays"])
            .iter()
            .find(|old| old["id"] == block["id"]);
        check_block(block, components, true, old)?;
    }
    target["regions"] = page["regions"].clone();
    target["overlays"] = page["overlays"].clone();
    Ok(target)
}

const SYNTHESIZED_FIELDS: &[&str] = &[
    "schemaVersion",
    "kind",
    "id",
    "version",
    "pack",
    "tags",
    "title",
    "summary",
    "targets",
    "dependencies",
    "fallback",
    "provenance",
    "modes",
    "extras",
];

fn is_synthesized_palette(asset: &Value) -> bool {
    asset["kind"] == "palette"
        && asset["pack"] == "local"
        && asset["tags"] == json!(["palette", "synthesized"])
        && asset["private"] != true
        && id(&asset["id"]).is_ok_and(|name| name.starts_with("local-"))
}

fn unpin_palette(next: &mut Value, previous: &Value) {
    let Some(overrides) = next.get_mut("assetOverrides").and_then(Value::as_array_mut) else {
        return;
    };
    let count = overrides.len();
    overrides.retain(|asset| asset["id"] != *previous || !is_synthesized_palette(asset));
    if count > 0
        && overrides.is_empty()
        && let Some(project) = next.as_object_mut()
    {
        project.remove("assetOverrides");
    }
}

// Carry the reviewed palette with the project so builds never need the user's registry.
fn pin_palette(next: &mut Value, items: &[Value]) -> Result<()> {
    let name = &next["palette"]["preset"];
    let matches = |v: &Value| v["kind"] == "palette" && v["id"] == *name;
    if array(&next["assetOverrides"]).iter().any(matches) {
        return Ok(());
    }
    let Some(asset) = items.iter().find(|v| matches(v)) else {
        return Ok(());
    };
    if !is_synthesized_palette(asset) {
        return Ok(());
    }
    only(asset, SYNTHESIZED_FIELDS)?;
    crate::tokens::css(next, items).map_err(invalid)?;
    if next.get("assetOverrides").is_none() {
        next["assetOverrides"] = json!([]);
    }
    next["assetOverrides"]
        .as_array_mut()
        .ok_or_else(|| invalid("Invalid project overrides"))?
        .push(asset.clone());
    Ok(())
}

fn settings(b: &Value, d: &Value, items: &[Value]) -> Result<Value> {
    only(
        d,
        &[
            "pages",
            "palette",
            "typography",
            "density",
            "motion",
            "iconPack",
            "stroke",
            "transition",
        ],
    )?;
    let mut next = b.clone();
    check_settings(d, items)?;
    next["palette"]["preset"] = d["palette"].clone();
    next["icons"]["pack"] = d["iconPack"].clone();
    next["icons"]["strokeWidth"] = d["stroke"].clone();
    next["routeTransitions"]["defaults"]["sibling"] = d["transition"].clone();
    for (source, dest) in [
        ("density", "density"),
        ("typography", "typographyScale"),
        ("motion", "motionLevel"),
    ] {
        next[dest] = d[source].clone();
    }
    Ok(next)
}
pub(super) fn candidate(b: &Value, d: &Value, items: &[Value]) -> Result<Value> {
    let mut next = settings(b, d, items)?;
    let previous = &b["palette"]["preset"];
    if *previous != next["palette"]["preset"] {
        unpin_palette(&mut next, previous);
    }
    pin_palette(&mut next, items)?;
    let components: BTreeSet<_> = items
        .iter()
        .filter(|v| v["kind"] == "component")
        .filter_map(|v| v["id"].as_str())
        .collect();
    let existing = array(&b["pages"]);
    let proposed = array(&d["pages"]);
    if proposed.len() < existing.len() || proposed.len() > 100 {
        return Err(invalid("Invalid page count"));
    }
    let mut pages = Vec::new();
    for (index, page) in proposed.iter().enumerate() {
        let target = page_target(page, existing.get(index))?;
        pages.push(update_page(page, target, &components)?);
    }
    crate::compose::validate_pages(&pages, &next["routeTransitions"]).map_err(invalid)?;
    next["pages"] = pages.into();
    Ok(next)
}
