//! Explicit workspace selection and optional Vue 3 onboarding. Selection does
//! not open a Store, recover transactions, invoke a client, or write to a project.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Component;

mod baseline;
mod binding;
pub use binding::{BindingCandidate, desktop_binding_candidates, is_binding_view};
mod entries;
pub use baseline::{
    apply_desktop_entry, confirm_initial_layout, prepare_desktop_entry, preview_initial_layout,
};
pub(crate) use entries::{blocked, vue_view};
pub(super) fn outside_views(root: &Path, brief: &Value, files: &mut Vec<String>) -> Result<bool> {
    if brief["target"] != "vue3" {
        return Ok(false);
    }
    let mut found = false;
    for page in array(&brief["pages"]) {
        let file = required(page, "view")?;
        if file.starts_with("src/") {
            continue;
        }
        if !vue_view(file) || !under(root, file)?.is_file() {
            return Err(invalid("Invalid or missing Vue view"));
        }
        if !found {
            let bytes = bounded(root, "package.json", 1024 * 1024)?;
            entries::framework(&serde_json::from_slice(&bytes)?)?;
            found = true;
        }
        files.push(file.to_owned());
    }
    Ok(found)
}

const BRIEF: &str = ".ui-manager.json";
const LOCK: &str = ".ui-manager/lock.json";

fn conflict() -> CommandError {
    CommandError::new(
        "CONFLICT",
        "Existing project metadata or generated files; no files replaced",
    )
}
fn stale() -> CommandError {
    CommandError::new(
        "STALE_REVISION",
        "The selected project changed. Review setup again.",
    )
}

pub(super) fn local(path: &Path) -> Result<()> {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(invalid("Choose an absolute, local folder"));
    }
    #[cfg(windows)]
    {
        use std::path::Prefix;
        if !matches!(path.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
        {
            return Err(invalid("Network and device paths are not supported"));
        }
    }
    for part in path.ancestors() {
        crate::storage::check_path(part)?;
    }
    Ok(())
}

fn selected(path: &Path) -> Result<PathBuf> {
    local(path)?;
    let root = crate::projects::canonical(path)?;
    if root.parent().is_none() {
        return Err(invalid("Select a project, not a drive"));
    }
    Ok(root)
}

pub(super) fn bounded(root: &Path, relative: &str, limit: u64) -> Result<Vec<u8>> {
    let path = under(root, relative)?;
    let meta = fs::symlink_metadata(&path)?;
    if !meta.is_file() || meta.len() > limit || crate::storage::linked(&meta) {
        return Err(invalid("Unsupported or oversized project file"));
    }
    let bytes = fs::read(&path)?;
    if bytes.len() as u64 != meta.len() {
        return Err(stale());
    }
    Ok(bytes)
}
fn label(value: &str) -> Result<&str> {
    if value.trim().is_empty() || value.len() > 200 || value.chars().any(char::is_control) {
        return Err(invalid("Invalid project label"));
    }
    Ok(value)
}
fn summary(brief: &Value, revision: &str, ready: bool) -> Result<Value> {
    let pages = array(&brief["pages"]);
    if brief["schemaVersion"] != 1
        || brief["target"] != "vue3"
        || !(1..=100).contains(&pages.len())
        || !matches!(brief["gateLevel"].as_str(), Some("L0" | "L1" | "L2" | "L3"))
    {
        return Err(invalid(
            "Expected a Vue 3 UI-Manager project with up to 100 pages",
        ));
    }
    crate::compose::validate_pages(pages, &brief["routeTransitions"]).map_err(invalid)?;
    let mut rows = Vec::new();
    let mut pending = Vec::new();
    for page in pages {
        let view = required(page, "view")?;
        if !view.ends_with(".vue")
            || view.to_ascii_lowercase().starts_with("src/ui-gen/")
            || view.contains("..")
        {
            return Err(invalid("Invalid Vue page path"));
        }
        let title = label(required(page, "title")?)?;
        let mut row = json!({"id":page["id"],"title":title,"route":page["route"],"view":view});
        if page["bindingPending"] == true {
            // The preview adapter excludes imported routes, even after a
            // successful build clears this view from the pending list.
            row["imported"] = true.into();
            pending.push(view);
        }
        rows.push(row);
    }
    Ok(
        json!({"name":label(required(brief,"projectName")?)?,"target":"vue3","gate":brief["gateLevel"],
        "pages":rows,"revision":revision,"ready":ready,"bindingPending":pending,
        "lock":{"present":false,"sha256":null,"targetVersion":null,"assetCount":0}}),
    )
}
fn lock_summary(lock: &Value, raw: &[u8]) -> Result<Value> {
    let version = required(&lock["target"], "version")?;
    let assets = array(&lock["assets"]);
    if lock["schemaVersion"] != 1
        || lock["target"]["id"] != "@ui-manager/target-vue3"
        || version.is_empty()
        || version.len() > 64
        || !version
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-+".contains(&b))
        || assets.is_empty()
    {
        return Err(invalid("Invalid Vue project lock"));
    }
    let mut seen = BTreeSet::new();
    for entry in assets {
        let path = required(entry, "path")?;
        let digest = required(entry, "sha256")?;
        if path.contains([':', '\\', '\0'])
            || path.split('/').any(|p| matches!(p, "" | "." | ".."))
            || !seen.insert(path.to_ascii_lowercase())
            || required(entry, "version")?.is_empty()
            || digest.len() != 64
            || !digest.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(invalid("Invalid locked asset"));
        }
    }
    Ok(json!({"present":true,"sha256":sha(raw),"targetVersion":version,"assetCount":assets.len()}))
}

