use super::*;
// A local draft may keep a single choice made from the saved project. Keep
// references outside the editable model, preview proof and generated project.
// Resolve only reviewed IDs at their original revision, never supplied text.
pub(super) fn validate_evidence(draft: &Value, trace: &Value) -> Result<()> {
    only(trace, &["pageId", "basis", "related", "layoutId"])?;
    let page = required(trace, "pageId")?;
    let basis = array(&trace["basis"]);
    let related = array(&trace["related"]);
    if !(4..=5).contains(&basis.len())
        || !trace["related"].is_array()
        || related.len() > 4
        || !array(&draft["pages"]).iter().any(|p| p["id"] == page)
        || basis[1]["id"] != "uupm-ux-36"
        || basis[2]["id"] != "mwg-contrast-color"
        || basis[3]["id"] != "uupm-ux-65"
    {
        return Err(invalid("Invalid draft evidence"));
    }
    let data = details::catalog()?;
    if let Some(layout) = trace.get("layoutId")
        && (!related.iter().any(|item| item["id"] == *layout)
            || !array(&data["entries"]).iter().any(|item| {
                item["id"] == *layout && item["kind"] == "layout" && item["sections"].is_array()
            }))
    {
        return Err(invalid("Missing or invalid draft layout source"));
    }
    check_citations(data, basis, related)
}
fn check_citations(data: &Value, basis: &[Value], related: &[Value]) -> Result<()> {
    let mut seen = BTreeSet::new();
    for (i, citation) in basis.iter().chain(related).enumerate() {
        only(citation, &["id", "ref"])?;
        let key = required(citation, "id")?;
        let reference = required(citation, "ref")?;
        let entry = array(&data["entries"])
            .iter()
            .find(|item| item["id"] == key)
            .ok_or_else(|| invalid("Unknown draft reference"))?;
        let source = array(&data["sources"])
            .iter()
            .find(|item| item["id"] == entry["sourceId"])
            .ok_or_else(|| invalid("Unknown draft source"))?;
        if source["ref"] != reference
            || !seen.insert(key)
            || (i == 0 && (entry["kind"] != "scenario" || entry["sourceId"] != "ui-ux-pro-max"))
            || (i == 4 && basis.len() == 5 && entry["kind"] != "guide")
            || (i >= basis.len() && !array(&entry["appliesTo"]).contains(&basis[0]["id"]))
        {
            return Err(invalid("Invalid or stale draft reference"));
        }
    }
    Ok(())
}

fn transition(p: &Value, asset: &mut Value) -> Result<()> {
    only(
        p,
        &["base", "id", "kind", "enter", "leave", "distance", "scale"],
    )?;
    let bounded = |field: &str, max: u64| {
        p[field]
            .as_u64()
            .filter(|n| *n <= max)
            .ok_or_else(|| invalid("Invalid transition settings"))
    };
    let x = bounded("distance", 32)?;
    let scale = p["scale"]
        .as_f64()
        .filter(|v| (0.9..=1.0).contains(v))
        .ok_or_else(|| invalid("Invalid scale"))?;
    asset["enter"] = json!({"durationMs":bounded("enter",450)?,"xPx":x,"yPx":0,"scale":scale,"fromOpacity":0,"toOpacity":1});
    asset["leave"] = json!({"durationMs":bounded("leave",450)?,"xPx":-(x as i64),"yPx":0,"scale":scale,"fromOpacity":1,"toOpacity":0});
    asset["properties"] = json!(["opacity", "transform"]);
    asset["reduced"] = json!({"durationMs":0,"transform":"none","opacity":1});
    asset["interrupt"] = "replace".into();
    asset["easing"] = "ease-out".into();
    Ok(())
}
pub(super) fn save_local(store: &Store, b: &Value, p: &Value, items: &[Value]) -> Result<Value> {
    let kind = required(p, "kind")?;
    if kind == "draft" {
        only(p, &["base", "draft", "kind", "evidence"])?;
        candidate(b, &p["draft"], items)?;
        if let Some(trace) = p.get("evidence") {
            validate_evidence(&p["draft"], trace)?;
        }
        save(&store.state.join("studio-draft.json"), p)?;
        return Ok(json!({"saved":"draft"}));
    }
    let name = id(&p["id"])?;
    if !name.starts_with("local-") || items.iter().any(|v| v["id"] == name) {
        return Err(invalid("Choose a new local- id"));
    }
    let asset = if kind == "palette" {
        only(p, &["base", "kind", "id", "title", "seeds", "extras"])?;
        palette::asset(p, &p["seeds"])?
    } else {
        preset(b, p, items, kind, name)?
    };
    let folder = under(&store.home, &format!("user-registry/{kind}s"))?;
    crate::storage::directory(&folder)?;
    let file = under(&folder, &format!("{name}.{kind}.json"))?;
    crate::storage::stage(&file, &serde_json::to_vec_pretty(&asset)?)?
        .persist_noclobber(&file)
        .map_err(|_| invalid("Cannot create this local preset"))?;
    let mut response = json!({"saved":kind,"id":name});
    if kind == "palette" {
        response["palette"] = asset;
    }
    Ok(response)
}

