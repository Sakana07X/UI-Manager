use super::*;
use crate::search::SearchIndex;

mod assets;
mod search;
pub(super) use assets::{icon_search, motion};
pub(super) use search::{decisions, related};
// Search only the reviewed projection. Project overrides and old asset caches
// remain local; neither can introduce a rule into the upstream knowledge set.
pub(super) fn catalog() -> Result<&'static Value> {
    use std::sync::OnceLock;
    static DATA: OnceLock<std::result::Result<Value, String>> = OnceLock::new();
    DATA.get_or_init(|| {
        let bytes = include_bytes!("../../../../packages/design-knowledge/extended.json");
        // Only the combined public projection enters the binary. The build verifies
        // per-file/permission evidence separately, before freezing this digest.
        if sha(bytes) != "5c3dce64ea9dbffa9f4a5d41056a1b33d9062ac919e2ec383d34eb6345b7997d" {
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

pub(super) fn knowledge(workspace: &Path, command: &str, a: &Value) -> Result<Value> {
    let project = if workspace.join(".ui-manager.json").is_file() || a["entry"] == "mcp" {
        brief(workspace)?
    } else {
        Value::Null
    };
    let lang = language(&project, a);
    if command == "knowledge search" {
        return search::knowledge_search(workspace, lang, a);
    }
    knowledge_get(required(a, "assetId")?, lang)
}
fn knowledge_get(id: &str, lang: &str) -> Result<Value> {
    let item = array(&catalog()?["entries"])
        .iter()
        .find(|v| v["id"] == id)
        .ok_or_else(|| CommandError::new("NOT_FOUND", "Knowledge entry not found"))?;
    let mut out = knowledge_detail(item, lang)?;
    out["frameworks"] = json!([search::framework(item)]);
    out["sourceCategoryLabel"] = item["sourceCategoryLabel"][lang].clone();
    for key in [
        "palette",
        "tags",
        "conditions",
        "severity",
        "platform",
        "topicId",
    ] {
        if let Some(value) = item.get(key) {
            out[key] = value.clone();
        }
    }
    if let Some(design) = item["design"].as_object() {
        for (key, value) in design {
            out["design"][key] = value[lang].clone();
        }
    }
    Ok(out)
}
fn source(item: &Value) -> Result<&'static Value> {
    array(&catalog()?["sources"])
        .iter()
        .find(|s| s["id"] == item["sourceId"])
        .ok_or_else(|| invalid("Unknown design source"))
}
fn knowledge_detail(item: &Value, lang: &str) -> Result<Value> {
    let source = source(item)?;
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
    asset_detail(item, brief, lang, id)
}
fn asset_detail(item: &Value, brief: &Value, lang: &str, id: &str) -> Result<Value> {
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
        component_detail(item, brief, &mut result)?;
    }
    localize(item, lang, &mut result);
    Ok(result)
}
fn localize(item: &Value, lang: &str, result: &mut Value) {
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
}
fn component_detail(item: &Value, brief: &Value, result: &mut Value) -> Result<()> {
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
    Ok(())
}