pub(crate) fn retired_assets(lock: &Value) -> Vec<String> {
    array(&lock["assets"])
        .iter()
        .filter_map(|item| item["path"].as_str())
        .filter(|p| {
            let normalized = p.to_ascii_lowercase();
            // Vue locks store asset file paths. Historical HTML locks
            // record engine dependencies as kind/id pairs instead.
            matches!(
                normalized.as_str(),
                "icons/demo.json" | "token/typography" | "motion/springs"
            ) || matches!(
                normalized.split('/').next(),
                Some(
                    "tokens"
                        | "motions"
                        | "transitions"
                        | "palettes"
                        | "components"
                        | "shells"
                        | "recipes"
                        | "audits"
                        | "decisions"
                )
            )
        })
        .map(str::to_owned)
        .collect()
}

#[test]
fn recognize_legacy_targets_without_assuming_ownership_from_a_basename() {
    let vue = json!({"assets":[
        {"path":"icons/demo.json"},{"path":"tokens/typography.json"},
        {"path":"overrides/tokens/typography.json"},{"path":"overrides/palettes/legacy.palette.json"},
        {"path":"runtime/engine.json"},{"path":"icons/tabler.index.json"}]});
    assert_eq!(
        retired_assets(&vue),
        ["icons/demo.json", "tokens/typography.json"]
    );
    let html = json!({"assets":[
        {"path":"icon/tabler"},{"path":"token/typography"},{"path":"motion/springs"}]});
    assert_eq!(
        retired_assets(&html),
        ["token/typography", "motion/springs"]
    );
    assert!(
        retired_assets(
            &json!({"assets":[{"path":"palette/private"},{"path":"runtime/engine.json"}]})
        )
        .is_empty()
    );
}

fn managed(root: &Path) -> Result<Value> {
    let bytes = bounded(root, BRIEF, 1024 * 1024)?;
    let brief: Value = serde_json::from_slice(&bytes)?;
    let raw = bounded(root, LOCK, 2 * 1024 * 1024)?;
    let lock: Value = serde_json::from_slice(&raw)?;
    let revision = sha(json!([root, sha(&bytes), sha(&raw)]).to_string());
    let mut response = summary(&brief, &revision, true)?;
    for page in array(&brief["pages"]) {
        under(root, required(page, "view")?)?;
    }
    outside_views(root, &brief, &mut Vec::new())?;
    response["lock"] = lock_summary(&lock, &raw)?;
    // Legacy locks remain evidence, not a request to migrate or restore an
    // old registry. Do not silently substitute a project override by name.
    let retired = retired_assets(&lock);
    response["readOnly"] = json!(!retired.is_empty());
    response["retiredAssets"] = json!(retired);
    Ok(response)
}

struct Proposal {
    brief: Value,
    sources: BTreeMap<String, Vec<u8>>,
    result: Value,
}

