use super::*;
use std::collections::HashSet;
mod scan;
#[cfg(test)]
mod tests;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    folder: bool,
    choice: Choice,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Approval {
    scope: Scope,
    project_id: Option<String>,
    review: String,
    approved: bool,
}

struct Batch {
    target: Target,
    review: String,
    created: Instant,
    entries: Vec<Pending>,
}

static PENDING_BATCH: Mutex<Option<Batch>> = Mutex::new(None);

impl Batch {
    fn check(&self, target: &Target, review: &str) -> Result<()> {
        if &self.target != target || self.review != review {
            return Err("INVALID_STAGE");
        }
        Ok(())
    }

    fn cancel(&mut self, mut discard: impl FnMut(&Pending) -> Result<()>) -> Result<()> {
        self.entries.retain(|item| discard(item).is_err());
        if self.entries.is_empty() {
            Ok(())
        } else {
            Err(FAILED)
        }
    }

    fn approve(&self, owner: isize) -> Result<()> {
        let global = self.target.scope == Scope::Global;
        let dest = self.target.root.join(if global {
            "user-registry"
        } else {
            ".ui-manager/overrides"
        });
        no_links(&dest)?;
        let ids = self
            .entries
            .iter()
            .filter(|item| item.status == "ready")
            .map(|item| item.id.as_str())
            .collect::<Vec<_>>();
        if ids.is_empty() || self.created.elapsed() > Duration::from_secs(1200) {
            return Err("INVALID_STAGE");
        }
        if !picker::approve_import(owner, &dest, &ids.join("\n"), global) {
            return Err(CANCELLED);
        }
        if !global
            && commands::inspect_project(&self.target.root).map_err(error)?["revision"]
                != self.target.revision
        {
            return Err("STALE_REVISION");
        }
        if self.created.elapsed() > Duration::from_secs(1200) {
            return Err("INVALID_STAGE");
        }
        Ok(())
    }

    fn commit(
        &mut self,
        publish: impl Fn(&Pending) -> Result<Value>,
        discard: impl Fn(&Pending) -> Result<()>,
    ) -> Value {
        let mut added = Vec::new();
        let mut failed = Vec::new();
        let mut warning = false;
        for entry in self
            .entries
            .iter_mut()
            .filter(|item| item.status == "ready")
        {
            let result = entry
                .check(&self.target, &self.review)
                .and_then(|_| publish(entry));
            if let Ok(v) = result
                && v["status"] == "committed"
                && v["id"] == entry.id
            {
                added.push(entry.id.clone());
                warning |= v["cleanupWarning"] == true;
                entry.status = published_status(&v).into();
            } else {
                failed.push(entry.id.clone());
            }
        }
        self.entries.retain(|item| item.status != "committed");
        warning |= self.cancel(discard).is_err();
        json!({"scope":self.target.scope,"added":added,"failed":failed,
            "cleanup":!warning,"cleanupWarning":warning})
    }
}

fn published_status(receipt: &Value) -> &'static str {
    if receipt["stageCleanupPending"] == true {
        "cleanup"
    } else {
        "committed"
    }
}

fn drain(batch: &mut Option<Batch>) -> Vec<Pending> {
    batch.take().map(|b| b.entries).unwrap_or_default()
}

pub(super) fn clear(single: &mut Option<Pending>) -> Result<()> {
    retire(single.take());
    let mut lock = PENDING_BATCH.try_lock().map_err(|_| FAILED)?;
    if lock.is_some() {
        retire(drain(&mut lock));
    }
    Ok(())
}

