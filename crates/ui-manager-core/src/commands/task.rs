use super::*;
use std::time::{SystemTime, UNIX_EPOCH};

fn path(store: &Store, task: &str) -> PathBuf {
    store.state.join(format!("task-{task}.json"))
}
fn scope(store: &Store, brief: &Value, a: &Value) -> Value {
    json!([
        store.id,
        brief["target"],
        a["pageId"],
        language(brief, a),
        1
    ])
}
pub fn bind(store: &Store, brief: &Value, op: &str, a: &mut Value) -> Result<Option<Value>> {
    if let Some(id) = a["task"].as_str() {
        let saved = path(store, id);
        if !saved.is_file() {
            return Err(CommandError::new(
                "UNKNOWN_TASK",
                "Read this workspace page first",
            ));
        }
        let task = read(&saved)?;
        if a.get("pageId").is_none() {
            a["pageId"] = task["scope"][2].clone()
        }
        if task["scope"] != scope(store, brief, a) {
            return Err(invalid("Task scope mismatch"));
        }
        return Ok(Some(task));
    }
    if op == "stats" {
        return Err(invalid("Task required"));
    }
    if op != "context" {
        return Ok(None);
    }
    page(brief, required(a, "pageId")?)?;
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let id = short(&json!([store.id, time.to_string(), std::process::id()]));
    a["task"] = id.into();
    Ok(Some(
        json!({"scope":scope(store,brief,a),"calls":0,"bytes":0,"estimatedTokens":0,
       "context":0,"results":0,"firstCheck":null,"entries":{}}),
    ))
}

pub fn count(
    store: &Store,
    op: &str,
    a: &Value,
    mut task: Value,
    result: &Result<Value>,
) -> Result<()> {
    let payload = match result {
        Ok(v) => v.to_string(),
        Err(e) => json!({"code":e.code,"message":e.message,"details":e.details}).to_string(),
    };
    let token_estimate = payload
        .chars()
        .map(|c| if c.is_ascii() { 1 } else { 4 })
        .sum::<usize>()
        .div_ceil(4);
    let entry = a["entry"].as_str().unwrap_or("cli");
    task["entries"][entry] = (task["entries"][entry].as_u64().unwrap_or(0) + 1).into();
    let bucket = if op == "context"
        && a.get("assetId").is_none()
        && a.get("query").is_none()
        && a.get("brief").is_none()
    {
        "context"
    } else {
        "results"
    };
    for (k, n) in [
        ("calls", 1),
        ("bytes", payload.len()),
        ("estimatedTokens", token_estimate),
        (bucket, token_estimate),
    ] {
        task[k] = (task[k].as_u64().unwrap_or(0) + n as u64).into()
    }
    if op == "check" && task["firstCheck"].is_null() {
        task["firstCheck"] = json!({"calls":task["calls"],"bytes":task["bytes"],"estimatedTokens":task["estimatedTokens"]})
    }
    save(&path(store, required(a, "task")?), &task)
}
pub fn stats(task: &Value) -> Value {
    json!({"scope":"observed payloads only","billing":"unknown","estimate":true,"calls":task["calls"],
        "bytes":task["bytes"],"estimatedTokens":task["estimatedTokens"],"context":task["context"],
        "results":task["results"],"entries":task["entries"],"firstCheck":task["firstCheck"]})
}