fn page_id(view: &str) -> Result<String> {
    let name = view
        .strip_prefix("src/views/")
        .or_else(|| view.strip_prefix("src/pages/"))
        .or_else(|| view.strip_prefix("src/"))
        .or_else(|| view.strip_prefix("app/pages/"))
        .or_else(|| view.strip_prefix("pages/"))
        .or_else(|| view.strip_prefix("app/"))
        .unwrap_or(view)
        .trim_end_matches(".vue");
    let s = name.to_ascii_lowercase();
    let id = s
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if id.is_empty()
        || id.len() > 96
        || !id.starts_with(|c: char| c.is_ascii_alphabetic())
        || id == "app-shell"
    {
        return Err(invalid(
            "Provide an explicit brief for nonstandard page names",
        ));
    }
    Ok(id)
}

fn require_unmanaged(root: &Path) -> Result<()> {
    for reserved in [BRIEF, ".ui-manager", "src/ui-gen"] {
        if under(root, reserved)?.try_exists()? {
            return Err(conflict());
        }
    }
    Ok(())
}

fn survey(root: &Path) -> Result<(Vec<u8>, Value, entries::Scan)> {
    let pkg = under(root, "package.json")?;
    if !pkg.is_file() {
        return Err(CommandError::new(
            "NOT_PROJECT",
            "Choose a Vue 3 project containing package.json",
        ));
    }
    let raw = bounded(root, "package.json", 1024 * 1024)?;
    let package: Value = serde_json::from_slice(&raw)?;
    let scan = entries::probe(root, &package)?;
    Ok((raw, package, scan))
}

/// Opaque-to-renderer evidence for a native, explicitly selected directory.
pub fn project_entries(workspace: &Path) -> Result<Vec<Value>> {
    let root = selected(workspace)?;
    require_unmanaged(&root)?;
    let (raw, _, scan) = survey(&root)?;
    let manual = scan.basis == "manual";
    let digest = sha(json!([sha(raw), scan.digest]).to_string());
    Ok(scan.views.iter().take(if manual{9}else{1}).map(|entry|json!({
  "basis":scan.basis,"framework":scan.framework,"pageCount":if manual{1}else{scan.views.len()},
  "entry":entry,"digest":digest,"skippedPages":scan.skipped
 })).collect())
}

fn proposal(root: &Path, manual: Option<&str>) -> Result<Proposal> {
    require_unmanaged(root)?;
    discover_proposal(root, manual)
}
fn discover_proposal(root: &Path, manual: Option<&str>) -> Result<Proposal> {
    let (raw, package, scan) = survey(root)?;
    let views = match (scan.basis, manual) {
        ("manual", Some(path)) if scan.views.iter().take(8).any(|v| v == path) => {
            vec![path.to_owned()]
        }
        ("manual", None) => {
            return Err(CommandError::new(
                "UNSUPPORTED_ENTRY",
                "Choose one inferred page in the desktop project picker",
            ));
        }
        (_, Some(_)) => return Err(stale()),
        _ => scan.views,
    };
    let name = package["name"]
        .as_str()
        .or_else(|| root.file_name()?.to_str())
        .ok_or_else(|| invalid("Project name required"))?;
    let files = scan.files;
    let mut sources = BTreeMap::new();
    sources.insert("package.json".into(), raw.clone());
    let mut hashes = BTreeMap::new();
    let mut size = 0;
    for file in &files {
        let contents = bounded(root, file, 4 * 1024 * 1024)?;
        size += contents.len();
        if size > 32 * 1024 * 1024 {
            return Err(invalid("Vue sources exceed the preview limit"));
        }
        hashes.insert(file, sha(&contents));
        sources.insert(file.clone(), contents);
    }
    let mut pages = Vec::new();
    let mut bindings = Vec::new();
    for view in &views {
        let id = page_id(view)?;
        let title = Path::new(view)
            .file_stem()
            .and_then(|v| v.to_str())
            .ok_or_else(|| invalid("Invalid Vue file name"))?;
        let route = if scan.basis == "app" || scan.basis == "vite" || id == "index" {
            "/".into()
        } else {
            format!("/{id}")
        };
        pages.push(json!({"id":id,"title":title,"route":route,"shellMode":"default",
            "view":view,"bindingPending":true,"regions":{"main":[{"grid":"12","blocks":[{"id":"content","span":12}]}]},"overlays":[]}));
        bindings.push(json!({"id":id,"view":view,"layout":format!("src/ui-gen/{id}.layout.vue"),"slot":"content"}));
    }
    let brief = json!({"schemaVersion":1,"target":"vue3","projectName":name,"lang":"zh","gateLevel":"L1",
        "targetDevices":"responsive","enabledPacks":["core"],"dataPreviewMode":"local",
        "palette":{"preset":"runtime-neutral","modes":["light","dark"]},"typographyScale":"app-balanced",
        "density":"comfortable","motionLevel":"none","icons":{"pack":"lucide","strokeWidth":1.75,"size":"1em"},
        "appShell":{"blueprint":"app-workspace","navigation":[],"persistentSlots":[]},
        "pages":pages,"routeTransitions":{"defaults":{"sibling":"none","drillDown":"none","shellSwitch":"none"},"overrides":[]}});
    let revision = sha(json!([root, sha(&raw), brief, hashes, scan.digest]).to_string());
    let mut result = summary(&brief, &revision, false)?;
    result["setup"] = json!({"files":[BRIEF,LOCK],"pending":result["bindingPending"],
        "bindings":bindings,"inferredRoutes":true,"entry":views[0],"framework":scan.framework,"basis":scan.basis,"skippedPages":scan.skipped});
    Ok(Proposal {
        brief,
        sources,
        result,
    })
}

