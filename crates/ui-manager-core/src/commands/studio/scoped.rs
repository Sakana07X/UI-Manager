use super::*;
#[derive(PartialEq)]
pub(super) struct PageCommit {
    pub(super) id: String,
    layout: Vec<u8>,
    manifest: Vec<u8>,
    prior: Value,
    inventory: String,
}

type Contract = BTreeMap<(String, String), Value>;
fn add_row(out: &mut Contract, region: &str, row: &Value) -> Option<()> {
    only(row, ROW_KEYS).ok()?;
    for block in row["blocks"].as_array()? {
        let key = (region.to_owned(), block["id"].as_str()?.to_owned());
        let mut value = block.clone();
        value.as_object_mut()?.remove("span");
        if out.insert(key, value).is_some() {
            return None;
        }
    }
    Some(())
}
// Reordering existing rows and adjusting their widths are the only scoped
// edits. Compare the complete non-geometry contract of each named slot.
fn slot_contract(page: &Value) -> Option<Contract> {
    let mut out = BTreeMap::new();
    for (region, rows) in page["regions"].as_object()? {
        for row in rows.as_array()? {
            add_row(&mut out, region, row)?;
        }
    }
    Some(out)
}
fn one_page<'a>(old: &'a Value, new: &Value, pending: &Value) -> Option<&'a str> {
    let before = old["pages"].as_array()?;
    let after = new["pages"].as_array()?;
    if before.len() != after.len() {
        return None;
    }
    let mut edits = before
        .iter()
        .zip(after)
        .enumerate()
        .filter(|(_, (a, b))| a != b);
    let (index, (page, edited)) = edits.next()?;
    if edits.next().is_some()
        || page["bindingPending"] != true
        || pending.as_array()?.contains(&page["view"])
    {
        return None;
    }
    let mut allowed = old.clone();
    allowed["pages"][index]["regions"] = edited["regions"].clone();
    if allowed != *new || slot_contract(page)? != slot_contract(edited)? {
        return None;
    }
    page["id"].as_str()
}

pub(super) fn blocked_pages(brief: &Value, pending: &Value) -> Vec<Value> {
    array(&brief["pages"])
        .iter()
        .filter(|page| page["bindingPending"] == true && array(pending).contains(&page["view"]))
        .map(|page| page["view"].clone())
        .collect()
}

fn round_trip(
    store: &Store,
    root: &Path,
    b: &Value,
    build: &Value,
    file: &str,
    original: &[u8],
) -> Result<bool> {
    let marker = ".ui-manager/generated.json";
    save(&root.join(".ui-manager.json"), b)?;
    let reverse = bridge::vue(root, "build", None)?;
    Ok(reverse["changed"] == build["changed"]
        && reverse["pending"] == build["pending"]
        && workspace::bounded(root, marker, 2_000_000)? == original
        && workspace::bounded(root, file, 2_000_000)?
            == workspace::bounded(&store.root, file, 2_000_000)?)
}
fn compatible(original: &[u8], manifest: &Value, name: &str) -> Result<bool> {
    let mut baseline: Value = serde_json::from_slice(original)?;
    if baseline[name] == manifest[name] {
        return Ok(false);
    }
    baseline[name] = manifest[name].clone();
    Ok(baseline == *manifest)
}
// Never call the project writer with a partial file map. The trusted target
// compiles both directions in scratch. A healthy baseline must round-trip
// exactly and only the selected layout may change in either complete plan.
pub(super) fn page_plan(
    store: &Store,
    root: &Path,
    b: &Value,
    next: &Value,
    build: &Value,
    manifest: &Value,
) -> Result<Option<PageCommit>> {
    let Some(id) = one_page(b, next, &build["pending"]) else {
        return Ok(None);
    };
    let name = format!("{id}.layout.vue");
    let file = format!("src/ui-gen/{name}");
    let expected = json!([file]);
    if build["changed"] != expected
        || !crate::workspace_checks::layouts_healthy(&store.root, b)
        || !crate::workspace_checks::layouts_healthy(root, next)
    {
        return Ok(None);
    }
    let marker = ".ui-manager/generated.json";
    let original = workspace::bounded(&store.root, marker, 2_000_000)?;
    if !compatible(&original, manifest, &name)? {
        return Ok(None);
    }
    let layout = workspace::bounded(root, &file, 2_000_000)?;
    let proposed = workspace::bounded(root, marker, 2_000_000)?;
    if !store.accepts_page(id, next, &layout, &proposed)
        || !round_trip(store, root, b, build, &file, &original)?
    {
        return Ok(None);
    }
    Ok(Some(PageCommit {
        id: id.to_owned(),
        layout,
        manifest: proposed,
        prior: verify::snapshot(store, b, &json!({}))?,
        inventory: workspace::inventory(&store.root)?,
    }))
}

