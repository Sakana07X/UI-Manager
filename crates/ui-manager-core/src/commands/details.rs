use super::*;
use crate::search::SearchIndex;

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
        let snippet = if brief["target"] == "vue3" {
            format!("<UiIcon name=\"{name}\" />")
        } else {
            format!("<svg aria-hidden=\"true\"><use href=\"./icons-sprite.svg#{name}\"/></svg>")
        };
        matches.push(json!({"id":name,"aliases":hit["aliases"][lang],"usage":snippet}))
    }
    {
        let dir = under(&store.root, ".ui-manager/overrides/icons")?;
        if dir.is_dir() {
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
            for name in custom {
                let usage = if brief["target"] == "vue3" {
                    format!("<UiIcon name=\"{name}\" />")
                } else {
                    format!(
                        "<svg aria-hidden=\"true\"><use href=\"./icons-sprite.svg#{name}\"/></svg>"
                    )
                };
                matches.push(json!({"id":name,"aliases":[if lang=="zh"{"自定义"}else{"custom"}],"usage":usage}))
            }
        }
    }
    paginate(
        a,
        &matches,
        &json!(["icon", store.id, query, pack, lang]),
        6,
    )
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
    } else if motion.get("primitive").is_some() {
        let lang = language(brief, a);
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
    } else {
        result["scales"] = motion["scales"].clone();
        result["settings"] = motion["levels"][level.as_str().unwrap_or("subtle")].clone();
        result["fallback"] = motion["fallbackEasing"].clone();
    }
    Ok(result)
}
// Search only the reviewed projection. Project overrides and old asset caches
// remain local; neither can introduce a rule into the upstream knowledge set.
pub(super) fn catalog() -> Result<&'static Value> {
    use std::sync::OnceLock;
    static DATA: OnceLock<std::result::Result<Value, String>> = OnceLock::new();
    DATA.get_or_init(|| {
        let bytes = include_bytes!("../../../../packages/design-knowledge/extended.json");
        // Only the combined public projection enters the binary. The build verifies
        // per-file/permission evidence separately, before freezing this digest.
        if sha(bytes) != "9b87f64fe0db65058b7912cebfe75bf7c42178ff8eb142117172106552eaa764" {
            return Err("Knowledge digest mismatch".into());
        }
        let data: Value = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        if data["schemaVersion"] != 1
            || array(&data["entries"]).is_empty()
            || array(&data["sources"]).is_empty()
        {
            return Err("Invalid knowledge snapshot".into());
        }
        Ok(data)
    })
    .as_ref()
    .map_err(|e| CommandError::new("KNOWLEDGE", e))
}

fn retired(id: &str) -> bool {
    matches!(
        id,
        "bottom-tabs"
            | "confirm-action"
            | "disclosure"
            | "empty-results"
            | "field-help"
            | "interrupt-motion"
            | "metric-wrap"
            | "missing-values"
            | "partial-failure"
            | "press-state"
            | "reading-width"
            | "responsive-table"
            | "return-to-list"
            | "row-menu"
            | "save-feedback"
            | "search-select"
            | "side-editor"
            | "step-navigation"
            | "submit-once"
            | "tab-indicator"
            | "unsaved-edits"
            | "validation"
            | "layout-checks"
            | "recipe-checks"
    )
}

// A literal field name is evidence only if the phrase appears there. Cross-field
// terms and synonym matches retain the less specific FTS5 attribution.
fn matched_by(card: &Value, query: &str) -> &'static str {
    fn contains(v: &Value, needle: &str) -> bool {
        match v {
            Value::String(s) => s.to_lowercase().contains(needle),
            Value::Array(items) => items.iter().any(|x| contains(x, needle)),
            Value::Object(fields) => fields.values().any(|x| contains(x, needle)),
            _ => false,
        }
    }
    let needle = query.trim().to_lowercase();
    [
        "id",
        "tags",
        "title",
        "when",
        "recommendation",
        "counterexample",
        "design",
        "sections",
        "timing",
        "sourceId",
    ]
    .into_iter()
    .find(|key| contains(&card[*key], &needle))
    .unwrap_or("fts5")
}

pub fn decisions(store: &Store, brief: &Value, a: &Value) -> Result<Value> {
    let query = required(a, "query")?;
    let lang = language(brief, a);
    let entries = array(&catalog()?["entries"]);
    let docs:Vec<_>=entries.iter().map(|entry| json!({
        "kind":"knowledge","id":entry["id"],"pack":entry["sourceId"],"title":entry["title"],
        "summary":entry["when"],"tags":[entry["tags"],entry["sourceId"],entry["sourceCategory"],entry["sourceCategoryLabel"]],
        "body":[entry["design"],entry["recommendation"],entry["counterexample"],entry["sections"],entry["timing"]]
    })).collect();
    let index = SearchIndex::memory(&docs).map_err(invalid)?;
    let mut rows = Vec::new();
    for hit in index
        .query(query, Some("knowledge"), entries.len())
        .map_err(invalid)?
    {
        let id = required(&hit, "id")?;
        let item = entries
            .iter()
            .find(|v| v["id"] == id)
            .ok_or_else(|| invalid("Missing knowledge entry"))?;
        rows.push(
            json!({"id":id,"kind":item["kind"],"title":item["title"][lang],
            "when":item["when"][lang],"source":item["sourceId"],"category":item["sourceCategory"],"categoryType":"topic",
            "matchedBy":matched_by(item,query)}),
        )
    }
    // Full IDs identify a single record even when the same words appear in many titles.
    if let Some(at) = rows.iter().position(|v| v["id"] == query) {
        rows[..=at].rotate_right(1);
    }
    let scope = json!([
        "knowledge",
        store.id,
        a["pageId"],
        brief["target"],
        lang,
        query
    ]);
    paginate(a, &rows, &scope, 2)
}

