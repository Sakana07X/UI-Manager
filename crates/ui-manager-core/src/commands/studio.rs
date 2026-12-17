//! The host selects a workspace. The renderer can only submit layout data:
//! no file destinations, subprocess arguments, source text or project policies.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

mod draft;
#[cfg(test)]
mod draft_tests;
mod local;
mod preview;
mod scoped;
mod slots;
use draft::candidate;
use local::{propose, save_local, validate_evidence};
use preview::{Preview, preview};
use scoped::blocked_pages;

const ROW_KEYS: &[&str] = &["grid", "tabletGrid", "mobileGrid", "blocks", "columns"];
const BLOCK_KEYS: &[&str] = &[
    "id",
    "span",
    "label",
    "component",
    "interactions",
    "mobileFallback",
    "icon",
];
pub(super) fn only(value: &Value, keys: &[&str]) -> Result<()> {
    let fields = value
        .as_object()
        .ok_or_else(|| invalid("Expected a studio object"))?;
    if fields.keys().any(|k| !keys.contains(&k.as_str())) {
        return Err(invalid("Unexpected studio field"));
    }
    Ok(())
}

fn id(value: &Value) -> Result<&str> {
    crate::registry::slug(value).map_err(invalid)
}

fn editable_page(page: &Value) -> Value {
    let mut copy = json!({"id":page["id"],"title":page["title"],"regions":page["regions"],"overlays":page["overlays"]});
    for key in ["parentPageId", "layoutMode"] {
        if let Some(value) = page.get(key) {
            copy[key] = value.clone();
        }
    }
    copy
}

fn editable(b: &Value) -> Value {
    let pages: Vec<Value> = array(&b["pages"]).iter().map(editable_page).collect();
    json!({"pages":pages, "palette":b["palette"]["preset"],"typography":b["typographyScale"],
        "density":b["density"],"motion":b["motionLevel"],"iconPack":b["icons"]["pack"],
        "stroke":b["icons"]["strokeWidth"].as_f64().unwrap_or(1.75),
        "transition":b["routeTransitions"]["defaults"]["sibling"]})
}

fn copy_extras(asset: &Value, entry: &mut Value) {
    if let Some(extras) = asset.get("extras") {
        entry["extras"] = extras.clone();
    }
}

fn catalog(items: &[Value]) -> Value {
    let mut out = json!({"recipes":[],"palettes":[],"components":[],"transitions":[],"icons":[]});
    for asset in items {
        let key = match asset["kind"].as_str() {
            Some("recipe") => "recipes",
            Some("palette") => "palettes",
            Some("component") => "components",
            Some("transition") => "transitions",
            Some("icon") if asset["prefix"] == asset["id"] => "icons",
            _ => continue,
        };
        let mut entry = json!({"id":asset["id"],"title":asset["title"],"tags":asset["tags"]});
        match key {
            "recipes" => {
                entry["pages"] =
                    Value::Array(array(&asset["pages"]).iter().map(editable_page).collect());
            }
            "palettes" => {
                entry["modes"] = asset["modes"].clone();
                copy_extras(asset, &mut entry);
            }
            "transitions" => {
                entry["enter"] = asset["enter"].clone();
                entry["leave"] = asset["leave"].clone();
            }
            _ => {}
        }
        out[key].as_array_mut().unwrap().push(entry)
    }
    out
}

pub(super) fn revision(store: &Store, b: &Value) -> Result<String> {
    let snapshot = verify::snapshot(store, b, &json!({}))?;
    Ok(sha(json!([store.id, snapshot["snapshot"]]).to_string()))
}

pub(super) fn stale() -> CommandError {
    CommandError::new(
        "STALE_REVISION",
        "Project changed. Reload before reviewing again.",
    )
}

fn describe(store: &Store, b: &Value, items: &[Value], revision: &str) -> Result<Value> {
    let routes: BTreeMap<_, _> = array(&b["pages"])
        .iter()
        .map(|p| (p["id"].as_str().unwrap_or_default(), &p["route"]))
        .collect();
    let history = store.preview_undo();
    let depth = history
        .as_ref()
        .ok()
        .and_then(|h| h.as_ref())
        .map_or(0, |(_, _, n)| *n);
    let saved = crate::storage::optional(&store.state.join("studio-draft.json"))?
        .map(|bytes| serde_json::from_slice::<Value>(&bytes))
        .transpose()?
        .filter(|d| d["base"] == revision);
    let mut out = json!({"revision":revision,"draft":editable(b),"projectName":b["projectName"],
        "shell":b["appShell"]["blueprint"],"routes":routes,"library":catalog(items),
        "slotSummaries":slots::summaries(&store.root, array(&b["pages"])),
        "undoDepth":depth,"historyConflict":history.is_err(),
        "saved":saved.as_ref().map(|d|&d["draft"])});
    if let Some(trace) = saved.as_ref().and_then(|d| d.get("evidence")) {
        if validate_evidence(&out["saved"], trace).is_ok() {
            out["savedEvidence"] = trace.clone();
        } else {
            // A retired reference must not make a layout draft unreadable.
            out["evidenceUnavailable"] = true.into();
        }
    }
    Ok(out)
}