pub fn inspect_project(workspace: &Path) -> Result<Value> {
    inspect_project_entry(workspace, None)
}
pub fn inspect_project_entry(workspace: &Path, manual: Option<&str>) -> Result<Value> {
    let root = selected(workspace)?;
    if under(&root, BRIEF)?.try_exists()? {
        if manual.is_some() {
            return Err(stale());
        }
        managed(&root)
    } else {
        Ok(proposal(&root, manual)?.result)
    }
}

fn scratch(root: &Path, home: &Path) -> Result<tempfile::TempDir> {
    local(home)?;
    let parent = home
        .ancestors()
        .find(|p| p.is_dir())
        .ok_or_else(|| invalid("Missing data location"))?;
    let scratch = crate::projects::canonical(parent)?;
    if scratch.starts_with(root) || (home.is_dir() && root.starts_with(&scratch)) {
        return Err(invalid("Data location and project cannot overlap"));
    }
    let temp = tempfile::Builder::new()
        .prefix("ui-onboard-")
        .tempdir_in(scratch)?;
    Ok(temp)
}
fn prepare(
    root: &Path,
    home: &Path,
    manual: Option<&str>,
) -> Result<(Proposal, Vec<u8>, tempfile::TempDir)> {
    let mut plan = proposal(root, manual)?;
    let temp = scratch(root, home)?;
    for (file, contents) in &plan.sources {
        let target = under(temp.path(), file)?;
        fs::create_dir_all(target.parent().unwrap())?;
        fs::write(target, contents)?;
    }
    save(&temp.path().join(BRIEF), &plan.brief)?;
    // The companion inspects syntax and assets only. No package installation,
    // project-local plugin, config module, router or npm script is executed.
    let lock = bridge::vue(temp.path(), "snapshot", None)?;
    let data = serde_json::to_vec_pretty(&lock)?;
    let details = lock_summary(&lock, &data)?;
    plan.result["setup"]["proposedLock"] = details;
    plan.result["review"] = sha(json!([plan.result, plan.brief, sha(&data)]).to_string()).into();
    Ok((plan, data, temp))
}

pub fn prepare_project(workspace: &Path, home: &Path) -> Result<Value> {
    prepare_project_entry(workspace, home, None)
}
pub fn prepare_project_entry(workspace: &Path, home: &Path, manual: Option<&str>) -> Result<Value> {
    let root = selected(workspace)?;
    if under(&root, BRIEF)?.try_exists()? {
        if manual.is_some() {
            return Err(stale());
        }
        return managed(&root);
    }
    Ok(prepare(&root, home, manual)?.0.result)
}

