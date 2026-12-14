//! The host selects a workspace. The renderer can only submit layout data:
//! no file destinations, subprocess arguments, source text or project policies.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

fn only(value: &Value, keys: &[&str]) -> Result<()> {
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
    if let Some(parent) = page.get("parentPageId") {
        copy["parentPageId"] = parent.clone()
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
            "palettes" => entry["modes"] = asset["modes"].clone(),
            "transitions" => {
                for k in ["enter", "leave"] {
                    entry[k] = asset[k].clone()
                }
            }
            _ => {}
        }
        out[key].as_array_mut().unwrap().push(entry)
    }
    out
}

fn check_block(
    block: &Value,
    components: &BTreeSet<&str>,
    overlay: bool,
    existing: Option<&Value>,
) -> Result<()> {
    if overlay {
        only(block, &["id", "component"])?
    } else {
        only(
            block,
            &[
                "id",
                "span",
                "component",
                "interactions",
                "mobileFallback",
                "icon",
            ],
        )?;
    }
    if let Some(component) = block.get("component")
        && !components.contains(id(component)?)
        && !existing.is_some_and(|old| old.get("component") == Some(component))
    {
        return Err(invalid("Unknown component"));
    }
    if let Some(fallback) = block.get("mobileFallback") {
        id(fallback)?;
    }
    if let Some(actions) = block.get("interactions") {
        let list = array(actions);
        if !(1..=3).contains(&list.len()) {
            return Err(invalid("Expected one to three interactions"));
        }
        for action in list {
            only(action, &["trigger", "target", "params", "feedback"])?;
            id(&action["trigger"])?;
            if let Some(feedback) = action.get("feedback") {
                id(feedback)?;
            }
            if let Some(params) = action.get("params") {
                for (key, v) in params
                    .as_object()
                    .ok_or_else(|| invalid("Expected parameters"))?
                {
                    if !slug(key)
                        || !v.as_str().is_some_and(|v| {
                            !v.is_empty()
                                && v.len() <= 96
                                && v.bytes()
                                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                        })
                    {
                        return Err(invalid("Invalid route parameter"));
                    }
                }
            }
        }
    }
    Ok(())
}

