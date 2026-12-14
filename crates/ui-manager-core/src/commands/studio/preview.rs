use super::*;
use scoped::{PageCommit, page_plan};
pub(super) struct Preview {
    pub(super) scoped: Option<PageCommit>,
    pub(super) brief: Value,
    pub(super) lock: Value,
    pub(super) report: Value,
}

fn plan(
    store: &Store,
    b: &Value,
    payload: &Value,
    items: &[Value],
    undo: bool,
) -> Result<(Value, Option<Value>)> {
    Ok(if undo {
        let (previous, lock, _) = store
            .preview_undo()?
            .ok_or_else(|| invalid("Nothing to undo"))?;
        // Never restore a different target through the studio.
        if previous["target"] != "vue3" || previous["schemaVersion"] != 1 {
            return Err(invalid("Unsupported history target"));
        }
        (previous, Some(lock))
    } else {
        (candidate(b, &payload["draft"], items)?, None)
    })
}
fn copy_sources(store: &Store, b: &Value, root: &Path) -> Result<()> {
    let mut paths = vec![".ui-manager/lock.json".to_string()];
    if under(&store.root, ".ui-manager/generated.json")?.try_exists()? {
        paths.push(".ui-manager/generated.json".to_string());
    }
    collect(&store.root, "src", &mut paths)?;
    if workspace::outside_views(&store.root, b, &mut paths)? {
        paths.push("package.json".into());
    }
    collect(&store.root, ".ui-manager/overrides", &mut paths)?;
    let mut bytes = 0;
    for relative in paths {
        if !relative.starts_with("src/ui-gen/")
            && relative.starts_with("src/")
            && !relative.ends_with(".vue")
        {
            continue;
        }
        let src = under(&store.root, &relative)?;
        let dst = under(root, &relative)?;
        bytes += fs::metadata(&src)?.len();
        if bytes > 32 * 1024 * 1024 {
            return Err(invalid("Studio preview source limit exceeded"));
        }
        fs::create_dir_all(dst.parent().unwrap())?;
        fs::copy(src, dst)?;
    }
    Ok(())
}
fn lock_inputs(root: &Path, next: &Value, prior_lock: Option<Value>) -> Result<(Value, bool)> {
    let undo = prior_lock.is_some();
    let prior = read(&root.join(".ui-manager/lock.json"))?;
    save(&root.join(".ui-manager.json"), next)?;
    if let Some(lock) = &prior_lock {
        save(&root.join(".ui-manager/lock.json"), lock)?;
    }
    let lock = bridge::vue(root, "snapshot", None)?;
    if prior_lock.is_some_and(|old| old != lock) {
        return Err(invalid("Archived asset revisions unavailable"));
    }
    // Updating the selected palette is intentional. Silently refreshing an
    // unrelated, already pinned dependency is never a layout edit.
    if !undo {
        check_revisions(&lock, &prior)?;
    }
    save(&root.join(".ui-manager/lock.json"), &lock)?;
    let changed = prior != lock;
    Ok((lock, changed))
}
fn check_revisions(lock: &Value, prior: &Value) -> Result<()> {
    for entry in array(&lock["assets"]) {
        if array(&prior["assets"])
            .iter()
            .any(|old| old["path"] == entry["path"] && old != entry)
        {
            return Err(invalid(
                "Asset revision changed; review the project lock independently",
            ));
        }
    }
    Ok(())
}
fn changes(b: &Value, next: &Value) -> Vec<Value> {
    let before = editable(b);
    let after = editable(next);
    let mut changes = vec![];
    for (key, value) in after.as_object().unwrap() {
        if key != "pages" && before[key] != *value {
            changes.push(json!({"key":key,"before":before[key],"after":value}));
        }
    }
    let pages: BTreeMap<_, _> = array(&before["pages"])
        .iter()
        .chain(array(&after["pages"]))
        .map(|page| (page["id"].as_str().unwrap_or_default(), page))
        .collect();
    for (key, _) in pages {
        let old = array(&before["pages"])
            .iter()
            .find(|page| page["id"] == key);
        let updated = array(&after["pages"]).iter().find(|page| page["id"] == key);
        if old != updated {
            changes.push(json!({"key":key,"before":old,"after":updated}));
        }
    }
    changes
}
pub(super) fn preview(
    store: &Store,
    b: &Value,
    payload: &Value,
    items: &[Value],
    undo: bool,
) -> Result<Preview> {
    let (next, prior_lock) = plan(store, b, payload, items, undo)?;
    let base = required(payload, "base")?;
    let tmp = tempfile::Builder::new()
        .prefix("studio-")
        .tempdir_in(&store.state)?;
    let root = tmp.path();
    copy_sources(store, b, root)?;
    let (lock, lock_changed) = lock_inputs(root, &next, prior_lock)?;
    let build = bridge::vue(root, "build", None)?;
    let manifest = read(&root.join(".ui-manager/generated.json"))?;
    let tokens = fs::read_to_string(root.join("src/ui-gen/tokens.css"))?;
    let changes = changes(b, &next);
    let blockers = blocked_pages(&next, &build["pending"]);
    let scoped = if !lock_changed && !blockers.is_empty() && changes.len() == 1 {
        page_plan(store, root, b, &next, &build, &manifest)?
    } else {
        None
    };
    if base != revision(store, b)? {
        return Err(stale());
    }
    let kind = if undo { "undo" } else { "apply" };
    let mut result = Preview {
        scoped,
        brief: next,
        lock,
        report: json!({"kind":kind,"base":base,"changes":changes,"blockingPending":blockers,
"outputs":build["changed"],"pending":build["pending"],"lockChanged":lock_changed,"tokens":tokens}),
    };
    result.stamp(store, &manifest);
    Ok(result)
}
impl Preview {
    fn stamp(&mut self, store: &Store, manifest: &Value) {
        let report = &mut self.report;
        let scope = if let Some(page) = &self.scoped {
            report["pageId"] = page.id.clone().into();
            report["blockingPending"] = json!([]);
            "page"
        } else {
            "project"
        };
        report["scope"] = scope.into();
        let stamp = self.scoped.as_ref().map(PageCommit::stamp);
        report["review"] = sha(json!([
            store.id,
            report["base"],
            report["kind"],
            self.brief,
            self.lock,
            manifest,
            report["pending"],
            scope,
            stamp
        ])
        .to_string())
        .into();
    }
}