/// Call only after the native host or CLI has confirmed the exact proposal.
pub fn apply_project_setup(workspace: &Path, home: &Path, review: &str) -> Result<Value> {
    apply_project_entry(workspace, home, review, None)
}
pub fn apply_project_entry(
    workspace: &Path,
    home: &Path,
    review: &str,
    manual: Option<&str>,
) -> Result<Value> {
    if review.len() != 64 || !review.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(stale());
    }
    let root = selected(workspace)?;
    let (plan, lock, _scratch) = prepare(&root, home, manual)?;
    if plan.result["review"] != review
        || proposal(&root, manual)?.result["revision"] != plan.result["revision"]
    {
        return Err(stale());
    }
    let brief = serde_json::to_vec_pretty(&plan.brief)?;
    let path = under(&root, BRIEF)?;
    let prepared = crate::storage::stage(&path, &brief)?;
    let dir = under(&root, ".ui-manager")?;
    fs::create_dir(&dir).map_err(|_| conflict())?;
    let lock_path = dir.join("lock.json");
    let mut published = false;
    let result = (|| -> Result<()> {
        let output = under(&root, LOCK)?;
        crate::storage::stage(&output, &lock)?
            .persist_noclobber(&output)
            .map_err(|_| conflict())?;
        published = true;
        prepared.persist_noclobber(&path).map_err(|_| conflict())?;
        Ok(())
    })();
    if let Err(error) = result {
        if published
            && under(&root, LOCK).is_ok()
            && fs::read(&lock_path).is_ok_and(|value| value == lock)
        {
            let _ = fs::remove_file(lock_path);
        }
        let _ = fs::remove_dir(dir);
        return Err(error);
    }
    managed(&root)
}

// This is evidence of static layout bindings, not a client connection, a
// successful application run or a general validation receipt. The renderer
// cannot provide evidence; only the trusted Vue compiler's result is recorded.
pub(super) fn inventory(root: &Path) -> Result<String> {
    let mut extra = BTreeMap::new();
    // Root-level Vite entry scripts are outside the normal src snapshot.
    for name in ["main.ts", "main.js"] {
        if under(root, name)?.try_exists()? {
            extra.insert(name, sha(bounded(root, name, 128 * 1024)?));
        }
    }
    Ok(sha(
        json!([entries::directory_fingerprint(root)?, extra]).to_string()
    ))
}
pub(super) fn binding_fingerprint(root: &Path) -> Result<(String, String)> {
    let mut files = vec![BRIEF.to_string(), LOCK.to_string()];
    for path in [
        "package.json",
        "index.html",
        "main.ts",
        "main.js",
        "tsconfig.json",
        ".ui-manager/generated.json",
    ] {
        if under(root, path)?.try_exists()? {
            files.push(path.to_owned());
        }
    }
    let b = brief(root)?;
    outside_views(root, &b, &mut files)?;
    let inventory = entries::directory_fingerprint(root)?;
    collect(root, "src", &mut files)?;
    collect(root, ".ui-manager/overrides", &mut files)?;
    files.sort();
    let mut inputs = BTreeMap::new();
    let mut outputs = BTreeMap::new();
    let mut budget = 48 * 1024 * 1024;
    for file in files {
        let generated = file.starts_with("src/ui-gen/") || file == ".ui-manager/generated.json";
        if !generated
            && file.starts_with("src/")
            && !file.ends_with(".vue")
            && !entries::script_path(&file)
        {
            continue;
        }
        let bytes = bounded(root, &file, budget)?;
        budget -= bytes.len() as u64;
        let target = if generated { &mut outputs } else { &mut inputs };
        target.insert(file, sha(bytes));
    }
    Ok((
        sha(json!([root, inputs, inventory]).to_string()),
        sha(json!(outputs).to_string()),
    ))
}