fn preset(b: &Value, p: &Value, items: &[Value], kind: &str, name: &str) -> Result<Value> {
    let mut asset = json!({"schemaVersion":1,"id":name,"version":"0.1.0","kind":kind,
        "pack":"local","title":{"zh":name,"en":name},"summary":{"zh":"本地工作台预设","en":"Local studio preset"},
        "tags":["studio",kind],"targets":["vue3"],"dependencies":[],"fallback":"static",
        "provenance":[{"sourceId":"original","author":"Local project","license":null,"sourceUrl":null,"upstreamRef":null,"modifications":[]}]});
    match kind {
        "recipe" => {
            only(p, &["base", "id", "kind", "draft"])?;
            let draft = candidate(b, &p["draft"], items)?;
            asset["appShell"] = draft["appShell"].clone();
            asset["pages"] = draft["pages"].clone();
        }
        "transition" => transition(p, &mut asset)?,
        _ => return Err(invalid("Unknown local destination")),
    }
    Ok(asset)
}

fn new_page<'a>(
    store: &Store,
    b: &Value,
    a: &'a Value,
) -> Result<(&'a str, &'a str, &'a str, String)> {
    only(
        a,
        &[
            "base", "pageId", "title", "brief", "scenario", "layoutId", "lang",
        ],
    )?;
    let key = id(&a["pageId"])?;
    let title = required(a, "title")?;
    let lang = required(a, "lang")?;
    if key.len() > 64
        || key.ends_with('-')
        || key == "app-shell"
        || title.is_empty()
        || title.trim() != title
        || title.len() > 200
        || title.chars().any(|c| c.is_control() || "<>{}".contains(c))
    {
        return Err(invalid("Invalid new page id or title"));
    }
    if array(&b["pages"]).iter().any(|page| page["id"] == key) {
        return Err(invalid("Use context with the existing page"));
    }
    let view = format!("src/views/{key}.vue");
    if under(&store.root, &view)?.try_exists()? {
        return Err(invalid(
            "A business view already exists for the proposed page",
        ));
    }
    Ok((key, title, lang, view))
}
pub(super) fn propose(
    store: &Store,
    b: &Value,
    a: &Value,
    items: &[Value],
    base: &str,
) -> Result<Value> {
    let (key, title, lang, view) = new_page(store, b, a)?;
    let mut out = proposal::propose(a, lang, &b["motionLevel"], |choice| {
        let added = crate::compose::propose(b, key, title, choice, lang).map_err(invalid)?;
        let mut draft = editable(b);
        draft["pages"].as_array_mut().unwrap().push(added.clone());
        candidate(b, &draft, items)?;
        proposal::structure(choice, &added)?;
        choice["page"] = added;
        Ok(())
    })?;
    if a.get("scenario").is_some() && out["page"].is_object() {
        let mut alternative = out["page"].clone();
        proposal::layout_option(&mut out, &alternative, lang, true)?;
        if let Some(option) = out.get("layoutOption") {
            alternative["regions"]["main"] = option["rows"].clone();
            let mut draft = editable(b);
            draft["pages"].as_array_mut().unwrap().push(alternative);
            candidate(b, &draft, items)?;
        }
    }
    out["revision"] = base.into();
    out["pageId"] = key.into();
    out["route"] = format!("/{key}").into();
    out["view"] = view.into();
    if out.get("page").is_none() {
        out["page"] = Value::Null;
    }
    out["requiresBinding"] = true.into();
    if brief(&store.root)? != *b || revision(store, b)? != base {
        return Err(stale());
    }
    Ok(out)
}
