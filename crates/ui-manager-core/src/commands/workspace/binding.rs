//! Read-only preparation for desktop binding. No filesystem path, source or
//! patch may be supplied by IPC. Only the native host sees these structures.
use super::*;

const SOURCE_LIMIT: u64 = 256 * 1024;
const CHUNK: usize = 7 * 1024 * 1024;

/// Not serializable: the desktop projects only selected changed lines or a
/// summary, never full source. A patch is always re-derived on confirmation.
pub struct BindingCandidate {
    pub id: String,
    pub view: String,
    pub source: String,
    pub proof: String,
    pub reason: String,
    pub edits: Value,
}

impl BindingCandidate {
    fn blocked(id: &str, view: &str, reason: &str) -> Self {
        Self {
            id: id.to_owned(),
            view: view.to_owned(),
            source: String::new(),
            proof: String::new(),
            reason: reason.to_owned(),
            edits: json!([]),
        }
    }
}

fn execute(batch: &mut Vec<Value>, results: &mut [BindingCandidate]) -> Result<()> {
    if batch.is_empty() {
        return Ok(());
    }
    let inputs = Value::Array(std::mem::take(batch));
    let output = bridge::binding_plan(&inputs)?;
    if array(&output).len() != array(&inputs).len() {
        return Err(invalid("Unexpected compiler response"));
    }
    for (input, row) in array(&inputs).iter().zip(array(&output)) {
        let id = required(&input["page"], "id")?;
        let target = results.iter_mut().find(|p| p.id == id).ok_or_else(stale)?;
        let reason = required(row, "reason")?;
        if !matches!(
            reason,
            "ok" | "bound"
                | "unsupported"
                | "syntax"
                | "layout-missing"
                | "layout-mismatch"
                | "conflict"
                | "oversize"
        ) || !row["edits"].is_array()
            || (reason == "ok" && array(&row["edits"]).len() != 3)
            || (reason != "ok" && !array(&row["edits"]).is_empty())
        {
            return Err(invalid("Invalid binding response"));
        }
        target.reason = reason.to_owned();
        target.edits = row["edits"].clone();
    }
    Ok(())
}

pub fn is_binding_view(view: &str) -> bool {
    vue_view(view)
        && (!view.starts_with("src/")
            || view.starts_with("src/views/")
            || view.starts_with("src/pages/")
            || view == "src/App.vue")
}

/// Empty ids is inventory only. A previous original, reconstructed by the
/// native host for undo, must pass the same parser as a brand-new insertion.
pub fn desktop_binding_candidates(
    workspace: &Path,
    ids: &[String],
    originals: &BTreeMap<String, String>,
) -> Result<Vec<BindingCandidate>> {
    let root = selected(workspace)?;
    let project = managed(&root)?;
    if project["readOnly"] == true {
        return Err(removed());
    }
    let brief: Value = serde_json::from_slice(&bounded(&root, BRIEF, 1024 * 1024)?)?;
    let pages = array(&brief["pages"]);
    let chosen = if ids.is_empty() {
        if !originals.is_empty() {
            return Err(invalid("Inventory has no prior source"));
        }
        pages.iter().collect::<Vec<_>>()
    } else {
        if ids.len() > 5
            || ids.iter().collect::<BTreeSet<_>>().len() != ids.len()
            || originals.keys().any(|k| !ids.contains(k))
        {
            return Err(invalid("Choose one to five unique page IDs"));
        }
        ids.iter()
            .map(|id| page(&brief, id))
            .collect::<Result<Vec<_>>>()?
    };
    let raw = bounded(&root, "package.json", 1024 * 1024)?;
    let manifest: Value = serde_json::from_slice(&raw)?;
    entries::framework(&manifest)?;
    let manifest_hash = sha(&raw);
    let mut results = Vec::new();
    let mut chunk = Vec::new();
    let mut size = 0;
    let mut total = 0;
    for current in chosen {
        let id = required(current, "id")?;
        let view = required(current, "view")?;
        if current["bindingPending"] != true || !is_binding_view(view) {
            results.push(BindingCandidate::blocked(id, view, "unsupported"));
            continue;
        }
        let len = fs::symlink_metadata(under(&root, view)?)?.len();
        if len > SOURCE_LIMIT || total + len > 32 * 1024 * 1024 {
            results.push(BindingCandidate::blocked(id, view, "oversize"));
            continue;
        }
        total += len;
        // Same bounded canonical view, generated file and manifest evidence
        // as the standalone binding check. Never evaluate application code.
        let mut data = binding_inputs(&root, id)?;
        if &data["page"] != current {
            return Err(stale());
        }
        let source = required(&data, "input")?.to_owned();
        if source.len() as u64 > SOURCE_LIMIT {
            return Err(stale());
        }
        if let Some(original) = originals.get(id) {
            if original.len() as u64 > SOURCE_LIMIT {
                return Err(invalid("Invalid previous source"));
            }
            data["input"] = Value::String(original.clone());
        }
        let bytes = serde_json::to_vec(&data)?.len() + 1;
        if bytes > CHUNK {
            results.push(BindingCandidate::blocked(id, view, "oversize"));
            continue;
        }
        if size + bytes > CHUNK {
            execute(&mut chunk, &mut results)?;
            size = 0;
        }
        let proof = sha(json!([
            project["revision"],
            manifest_hash,
            data["record"],
            data["output"],
            view,
            id
        ])
        .to_string());
        results.push(BindingCandidate {
            id: id.to_owned(),
            view: view.to_owned(),
            source,
            proof,
            reason: "conflict".to_owned(),
            edits: json!([]),
        });
        chunk.push(data);
        size += bytes;
    }
    execute(&mut chunk, &mut results)?;
    if project["revision"] != managed(&root)?["revision"]
        || manifest_hash != sha(bounded(&root, "package.json", 1024 * 1024)?)
    {
        return Err(stale());
    }
    Ok(results)
}