pub(super) fn execute(store: &Store, op: &str, args: &Value, b: &Value) -> Result<Value> {
    if b["target"] != "vue3" {
        return Err(invalid("Studio synchronization requires a Vue workspace"));
    }
    for nav in array(&b["appShell"]["navigation"]) {
        crate::rules::navigation_group(nav).map_err(invalid)?;
    }
    let payload = &args["payload"];
    if payload.to_string().len() > 128 * 1024 {
        return Err(invalid("Studio request too large"));
    }
    let base = revision(store, b)?;
    let items = crate::overrides::resolve(store, b, core_assets(store)?, true)?;
    if op == "studio read" {
        only(payload, &[])?;
        return describe(store, b, &items, &base);
    }
    if payload["base"] != base {
        return Err(stale());
    }
    if op == "studio propose" {
        if super::retired(&store.root)? {
            return Err(super::removed());
        }
        return propose(store, b, payload, &items, &base);
    }
    if op == "studio save" {
        return save_local(store, b, payload, &items);
    }
    review(store, b, op, payload, &items, &base)
}
fn review(
    store: &Store,
    b: &Value,
    op: &str,
    payload: &Value,
    items: &[Value],
    base: &str,
) -> Result<Value> {
    let proof = store.state.join("studio-review.json");
    if op == "studio preview" {
        let undo = payload["undo"] == true;
        if undo {
            only(payload, &["base", "undo"])?
        } else {
            only(payload, &["base", "draft"])?
        }
        let report = preview(store, b, payload, items, undo)?.report;
        save(
            &proof,
            &json!({"review":report["review"],"kind":report["kind"],"base":base}),
        )?;
        return Ok(report);
    }
    let undo = op == "studio undo";
    let checked = confirm(store, b, op, payload, items, base, &proof)?;
    if let Some(page) = &checked.scoped {
        page.commit(store, b, payload, items, undo, &checked)?;
    } else {
        commit_project(store, undo, &checked)?;
    }
    let current = brief(&store.root)?;
    let fresh = revision(store, &current)?;
    let mut result = json!({"revision":fresh,"kind":checked.report["kind"],"outputs":checked.report["outputs"],"pending":checked.report["pending"],"scope":checked.report["scope"]});
    if let Some(page) = checked.scoped {
        result["pageId"] = page.id.into()
    }
    Ok(result)
}
fn confirm(
    store: &Store,
    b: &Value,
    op: &str,
    payload: &Value,
    items: &[Value],
    base: &str,
    proof: &Path,
) -> Result<Preview> {
    let undo = op == "studio undo";
    if undo {
        only(payload, &["base", "review", "approved"])?
    } else {
        only(payload, &["base", "review", "approved", "draft"])?
    }
    if !matches!(op, "studio apply" | "studio undo") || payload["approved"] != true {
        return Err(invalid("Explicit confirmation required"));
    }
    let review = required(payload, "review")?;
    let saved = crate::storage::optional(proof)?.ok_or_else(stale)?;
    let receipt: Value = serde_json::from_slice(&saved)?;
    if receipt["review"] != review
        || receipt["base"] != base
        || receipt["kind"] != if undo { "undo" } else { "apply" }
    {
        return Err(stale());
    }
    let checked = preview(store, b, payload, items, undo)?;
    if checked.report["review"] != review || array(&checked.report["changes"]).is_empty() {
        return Err(stale());
    }
    ensure_bound(&checked)?;
    // Consume the review before writing to prevent replay.
    save(proof, &Value::Null)?;
    Ok(checked)
}
fn commit_project(store: &Store, undo: bool, checked: &Preview) -> Result<()> {
    store.with_input_rollback(|| -> Result<()> {
        if undo {
            if !store.undo()? {
                return Err(stale());
            }
        } else {
            store.save(&checked.brief, &checked.lock)?;
        }
        workspace::compile_vue(store, &checked.brief)?;
        Ok(())
    })
}

fn ensure_bound(checked: &Preview) -> Result<()> {
    if checked.scoped.is_none()
        && !blocked_pages(&checked.brief, &checked.report["pending"]).is_empty()
    {
        return Err(CommandError::new(
            "PENDING_BINDINGS",
            "Bind the imported page layouts and named slots before applying changes",
        ));
    }
    Ok(())
}
