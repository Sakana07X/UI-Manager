//! Desktop projection only. No Store::open/registration, activity, baselines,
//! repair, scripts or new validation. An empty queue is never a resolution.

use super::*;

fn record(dir: &Path, name: &str) -> Result<Value> {
    let file = under(dir, name)?;
    if !file.try_exists()? {
        return Ok(Value::Null);
    }
    Ok(serde_json::from_slice(&workspace::bounded(
        dir,
        name,
        2 * 1024 * 1024,
    )?)?)
}

fn digest(v: &Value) -> Option<&str> {
    v.as_str()
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}
fn receipt(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| {
        s.strip_prefix("UIM-PASS-")
            .is_some_and(|t| t.len() == 12 && t.bytes().all(|b| b.is_ascii_hexdigit()))
    })
}
fn diagnostics(record: &Value, view: &str) -> Vec<Value> {
    array(&record["diagnostics"])
        .iter()
        .filter_map(|item| {
            let path = item
                .get("filename")
                .or_else(|| item.get("file"))?
                .as_str()?;
            if path != view {
                return None;
            }
            let rule = item["rule"].as_str()?;
            let severity = item["severity"].as_str()?;
            if !matches!(
                rule,
                "UI001"
                    | "UI002"
                    | "UI003"
                    | "UI004"
                    | "UI005"
                    | "UI006"
                    | "VUE001"
                    | "VUE002"
                    | "VUE003"
                    | "BINDING"
            ) || !matches!(severity, "warning" | "review" | "blocker")
            {
                return None;
            }
            let message = item["message"]
                .as_str()
                .filter(|s| {
                    rule != "BINDING"
                        && s.len() <= 192
                        && !s.contains(['<', '>', '/', '\\', ':'])
                        && !s.chars().any(char::is_control)
                })
                .unwrap_or("Check this rule against the page view.");
            let line = item["line"].as_u64().filter(|&n| n > 0 && n <= 10_000_000);
            Some(json!({"rule":rule,"severity":severity,"message":message,"line":line}))
        })
        .take(65)
        .collect()
}

fn validation(root: &Path, id: &str, b: &Value, a: &Value, saved: &Value) -> Result<Value> {
    let page_id = required(a, "pageId")?;
    let view = required(page(b, page_id)?, "view")?;
    let mut out = json!({"status":"unknown","scope":null,"revision":null,"checkedRevision":null,
        "result":null,"diagnostics":[],"diagnosticsTruncated":false});
    if saved["project"] != id
        || saved["worktree"] != id
        || saved["snapshotKind"] != "workspace"
        || !(saved["scope"] == page_id || (saved["scope"] == "all" && saved["all"] == true))
    {
        return Ok(out);
    }
    let Some(checked) = digest(&saved["snapshot"]) else {
        return Ok(out);
    };
    let current = verify::snapshot_for(root, id, b, a)?;
    let now = required(&current, "snapshot")?;
    out["revision"] = now[..12].into();
    out["checkedRevision"] = checked[..12].into();
    out["scope"] = saved["scope"].clone();
    if !crate::hooks::matches_snapshot(saved, &current)
        || saved["after"] != now
        || current["files"] != saved["files"]
        || current["outputs"] != saved["outputs"]
    {
        out["status"] = "stale".into();
        return Ok(out);
    }
    if crate::hooks::is_current(saved, &current) && receipt(&saved["receipt"]).is_some() {
        out["status"] = "current".into();
        out["result"] = "pass".into();
        out["receipt"] = saved["receipt"].clone()
    } else if matches!(saved["status"].as_str(), Some("blocked" | "incomplete")) {
        out["result"] = saved["status"].clone()
    } else {
        return Ok(out);
    }
    let mut hits = diagnostics(saved, view);
    out["diagnosticsTruncated"] = (hits.len() > 64).into();
    hits.truncate(64);
    out["diagnostics"] = Value::Array(hits);
    Ok(out)
}

fn item(note: &Value, validation: &Value) -> Result<Value> {
    let id = required(note, "reviewId")?;
    let status = required(note, "status")?;
    let message = required(note, "message")?;
    if !slug(id)
        || !matches!(status, "open" | "resolved")
        || !(note["slot"].is_null() || note["slot"].as_str().is_some_and(slug))
        || message.len() > 2048
    {
        return Err(invalid("Invalid review record"));
    }
    let mut out = json!({"reviewId":id,"pageId":note["pageId"],"slot":note["slot"],"message":message,"status":status});
    if status == "resolved" {
        let rev = required(note, "revision")?;
        if !slug(rev) || receipt(&note["receipt"]).is_none() {
            return Err(invalid("Missing resolution evidence"));
        }
        out["revision"] = rev.into();
        out["resolutionCurrent"] =
            (validation["status"] == "current" && note["receipt"] == validation["receipt"]).into();
    }
    Ok(out)
}

pub(super) fn read_projection(workspace: &Path, home: &Path, a: &Value) -> Result<Value> {
    if a["includeResolved"] != true
        || a.as_object().is_none_or(|map| {
            map.keys().any(|k| {
                !matches!(
                    k.as_str(),
                    "pageId" | "cursor" | "limit" | "includeResolved"
                )
            })
        })
    {
        return Err(invalid("A scoped desktop review request is required"));
    }
    let mut args = a.clone();
    args.as_object_mut().unwrap().remove("includeResolved");
    args::validate("review pull", &args)?;
    let page_id = required(&args, "pageId")?;
    workspace::local(workspace)?;
    workspace::local(home)?;
    let root = crate::projects::canonical(workspace)?;
    if home.try_exists()? && crate::projects::canonical(home)? == root {
        return Err(invalid("A separate data home is required"));
    }
    let id = crate::projects::identity(&root)?;
    let state = under(home, &format!("projects/{id}"))?;
    let lock = under(&state, "project.lock")?;
    // Read-lock an existing project. If no bucket exists, show the unverified
    // empty projection without creating a lock or registering the workspace.
    let _guard = if lock.try_exists()? {
        let file = fs::File::open(&lock)?;
        file.try_lock_shared()
            .map_err(|_| CommandError::new("CONFLICT", "Project is busy; retry"))?;
        Some(file)
    } else {
        None
    };
    if under(&state, "pending.json")?.try_exists()? {
        return Err(CommandError::new(
            "PENDING_RECOVERY",
            "Run explicit CLI recovery before reviewing this project",
        ));
    }
    let b = brief(&root)?;
    page(&b, page_id)?;
    let (notes, saved) = if state.try_exists()? {
        let meta = record(&state, "meta.json")?;
        if _guard.is_none() || meta["root"] != json!(root) || meta["id"] != id {
            return Err(invalid("Unverified project bucket"));
        }
        let notes = record(&state, "review-notes.json")?;
        if !notes.is_null() && !notes.is_array() {
            return Err(invalid("Invalid review queue"));
        }
        (notes, record(&state, "last-validation.json")?)
    } else {
        (Value::Null, Value::Null)
    };
    let evidence = validation(&root, &id, &b, &args, &saved)?;
    let rows = array(&notes)
        .iter()
        .filter(|n| n["pageId"] == page_id)
        .map(|n| item(n, &evidence))
        .collect::<Result<Vec<_>>>()?;
    let mut out = paginate(
        &args,
        &rows,
        &json!(["review-history", id, page_id, evidence]),
        10,
    )?;
    out["validation"] = evidence;
    Ok(out)
}
