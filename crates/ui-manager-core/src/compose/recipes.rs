use super::*;
fn rename_page(pages: &mut [Value], old: &str, new: &str) {
    for page in pages {
        if page["id"] == old {
            page["id"] = json!(new);
        }
        if page["parentPageId"] == old {
            page["parentPageId"] = json!(new);
        }
        rename_actions(page, old, new);
    }
}
fn rename_actions(page: &mut Value, old: &str, new: &str) {
    let actions = page["regions"]
        .as_object_mut()
        .into_iter()
        .flat_map(|r| r.values_mut())
        .filter_map(Value::as_array_mut)
        .flatten()
        .filter_map(|r| r["blocks"].as_array_mut())
        .flatten()
        .filter_map(|b| b.get_mut("interactions")?.as_array_mut())
        .flatten();
    for action in actions {
        if action["target"] == format!("route:{old}") {
            action["target"] = json!(format!("route:{new}"));
        }
    }
}
fn scenario(design: &Value, lang: &str) -> Result<Vec<Value>, String> {
    let catalog: Value = serde_json::from_str(include_str!(
        "../../../../packages/design-knowledge/extended.json"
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
    section_rows(pattern)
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
    let rows = scenario(design, lang)?;
    let page = json!({"id":page_id,"title":title,"regions":{"main":rows},"overlays":[]});
    let mut check = page.clone();
    check["route"] = format!("/{page_id}").into();
    check["view"] = format!("src/views/{page_id}.vue").into();
    pages.push(check);
    validate_pages(&pages, &brief["routeTransitions"])?;
    Ok(page)
}

fn recipe_for<'a>(
    project: &Value,
    target: &str,
    selected: Option<&str>,
    query: &str,
    index: &SearchIndex,
    assets: &'a [Value],
) -> Result<Option<&'a Value>, String> {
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
    let hit = if let Some(id) = selected {
        Some(visible(id).ok_or_else(|| format!("missing or disabled recipe: {id}"))?)
    } else {
        index
            .query(query, Some("recipe"), 256)?
            .iter()
            .find_map(|doc| visible(doc["id"].as_str()?))
    };
    Ok(hit)
}
fn recipe_pages(
    asset: &Value,
    page_id: &str,
    target: &str,
    selected: bool,
) -> Result<Value, String> {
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
    let transitions = rename_transitions(asset, &old, page_id);
    validate_pages(&pages, &transitions)?;
    let page = pages
        .iter()
        .find(|p| p["id"] == page_id)
        .ok_or("missing recipe page")?;
    Ok(
        json!({"source":if selected{"recipe"}else{"search"},"recipe":asset["id"],"routeTransitions":transitions,"appShell":asset["appShell"],"page":page,"pages":pages}),
    )
}
fn rename_transitions(asset: &Value, old: &str, page_id: &str) -> Value {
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
        if pair["from"] == old {
            pair["from"] = json!(page_id);
        }
        if pair["to"] == old {
            pair["to"] = json!(page_id);
        }
    }
    transitions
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
    let selected = recipe.or_else(|| project["recipe"].as_str());
    if let Some(asset) = recipe_for(project, target, selected, query, index, assets)? {
        return recipe_pages(asset, page_id, target, selected.is_some());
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

fn section_rows(pattern: &Value) -> Result<Vec<Value>, String> {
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
    Ok(rows)
}