// A page-local observation: no Store, project recovery, activity, receipt,
// cache or compiler build. Inspect only the nominated view and its own output.
fn binding_inputs(root: &Path, id: &str) -> Result<Value> {
    let raw = bounded(root, BRIEF, 1024 * 1024)?;
    let brief: Value = serde_json::from_slice(&raw)?;
    summary(&brief, "", true)?;
    let current = page(&brief, id)?;
    let view = required(current, "view")?;
    if !vue_view(view)
        || id == "app-shell"
        || !id.starts_with(|c: char| c.is_ascii_lowercase())
        || !id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        || array(&brief["pages"])
            .iter()
            .filter(|p| {
                p["view"]
                    .as_str()
                    .is_some_and(|v| v.eq_ignore_ascii_case(view))
            })
            .count()
            != 1
    {
        return Err(invalid("Invalid or ambiguous page"));
    }
    let lock_raw = bounded(root, LOCK, 2 * 1024 * 1024)?;
    let lock: Value = serde_json::from_slice(&lock_raw)?;
    lock_summary(&lock, &lock_raw)?;
    if !retired_assets(&lock).is_empty() {
        return Err(super::removed());
    }
    let nuxt = if view.starts_with("src/") {
        false
    } else {
        let bytes = bounded(root, "package.json", 1024 * 1024)?;
        entries::framework(&serde_json::from_slice(&bytes)?)? == "nuxt"
    };
    let input = String::from_utf8(bounded(root, view, 4 * 1024 * 1024)?)
        .map_err(|_| invalid("Expected a UTF-8 Vue file"))?;
    let name = format!("{id}.layout.vue");
    let layout = format!("src/ui-gen/{name}");
    let output = if under(root, &layout)?.try_exists()? {
        Some(sha(bounded(root, &layout, 2 * 1024 * 1024)?))
    } else {
        None
    };
    let manifest = ".ui-manager/generated.json";
    let record = if under(root, manifest)?.try_exists()? {
        let values: Value = serde_json::from_slice(&bounded(root, manifest, 1024 * 1024)?)?;
        Some(required(&values, &name).unwrap_or_default().to_owned())
    } else {
        None
    };
    Ok(json!({"page":current,"input":input,"nuxt":nuxt,"output":output,"record":record}))
}

pub(super) fn binding_status(workspace: &Path, id: &str) -> Result<Value> {
    let root = selected(workspace)?;
    let snapshot = binding_inputs(&root, id)?;
    let evidence = bridge::binding_status(&snapshot)?;
    if selected(workspace)? != root || binding_inputs(&root, id)? != snapshot {
        return Err(stale());
    }
    Ok(evidence)
}

const BINDINGS: &str = "vue-bindings.json";

pub(super) fn cache_bindings(
    store: &Store,
    fingerprint: &(String, String),
    pending: &Value,
) -> Result<()> {
    if !pending.is_array() {
        return Err(stale());
    }
    save(
        &store.state.join(BINDINGS),
        &json!({"schemaVersion":1,"inputs":fingerprint.0,"outputs":fingerprint.1,"pending":pending}),
    )
}
pub(super) fn compile_vue(store: &Store, brief: &Value) -> Result<Value> {
    if !array(&brief["pages"])
        .iter()
        .any(|p| p["bindingPending"] == true)
    {
        return bridge::vue(&store.root, "build", None);
    }
    let (before, _) = binding_fingerprint(&store.root)?;
    let result = bridge::vue(&store.root, "build", None)?;
    let (inputs, outputs) = binding_fingerprint(&store.root)?;
    if inputs != before || !result["pending"].is_array() {
        return Err(stale());
    }
    // A full or locked cache is not grounds for undoing a successful build.
    // The read path treats any unavailable or stale evidence as unverified.
    let _ = cache_bindings(store, &(inputs, outputs), &result["pending"]);
    Ok(result)
}

fn binding_record(root: &Path, home: &Path) -> Result<Value> {
    let id = crate::projects::identity(root)?;
    let relative = format!("projects/{id}/{BINDINGS}");
    let proof: Value = serde_json::from_slice(&bounded(home, &relative, 256 * 1024)?)?;
    let (inputs, outputs) = binding_fingerprint(root)?;
    if proof["schemaVersion"] != 1
        || proof["inputs"] != inputs
        || proof["outputs"] != outputs
        || !proof["pending"]
            .as_array()
            .is_some_and(|rows| rows.iter().all(Value::is_string))
    {
        return Err(stale());
    }
    Ok(proof)
}

pub fn inspect_project_at(workspace: &Path, home: &Path) -> Result<Value> {
    local(home)?;
    let root = selected(workspace)?;
    let mut status = inspect_project(&root)?;
    let imported = array(&status["bindingPending"]);
    if status["ready"] == true && !imported.is_empty() {
        status["bindingStatus"] = "unverified".into();
        if let Ok(record) = binding_record(&root, home) {
            let pending: Vec<Value> = array(&status["bindingPending"])
                .iter()
                .filter(|path| array(&record["pending"]).contains(path))
                .cloned()
                .collect();
            status["bindingStatus"] = if pending.is_empty() {
                "confirmed"
            } else {
                "pending"
            }
            .into();
            status["bindingPending"] = pending.into();
        }
    }
    Ok(status)
}
