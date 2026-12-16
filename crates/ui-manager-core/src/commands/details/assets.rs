use super::*;
pub fn icon_search(store: &Store, brief: &Value, a: &Value) -> Result<Value> {
    let pack = required(&brief["icons"], "pack")?;
    let assets = assets(store, brief)?;
    let idx = SearchIndex::memory(&assets).map_err(invalid)?;
    let query = required(a, "query")?;
    let lang = language(brief, a);
    let hits = idx.query(query, Some("icon"), 256).map_err(invalid)?;
    let mut matches = vec![];
    for hit in hits.iter().filter(|x| x["prefix"] == pack) {
        let name = required(hit, "id")?;
        let snippet = icon_usage(name, brief);
        matches.push(json!({"id":name,"aliases":hit["aliases"][lang],"usage":snippet}))
    }
    for name in custom_icons(store, query)? {
        let usage = icon_usage(&name, brief);
        matches.push(
            json!({"id":name,"aliases":[if lang=="zh"{"自定义"}else{"custom"}],"usage":usage}),
        )
    }
    paginate(
        a,
        &matches,
        &json!(["icon", store.id, query, pack, lang]),
        6,
    )
}
fn icon_usage(name: &str, brief: &Value) -> String {
    if brief["target"] == "vue3" {
        format!("<UiIcon name=\"{name}\" />")
    } else {
        format!("<svg aria-hidden=\"true\"><use href=\"./icons-sprite.svg#{name}\"/></svg>")
    }
}
fn custom_icons(store: &Store, query: &str) -> Result<Vec<String>> {
    let dir = under(&store.root, ".ui-manager/overrides/icons")?;
    if !dir.is_dir() {
        return Ok(vec![]);
    }
    let needle = query.trim().to_lowercase();
    let mut custom = Vec::new();
    for entry in fs::read_dir(&dir)?.take(2048) {
        let file = entry?;
        let name = file.file_name();
        let Some(id) = name.to_str().and_then(|name| name.strip_suffix(".svg")) else {
            continue;
        };
        if id.len() > 96
            || !id.starts_with(|c: char| c.is_ascii_lowercase())
            || !id
                .bytes()
                .all(|v| v.is_ascii_lowercase() || v.is_ascii_digit() || v == b'-')
        {
            continue;
        }
        let name = format!("custom:{id}");
        if !name.contains(&needle) && needle != "自定义" {
            continue;
        }
        let meta = fs::symlink_metadata(file.path())?;
        if !meta.is_file() || crate::storage::linked(&meta) || meta.len() > 2_097_152 {
            continue;
        }
        custom.push(name);
    }
    custom.sort();
    Ok(custom)
}
pub fn motion(store: &Store, brief: &Value, a: &Value) -> Result<Value> {
    let id = required(a, "assetId")?;
    let assets = assets(store, brief)?;
    let motion = assets
        .iter()
        .find(|v| v["id"] == id && matches!(v["kind"].as_str(), Some("transition" | "motion")))
        .ok_or_else(|| invalid("Motion not found"))?;
    let level = &brief["motionLevel"];
    let mut result = json!({"id":id,"level":level,"title":motion["title"][language(brief,a)],"reduced":motion["reduced"]});
    if motion["kind"] == "transition" {
        transition(motion, level, &mut result);
    } else if motion.get("primitive").is_some() {
        recipe(motion, level, language(brief, a), &mut result)?;
    } else {
        result["scales"] = motion["scales"].clone();
        result["settings"] = motion["levels"][level.as_str().unwrap_or("subtle")].clone();
        result["fallback"] = motion["fallbackEasing"].clone();
    }
    Ok(result)
}
fn transition(motion: &Value, level: &Value, result: &mut Value) {
    for key in [
        "enter",
        "leave",
        "backward",
        "properties",
        "easing",
        "interrupt",
    ] {
        if let Some(value) = motion.get(key) {
            result[key] = value.clone()
        }
    }
    if level == "none" {
        result["enter"] = motion["reduced"].clone();
        result["leave"] = motion["reduced"].clone();
        result.as_object_mut().unwrap().remove("backward");
    }
}
fn recipe(motion: &Value, level: &Value, lang: &str, result: &mut Value) -> Result<()> {
    let settings = &motion["levels"][level.as_str().unwrap_or("subtle")];
    if !settings["durationMs"].is_u64() || !motion["summary"][lang].is_string() {
        return Err(invalid("Incomplete motion recipe"));
    }
    result["primitive"] = motion["primitive"].clone();
    result["settings"] = settings.clone();
    result["instruction"] = if level == "none" {
        let trigger = required(&motion["trigger"], lang)?;
        if lang == "zh" {
                format!("{trigger}：立即显示最终状态，持续 0ms。中断时保留最新状态，禁用位移、缩放和错峰。")
            } else {
                format!("{trigger}: show the final state in 0ms. Keep the latest state on interruption; no movement, scaling or stagger.")
            }
            .into()
    } else {
        motion["summary"][lang].clone()
    };
    Ok(())
}