fn stage_one(
    batch: &mut Batch,
    path: &Path,
    args: &Value,
    total: &mut u64,
    ids: &mut HashSet<String>,
) -> Result<Value> {
    let before = *total;
    let path = scan::input(path, batch.target.scope, total)?;
    let preview = batch.target.call("stage", args, Some(&path))?;
    let mut slot = None;
    let row = record_preview(
        batch.target.clone(),
        &mut slot,
        preview,
        "",
        None,
        batch.review.clone(),
    )?;
    let mut item = slot.ok_or(FAILED)?;
    // A file can grow between the directory scan and the bounded read.
    if row["bytes"].as_u64() != Some(*total - before) {
        item.status = "skipped".into();
    } else if item.status == "ready" && !ids.insert(format!("{}:{}", row["kind"], item.id)) {
        item.status = "conflict".into();
    }
    let summary =
        json!({"id":item.id,"status":item.status,"kind":row["kind"],"digest":row["digest"]});
    batch.entries.push(item);
    Ok(summary)
}

fn prepare(target: Target, files: scan::Scan, mut args: Value, prefix: &str) -> Result<Value> {
    let mut lock = PENDING_BATCH.lock().map_err(|_| FAILED)?;
    retire(drain(&mut lock));
    let mut batch = Batch {
        target,
        review: fresh_review()?,
        created: Instant::now(),
        entries: vec![],
    };
    let mut names = HashSet::new();
    let mut ids = HashSet::new();
    let mut total = 0;
    let mut rows = vec![];
    for path in files.paths {
        args["name"] = json!(scan::slug(&path, prefix, &mut names));
        let mut row = stage_one(&mut batch, &path, &args, &mut total, &mut ids).unwrap_or_else(
            |_| json!({"id":args["name"],"status":"skipped","kind":"—","digest":null}),
        );
        let leaf = path
            .file_name()
            .and_then(|s| s.to_str())
            .filter(|s| safe(s))
            .unwrap_or("—");
        row["name"] = args["name"].clone();
        row["fileName"] = json!(leaf);
        rows.push(row);
    }
    let preview = json!({"review":batch.review,"scope":batch.target.scope,"items":rows,"truncated":files.truncated});
    *lock = Some(batch);
    Ok(preview)
}

#[tauri::command]
pub async fn intake_choose_batch<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let Selection { mut choice, folder } = parse(&window, &request)?;
    let prefix = std::mem::take(&mut choice.name);
    choice.name = if prefix.is_empty() {
        "asset".into()
    } else {
        prefix.clone()
    };
    let args = choice.args()?;
    let owner = picker::owner(&window)?;
    scoped("intake stage".into(), move |selected| {
        let target = native(
            choice.scope,
            choice.project_id.as_deref(),
            selected.as_ref(),
        )?;
        let files = std::thread::spawn(move || scan::Scan::pick(owner, choice.scope, folder))
            .join()
            .map_err(|_| FAILED)??;
        match files {
            Some(files) => prepare(target, files, args, &prefix),
            None => Ok(Value::Null),
        }
    })
    .await
}

#[tauri::command]
pub async fn intake_commit_batch<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Approval = parse(&window, &request)?;
    if !data.approved {
        return Err("RIGHTS_REQUIRED");
    }
    let owner = picker::owner(&window)?;
    scoped("intake commit".into(), move |selected| {
        let target = native(data.scope, data.project_id.as_deref(), selected.as_ref())?;
        let mut lock = PENDING_BATCH.lock().map_err(|_| FAILED)?;
        let batch = lock.as_mut().ok_or("INVALID_STAGE")?;
        batch.check(&target, &data.review)?;
        batch.approve(owner)?;
        let result = batch.commit(
            |entry| target.call("commit", &entry.args(), None),
            Pending::cancel,
        );
        retire(drain(&mut lock));
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn intake_cancel_batch<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Request = parse(&window, &request)?;
    scoped("intake cancel".into(), move |_| {
        retire([]);
        let mut lock = PENDING_BATCH.lock().map_err(|_| FAILED)?;
        let batch = lock.as_mut().ok_or("INVALID_STAGE")?;
        if batch.target.scope != data.scope
            || batch.target.session != data.project_id
            || batch.review != data.review
        {
            return Err("INVALID_STAGE");
        }
        batch.cancel(Pending::cancel)?;
        *lock = None;
        Ok(json!({"status":"cancelled"}))
    })
    .await
}
