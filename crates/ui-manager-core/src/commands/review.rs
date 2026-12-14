use super::*;

fn load(store: &Store) -> Result<Vec<Value>> {
    let path = store.state.join("review-notes.json");
    if !path.try_exists()? {
        return Ok(vec![]);
    }
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
pub fn open(store: &Store, a: &Value) -> Result<Vec<Value>> {
    Ok(load(store)?
        .into_iter()
        .filter(|item| {
            item["status"] == "open" && (a.get("pageId").is_none() || item["pageId"] == a["pageId"])
        })
        .collect())
}
pub fn pull(store: &Store, a: &Value) -> Result<Value> {
    let mut notes = open(store, a)?;
    for item in &mut notes {
        item.as_object_mut().unwrap().remove("priorReceipt");
    }
    paginate(a, &notes, &json!(["review", store.id, a["pageId"]]), 10)
}
fn record(store: &Store) -> Result<Value> {
    let path = store.state.join("last-validation.json");
    if !path.try_exists()? {
        return Ok(Value::Null);
    }
    read(&path)
}
pub fn add(store: &Store, brief: &Value, a: &Value) -> Result<Value> {
    let p = page(brief, required(a, "pageId")?)?;
    if let Some(slot) = a["slot"].as_str() {
        let rows = p["regions"]
            .as_object()
            .ok_or_else(|| invalid("Missing regions"))?;
        let main = rows
            .values()
            .flat_map(array)
            .flat_map(|r| array(&r["blocks"]));
        if !main.chain(array(&p["overlays"])).any(|x| x["id"] == slot) {
            return Err(invalid("Unknown slot"));
        }
    }
    let mut notes = load(store)?;
    let msg = required(a, "message")?;
    let id = short(&json!([store.id, a["pageId"], a["slot"], msg, notes.len()]));
    notes.push(
        json!({"reviewId":id,"pageId":p["id"],"slot":a["slot"],"message":msg,
        "priorReceipt":record(store)?["receipt"],"status":"open"}),
    );
    save(&store.state.join("review-notes.json"), &json!(notes))?;
    Ok(json!({"reviewId":id,"status":"open"}))
}
pub fn resolve(store: &Store, brief: &Value, a: &Value) -> Result<Value> {
    let mut notes = load(store)?;
    let id = required(a, "reviewId")?;
    let revision = required(a, "revision")?;
    let note = notes
        .iter_mut()
        .find(|n| n["reviewId"] == id)
        .ok_or_else(|| invalid("Unknown review"))?;
    if a.get("pageId").is_some() && a["pageId"] != note["pageId"] {
        return Err(invalid("Wrong review page"));
    }
    if note["status"] == "resolved" && note["revision"] == revision {
        return Ok(json!({"reviewId":id,"status":"resolved","revision":revision}));
    }
    let mut scoped = a.clone();
    scoped["pageId"] = note["pageId"].clone();
    let saved = record(store)?;
    let evidence = super::verify::snapshot(store, brief, &scoped)?;
    let checked = required(&evidence, "snapshot")?;
    let valid = crate::hooks::is_current(&saved, &evidence)
        && note["priorReceipt"] != saved["receipt"]
        && (a.get("receipt").is_none() || a["receipt"] == saved["receipt"])
        && (revision == checked
            || revision == &checked[..12]
            || revision == super::context::revision(store, brief, &scoped)?);
    if !valid || note["status"] != "open" {
        return Err(CommandError::new(
            "STALE_REVISION",
            "Run check for this page before resolving",
        ));
    }
    note["status"] = "resolved".into();
    note["revision"] = revision.into();
    note["receipt"] = saved["receipt"].clone();
    save(&store.state.join("review-notes.json"), &json!(notes))?;
    Ok(json!({"reviewId":id,"status":"resolved","revision":revision}))
}