fn knowledge_detail(item: &Value, lang: &str) -> Result<Value> {
    let source = array(&catalog()?["sources"])
        .iter()
        .find(|s| s["id"] == item["sourceId"])
        .ok_or_else(|| invalid("Unknown design source"))?;
    let mut out = json!({"id":item["id"],"kind":item["kind"],"source":source["id"],"category":item["sourceCategory"],
        "sourceKey":item["sourceKey"],"url":item["url"],"ref":source["ref"],"version":source["version"],
        "license":source["license"],"author":source["author"],"categoryType":"topic"});
    for field in ["when", "title", "recommendation", "counterexample"] {
        out[field] = item[field][lang].clone();
    }
    for key in ["timing", "geometry", "appliesTo"] {
        if let Some(value) = item.get(key) {
            out[key] = value.clone();
        }
    }
    if let Some(parts) = item["sections"].as_array() {
        out["sections"] = Value::Array(parts.iter().map(|v| v[lang].clone()).collect());
    }
    Ok(out)
}

pub fn detail(store: &Store, brief: &Value, a: &Value, id: &str) -> Result<Value> {
    let lang = language(brief, a);
    if let Some(item) = array(&catalog()?["entries"]).iter().find(|v| v["id"] == id) {
        return knowledge_detail(item, lang);
    }
    if let Some(component) = context::components(store)?.get(id) {
        let mut result = json!({"id":id,"kind":"component","path":component["path"]});
        if brief["target"] == "vue3" {
            let props = bridge::vue(&store.root, "describe", Some(required(component, "path")?))?;
            result["props"] = props["props"].clone();
        }
        return Ok(result);
    }
    let assets = assets(store, brief)?;
    let item = assets
        .iter()
        .find(|x| {
            x["id"] == id
                && matches!(
                    x["kind"].as_str(),
                    Some("decision" | "component" | "palette" | "recipe")
                )
        })
        .filter(|v| !(retired(id) && v["pack"]=="core" && v["kind"]=="decision"))
        .ok_or_else(|| if retired(id) {
            CommandError::new("ASSET_REMOVED", if lang=="zh" {
                "此旧条目已移除。请用 --query 按场景查找已核验的上游资料。"
            } else {
                "This entry was removed. Use --query to find upstream guidance for the task."
            })
        } else { invalid("Asset not found") })?;
    let mut result = json!({"id":id,"kind":item["kind"],"origin":item["pack"]});
    if item["kind"] == "decision" {
        result["when"] = item["summary"][lang].clone();
        result["source"] = "unverified".into();
    }
    if item["kind"] == "palette" {
        result["brand"] =
            json!({"light":item["modes"]["light"]["brand"],"dark":item["modes"]["dark"]["brand"]});
        result["usage"] = json!({"palette":{"preset":id}});
        result["selected"] = json!(brief["palette"]["preset"] == id);
    }
    if item["kind"] == "recipe" {
        result["pages"] = json!(
            array(&item["pages"])
                .iter()
                .map(|p| p["id"].clone())
                .collect::<Vec<_>>()
        );
        result["usage"] = json!({"command":"compose","recipeId":id});
    }
    if item["kind"] == "component" {
        if !array(&item["targets"]).contains(&brief["target"]) {
            return Err(invalid("Component not available for target"));
        }
        let name = required(item, "componentName")?;
        let slots = array(&item["slots"]);
        result["usage"] =
            format!("import {{ {name} }} from '@ui-manager/components'; <{name}>…</{name}>").into();
        result["slots"] = json!(slots);
        result["props"] = json!(
            item["props"]
                .as_object()
                .map(|props| props.keys().collect::<Vec<_>>())
                .unwrap_or_default()
        );
        result["style"] = item["style"].clone();
    }
    for key in [
        "title",
        "recommendation",
        "placement",
        "counterexample",
        "usage",
    ] {
        if let Some(value) = item[key].get(lang) {
            result[key] = value.clone()
        }
    }
    for key in ["mobile", "tablet", "desktop"] {
        if let Some(value) = item["responsive"][key].get(lang) {
            result[key] = value.clone()
        }
    }
    Ok(result)
}