impl PageCommit {
    pub(super) fn stamp(&self) -> String {
        sha(json!([
            self.id,
            sha(&self.layout),
            sha(&self.manifest),
            self.prior["snapshot"],
            self.inventory
        ])
        .to_string())
    }

    fn cache(&self, store: &Store, next: &Value, pending: &Value, committed: &[u8]) -> Result<()> {
        let mut expected = self.prior.clone();
        expected["files"][".ui-manager.json"] = sha(committed).into();
        expected["files"][".ui-manager/generated.json"] = sha(&self.manifest).into();
        expected["outputs"][format!("src/ui-gen/{}.layout.vue", self.id)] =
            sha(&self.layout).into();
        let fingerprint = workspace::binding_fingerprint(&store.root)?;
        let actual = verify::snapshot(store, next, &json!({}))?;
        if actual["files"] != expected["files"]
            || actual["outputs"] != expected["outputs"]
            || self.inventory != workspace::inventory(&store.root)?
            || fingerprint != workspace::binding_fingerprint(&store.root)?
        {
            return Err(stale());
        }
        workspace::cache_bindings(store, &fingerprint, pending)
    }

    pub(super) fn commit(
        &self,
        store: &Store,
        b: &Value,
        payload: &Value,
        items: &[Value],
        undo: bool,
        checked: &Preview,
    ) -> Result<()> {
        let review = required(payload, "review")?;
        let mut drift = false;
        let committed = store.save_page(
            &self.id,
            &checked.brief,
            &self.layout,
            &self.manifest,
            undo,
            || {
                // Recompile in scratch while the scoped writer holds the lock;
                // the staged transaction must exactly match the reviewed plan.
                let valid = preview(store, b, payload, items, undo).is_ok_and(|again| {
                    again.report["review"] == review && again.scoped.as_ref() == Some(self)
                });
                if !valid {
                    drift = true;
                    return Err(std::io::Error::other("Page review changed"));
                }
                Ok(())
            },
        );
        if drift {
            return Err(stale());
        }
        let committed = committed?;
        // A cache error cannot undo a committed edit.
        let pending = &checked.report["pending"];
        let _ = self.cache(store, &checked.brief, pending, &committed);
        Ok(())
    }
}

#[test]
fn tracks_survive_studio_and_preserve_scoped_slot_contract() {
    let mut brief = crate::registry::orders();
    brief["pages"][0]["bindingPending"] = true.into();
    let mut draft = editable(&brief);
    draft["pages"][0]["regions"]["main"][1]["columns"] = json!(["240px", "1fr", "300px"]);
    let assets = crate::registry::fixture();
    let next = candidate(&brief, &draft, &assets).unwrap();
    assert_eq!(editable(&next), draft);
    assert_eq!(one_page(&brief, &next, &json!([])), Some("orders-list"));
    draft["pages"][0]["regions"]["main"][1]["columns"] = json!(["1fr;"]);
    assert!(candidate(&brief, &draft, &assets).is_err());
}