fn candidate(b: &Value, d: &Value, items: &[Value]) -> Result<Value> {
    only(
        d,
        &[
            "pages",
            "palette",
            "typography",
            "density",
            "motion",
            "iconPack",
            "stroke",
            "transition",
        ],
    )?;
    let mut next = b.clone();
    for (field, kind) in [
        ("palette", "palette"),
        ("iconPack", "icon"),
        ("transition", "transition"),
    ] {
        let value = id(&d[field])?;
        if !matches!(
            (kind, value),
            ("palette", "runtime-neutral") | ("transition", "none")
        ) {
            crate::registry::find(items, kind, value).map_err(invalid)?;
        }
    }
    for (field, allowed) in [
        (
            "typography",
            ["tool-compact", "app-balanced", "editorial-spacious"],
        ),
        ("density", ["compact", "comfortable", "spacious"]),
        ("motion", ["none", "subtle", "expressive"]),
    ] {
        if !allowed.contains(&required(d, field)?) {
            return Err(invalid("Unsupported design setting"));
        }
    }
    if !d["stroke"]
        .as_f64()
        .is_some_and(|n| (0.5..=4.0).contains(&n))
    {
        return Err(invalid("Invalid icon stroke"));
    }
    next["palette"]["preset"] = d["palette"].clone();
    next["icons"]["pack"] = d["iconPack"].clone();
    next["icons"]["strokeWidth"] = d["stroke"].clone();
    next["routeTransitions"]["defaults"]["sibling"] = d["transition"].clone();
    for (source, dest) in [
        ("density", "density"),
        ("typography", "typographyScale"),
        ("motion", "motionLevel"),
    ] {
        next[dest] = d[source].clone();
    }
    let components: BTreeSet<_> = items
        .iter()
        .filter(|v| v["kind"] == "component")
        .filter_map(|v| v["id"].as_str())
        .collect();
    let existing = array(&b["pages"]);
    let proposed = array(&d["pages"]);
    if proposed.len() < existing.len() || proposed.len() > 100 {
        return Err(invalid("Invalid page count"));
    }
    let mut pages = Vec::new();
    for (index, page) in proposed.iter().enumerate() {
        only(
            page,
            &["id", "title", "regions", "overlays", "parentPageId"],
        )?;
        let key = id(&page["id"])?;
        let mut target = if let Some(old) = existing.get(index) {
            if old["id"] != key
                || old["title"] != page["title"]
                || old["parentPageId"] != page["parentPageId"]
            {
                return Err(invalid("Existing page identity is immutable"));
            }
            old.clone()
        } else {
            let title = required(page, "title")?;
            if title.trim().is_empty()
                || title.len() > 200
                || title.contains(['<', '>', '{', '}'])
                || title.chars().any(char::is_control)
            {
                return Err(invalid("Invalid page title"));
            }
            let mut added = json!({"id":key,"title":title,"view":format!("src/views/{key}.vue"),
                "route":format!("/{key}"),"shellMode":"default"});
            if let Some(parent) = page.get("parentPageId") {
                added["parentPageId"] = id(parent)?.into()
            }
            added
        };
        // Retired component labels may only survive on the same original slot.
        for (region, rows) in page["regions"]
            .as_object()
            .ok_or_else(|| invalid("No page regions"))?
        {
            for row in array(rows) {
                only(row, &["grid", "tabletGrid", "mobileGrid", "blocks"])?;
                for block in array(&row["blocks"]) {
                    let old = array(&target["regions"][region])
                        .iter()
                        .flat_map(|row| array(&row["blocks"]))
                        .find(|old| old["id"] == block["id"]);
                    check_block(block, &components, false, old)?;
                }
            }
        }
        let overlays = page["overlays"]
            .as_array()
            .ok_or_else(|| invalid("Invalid overlay list"))?;
        for block in overlays {
            let old = array(&target["overlays"])
                .iter()
                .find(|old| old["id"] == block["id"]);
            check_block(block, &components, true, old)?;
        }
        target["regions"] = page["regions"].clone();
        target["overlays"] = page["overlays"].clone();
        pages.push(target);
    }
    crate::compose::validate_pages(&pages, &next["routeTransitions"]).map_err(invalid)?;
    next["pages"] = pages.into();
    Ok(next)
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

// A local draft may keep a single choice made from the saved project. Keep
// references outside the editable model, preview proof and generated project.
// Resolve only reviewed IDs at their original revision, never supplied text.
fn validate_evidence(draft: &Value, trace: &Value) -> Result<()> {
    only(trace, &["pageId", "basis", "related", "layoutId"])?;
    let page = required(trace, "pageId")?;
    let basis = array(&trace["basis"]);
    let related = array(&trace["related"]);
    if !(4..=5).contains(&basis.len())
        || !trace["related"].is_array()
        || related.len() > 4
        || !array(&draft["pages"]).iter().any(|p| p["id"] == page)
        || basis[1]["id"] != "uupm-ux-36"
        || basis[2]["id"] != "mwg-contrast-color"
        || basis[3]["id"] != "uupm-ux-65"
    {
        return Err(invalid("Invalid draft evidence"));
    }
    let data = details::catalog()?;
    if let Some(layout) = trace.get("layoutId")
        && (!related.iter().any(|item| item["id"] == *layout)
            || !array(&data["entries"]).iter().any(|item| {
                item["id"] == *layout && item["kind"] == "layout" && item["sections"].is_array()
            }))
    {
        return Err(invalid("Missing or invalid draft layout source"));
    }
    let mut seen = BTreeSet::new();
    for (i, citation) in basis.iter().chain(related).enumerate() {
        only(citation, &["id", "ref"])?;
        let key = required(citation, "id")?;
        let reference = required(citation, "ref")?;
        let entry = array(&data["entries"])
            .iter()
            .find(|item| item["id"] == key)
            .ok_or_else(|| invalid("Unknown draft reference"))?;
        let source = array(&data["sources"])
            .iter()
            .find(|item| item["id"] == entry["sourceId"])
            .ok_or_else(|| invalid("Unknown draft source"))?;
        if source["ref"] != reference
            || !seen.insert(key)
            || (i == 0 && (entry["kind"] != "scenario" || entry["sourceId"] != "ui-ux-pro-max"))
            || (i == 4 && basis.len() == 5 && entry["kind"] != "guide")
            || (i >= basis.len() && !array(&entry["appliesTo"]).contains(&basis[0]["id"]))
        {
            return Err(invalid("Invalid or stale draft reference"));
        }
    }
    Ok(())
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

#[derive(PartialEq)]
struct PageCommit {
    id: String,
    layout: Vec<u8>,
    manifest: Vec<u8>,
    prior: Value,
    inventory: String,
}

// Reordering existing rows and adjusting their widths are the only scoped
// edits. Compare the complete non-geometry contract of each named slot.
fn slot_contract(page: &Value) -> Option<BTreeMap<(String, String), Value>> {
    let mut out = BTreeMap::new();
    for (region, rows) in page["regions"].as_object()? {
        for row in rows.as_array()? {
            if row
                .as_object()?
                .keys()
                .any(|k| !matches!(k.as_str(), "grid" | "tabletGrid" | "mobileGrid" | "blocks"))
            {
                return None;
            }
            for block in row["blocks"].as_array()? {
                let key = (region.clone(), block["id"].as_str()?.to_owned());
                let mut value = block.clone();
                value.as_object_mut()?.remove("span");
                if out.insert(key, value).is_some() {
                    return None;
                }
            }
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

fn blocked_pages(brief: &Value, pending: &Value) -> Vec<Value> {
    array(&brief["pages"])
        .iter()
        .filter(|page| page["bindingPending"] == true && array(pending).contains(&page["view"]))
        .map(|page| page["view"].clone())
        .collect()
}

// Never call the project writer with a partial file map. The trusted target
// compiles both directions in scratch. A healthy baseline must round-trip
// exactly and only the selected layout may change in either complete plan.
fn page_plan(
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
    let mut baseline: Value = serde_json::from_slice(&original)?;
    if baseline[&name] == manifest[&name] {
        return Ok(None);
    }
    baseline[&name] = manifest[&name].clone();
    if baseline != *manifest {
        return Ok(None);
    }
    let layout = workspace::bounded(root, &file, 2_000_000)?;
    let proposed = workspace::bounded(root, marker, 2_000_000)?;
    if !store.accepts_page(id, next, &layout, &proposed) {
        return Ok(None);
    }
    save(&root.join(".ui-manager.json"), b)?;
    let reverse = bridge::vue(root, "build", None)?;
    if reverse["changed"] != expected
        || reverse["pending"] != build["pending"]
        || workspace::bounded(root, marker, 2_000_000)? != original
        || workspace::bounded(root, &file, 2_000_000)?
            != workspace::bounded(&store.root, &file, 2_000_000)?
    {
        return Ok(None);
    }
    let prior = verify::snapshot(store, b, &json!({}))?;
    let inventory = workspace::inventory(&store.root)?;
    Ok(Some(PageCommit {
        id: id.to_owned(),
        layout,
        manifest: proposed,
        prior,
        inventory,
    }))
}

impl PageCommit {
    fn stamp(&self) -> String {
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
}

struct Preview {
    scoped: Option<PageCommit>,
    brief: Value,
    lock: Value,
    report: Value,
}

fn preview(
    store: &Store,
    b: &Value,
    payload: &Value,
    items: &[Value],
    undo: bool,
) -> Result<Preview> {
    let (next, prior_lock) = if undo {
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
    };
    let base = required(payload, "base")?;
    let tmp = tempfile::Builder::new()
        .prefix("studio-")
        .tempdir_in(&store.state)?;
    let root = tmp.path();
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
    let prior = read(&root.join(".ui-manager/lock.json"))?;
    save(&root.join(".ui-manager.json"), &next)?;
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
    }
    save(&root.join(".ui-manager/lock.json"), &lock)?;
    let build = bridge::vue(root, "build", None)?;
    let manifest = read(&root.join(".ui-manager/generated.json"))?;
    let tokens = fs::read_to_string(root.join("src/ui-gen/tokens.css"))?;
    let before = editable(b);
    let after = editable(&next);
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
    let mut blockers = blocked_pages(&next, &build["pending"]);
    let scoped = if prior == lock && !blockers.is_empty() && changes.len() == 1 {
        page_plan(store, root, b, &next, &build, &manifest)?
    } else {
        None
    };
    if base != revision(store, b)? {
        return Err(stale());
    }
    let kind = if undo { "undo" } else { "apply" };
    let scope = if scoped.is_some() {
        blockers.clear();
        "page"
    } else {
        "project"
    };
    let stamp = scoped.as_ref().map(PageCommit::stamp);
    let review = sha(json!([
        store.id,
        base,
        kind,
        next,
        lock,
        manifest,
        build["pending"],
        scope,
        stamp
    ])
    .to_string());
    let mut report = json!({"kind":kind,"review":review,"base":base,"changes":changes,"scope":scope,"blockingPending":blockers,
        "outputs":build["changed"],"pending":build["pending"],"lockChanged":prior!=lock,"tokens":tokens});
    if let Some(page) = &scoped {
        report["pageId"] = page.id.clone().into();
    }
    Ok(Preview {
        scoped,
        brief: next,
        lock,
        report,
    })
}

fn save_local(store: &Store, b: &Value, p: &Value, items: &[Value]) -> Result<Value> {
    let kind = required(p, "kind")?;
    if kind == "draft" {
        only(p, &["base", "draft", "kind", "evidence"])?;
        candidate(b, &p["draft"], items)?;
        if let Some(trace) = p.get("evidence") {
            validate_evidence(&p["draft"], trace)?;
        }
        save(&store.state.join("studio-draft.json"), p)?;
        return Ok(json!({"saved":"draft"}));
    }
    let name = id(&p["id"])?;
    if !name.starts_with("local-") || items.iter().any(|v| v["id"] == name) {
        return Err(invalid("Choose a new local- id"));
    }
    let mut asset = json!({"schemaVersion":1,"id":name,"version":"0.1.0","kind":kind,
        "pack":"local","title":{"zh":name,"en":name},"summary":{"zh":"本地工作台预设","en":"Local studio preset"},
        "tags":["studio",kind],"targets":["vue3"],"dependencies":[],"fallback":"static",
        "provenance":[{"sourceId":"original","author":"Local project","license":null,"sourceUrl":null,"upstreamRef":null,"modifications":[]}]});
    match kind {
        "recipe" => {
            only(p, &["base", "id", "kind", "draft"])?;
            let draft = candidate(b, &p["draft"], items)?;
            asset["appShell"] = draft["appShell"].clone();
            asset["pages"] = draft["pages"].clone();
        }
        "transition" => {
            only(
                p,
                &["base", "id", "kind", "enter", "leave", "distance", "scale"],
            )?;
            let bounded = |field: &str, max: u64| {
                p[field]
                    .as_u64()
                    .filter(|n| *n <= max)
                    .ok_or_else(|| invalid("Invalid transition settings"))
            };
            let x = bounded("distance", 32)?;
            let scale = p["scale"]
                .as_f64()
                .filter(|v| (0.9..=1.0).contains(v))
                .ok_or_else(|| invalid("Invalid scale"))?;
            asset["enter"] = json!({"durationMs":bounded("enter",450)?,"xPx":x,"yPx":0,"scale":scale,"fromOpacity":0,"toOpacity":1});
            asset["leave"] = json!({"durationMs":bounded("leave",450)?,"xPx":-(x as i64),"yPx":0,"scale":scale,"fromOpacity":1,"toOpacity":0});
            asset["properties"] = json!(["opacity", "transform"]);
            asset["reduced"] = json!({"durationMs":0,"transform":"none","opacity":1});
            asset["interrupt"] = "replace".into();
            asset["easing"] = "ease-out".into();
        }
        _ => return Err(invalid("Unknown local destination")),
    }
    let folder = under(&store.home, &format!("user-registry/{kind}s"))?;
    crate::storage::directory(&folder)?;
    let file = under(&folder, &format!("{name}.{kind}.json"))?;
    crate::storage::stage(&file, &serde_json::to_vec_pretty(&asset)?)?
        .persist_noclobber(&file)
        .map_err(|_| invalid("Cannot create this local preset"))?;
    Ok(json!({"saved":kind,"id":name}))
}

fn propose(store: &Store, b: &Value, a: &Value, items: &[Value], base: &str) -> Result<Value> {
    only(
        a,
        &[
            "base", "pageId", "title", "brief", "scenario", "layoutId", "lang",
        ],
    )?;
    let key = id(&a["pageId"])?;
    let title = required(a, "title")?;
    let lang = required(a, "lang")?;
    if key.len() > 64
        || key.ends_with('-')
        || key == "app-shell"
        || title.is_empty()
        || title.trim() != title
        || title.len() > 200
        || title.chars().any(|c| c.is_control() || "<>{}".contains(c))
    {
        return Err(invalid("Invalid new page id or title"));
    }
    if array(&b["pages"]).iter().any(|page| page["id"] == key) {
        return Err(invalid("Use context with the existing page"));
    }
    let route = format!("/{key}");
    let view = format!("src/views/{key}.vue");
    if under(&store.root, &view)?.try_exists()? {
        return Err(invalid(
            "A business view already exists for the proposed page",
        ));
    }
    let mut out = proposal::propose(a, lang, &b["motionLevel"], |choice| {
        let added = crate::compose::propose(b, key, title, choice, lang).map_err(invalid)?;
        let mut draft = editable(b);
        draft["pages"].as_array_mut().unwrap().push(added.clone());
        candidate(b, &draft, items)?;
        proposal::structure(choice, &added)?;
        choice["page"] = added;
        Ok(())
    })?;
    if a.get("scenario").is_some() && out["page"].is_object() {
        let mut alternative = out["page"].clone();
        proposal::layout_option(&mut out, &alternative, lang, true)?;
        if let Some(option) = out.get("layoutOption") {
            alternative["regions"]["main"] = option["rows"].clone();
            let mut draft = editable(b);
            draft["pages"].as_array_mut().unwrap().push(alternative);
            candidate(b, &draft, items)?;
        }
    }
    out["revision"] = base.into();
    out["pageId"] = key.into();
    out["route"] = route.into();
    out["view"] = view.into();
    if out.get("page").is_none() {
        out["page"] = Value::Null;
    }
    out["requiresBinding"] = true.into();
    if brief(&store.root)? != *b || revision(store, b)? != base {
        return Err(stale());
    }
    Ok(out)
}

pub(super) fn execute(store: &Store, op: &str, args: &Value, b: &Value) -> Result<Value> {
    if b["target"] != "vue3" {
        return Err(invalid("Studio synchronization requires a Vue workspace"));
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
    let proof = store.state.join("studio-review.json");
    if op == "studio preview" {
        let undo = payload["undo"] == true;
        if undo {
            only(payload, &["base", "undo"])?
        } else {
            only(payload, &["base", "draft"])?
        }
        let report = preview(store, b, payload, &items, undo)?.report;
        save(
            &proof,
            &json!({"review":report["review"],"kind":report["kind"],"base":base}),
        )?;
        return Ok(report);
    }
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
    let saved = crate::storage::optional(&proof)?.ok_or_else(stale)?;
    let receipt: Value = serde_json::from_slice(&saved)?;
    if receipt["review"] != review
        || receipt["base"] != base
        || receipt["kind"] != if undo { "undo" } else { "apply" }
    {
        return Err(stale());
    }
    let checked = preview(store, b, payload, &items, undo)?;
    if checked.report["review"] != review || array(&checked.report["changes"]).is_empty() {
        return Err(stale());
    }
    if checked.scoped.is_none()
        && !blocked_pages(&checked.brief, &checked.report["pending"]).is_empty()
    {
        return Err(CommandError::new(
            "PENDING_BINDINGS",
            "Bind the imported page layouts and named slots before applying changes",
        ));
    }
    // Consume the review before writing. Failed confirmation cannot be replayed.
    save(&proof, &Value::Null)?;
    if let Some(page) = &checked.scoped {
        let mut drift = false;
        let committed = store.save_page(
            &page.id,
            &checked.brief,
            &page.layout,
            &page.manifest,
            undo,
            || {
                // Recompile in scratch while the scoped writer holds the lock;
                // the staged transaction must exactly match the reviewed plan.
                let valid = preview(store, b, payload, &items, undo).is_ok_and(|again| {
                    again.report["review"] == review && again.scoped.as_ref() == Some(page)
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
        // A stale or unavailable advisory cache cannot undo a committed edit.
        let _ = page.cache(
            store,
            &checked.brief,
            &checked.report["pending"],
            &committed,
        );
    } else {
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
        })?;
    }
    let current = brief(&store.root)?;
    let fresh = revision(store, &current)?;
    let mut result = json!({"revision":fresh,"kind":checked.report["kind"],"outputs":checked.report["outputs"],"pending":checked.report["pending"],"scope":checked.report["scope"]});
    if let Some(page) = checked.scoped {
        result["pageId"] = page.id.into()
    }
    Ok(result)
}
