//! The renderer chooses page IDs, never paths, source bytes or edits. A review
//! handles one short-lived selection and is consumed even on cancellation.
//! CLI/MCP cannot call this write boundary.
use super::*;
use serde::Serialize;
use std::collections::BTreeSet;
mod journal;

const CONFLICT: &str = "CONFLICT";
const CHANGED: &str = "STALE_REVISION";
const INTERRUPTED: &str = "BINDING_RECOVERY_REQUIRED";
const GENERATOR_UNAVAILABLE: &str = "BINDING_GENERATOR_UNAVAILABLE";
const MAX: usize = 256 * 1024;
const ROW_LIMIT: usize = 8192;
const OPEN: &str = "<UiManagerLayout><template #content>";
const CLOSE: &str = "</template></UiManagerLayout>";

// Inspect marker types only. Never read a PID, infer liveness, acquire a
// lock or attempt recovery while preparing a binding inventory or review.
fn check_generator(root: &Path) -> Result<()> {
    let dir = root.join(".ui-manager");
    no_links(&dir).map_err(|_| GENERATOR_UNAVAILABLE)?;
    for (name, status) in [
        ("build.lock", "BINDING_BUILD_LOCK"),
        ("transaction.json", "BINDING_GENERATION_PENDING"),
    ] {
        let marker = dir.join(name);
        match fs::symlink_metadata(&marker) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Ok(info) if info.is_file() && no_links(&marker).is_ok() => return Err(status),
            _ => return Err(GENERATOR_UNAVAILABLE),
        }
    }
    Ok(())
}

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Insert {
    start_byte: usize,
    text: String,
}

// Only insertion metadata and hashes survive a successful transaction.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Patch {
    id: String,
    view: String,
    file: [u32; 3],
    proof: String,
    before: String,
    after: String,
    inserts: Vec<Insert>,
}

struct Change {
    patch: Patch,
    original: String,
    bound: String,
    already_restored: bool,
}

impl Change {
    fn pair(&self, inverse: bool) -> (&str, &str) {
        if !inverse {
            (&self.original, &self.bound)
        } else if self.already_restored {
            (&self.original, &self.original)
        } else {
            (&self.bound, &self.original)
        }
    }
}

// Enforce a much narrower operation than arbitrary code insertion. The SFC
// compiler owns the positions; the host independently checks allowed text.
fn transformed(view: &str, id: &str, source: &str, inserts: &[Insert]) -> Result<String> {
    if inserts.len() != 3
        || inserts
            .windows(2)
            .any(|w| w[0].start_byte >= w[1].start_byte)
    {
        return Err(CONFLICT);
    }
    let folder = view.rsplit_once('/').map_or("", |(dir, _)| dir);
    let path = if let Some(inner) = folder.strip_prefix("src/") {
        format!(
            "{}ui-gen/{id}.layout.vue",
            "../".repeat(inner.split('/').count())
        )
    } else if folder == "src" {
        format!("./ui-gen/{id}.layout.vue")
    } else {
        let prefix = if folder.is_empty() {
            "./".to_owned()
        } else {
            "../".repeat(folder.split('/').count())
        };
        format!("{prefix}src/ui-gen/{id}.layout.vue")
    };
    let nl = if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let import = format!("{nl}import UiManagerLayout from '{path}';{nl}");
    let setup = format!("<script setup>{import}</script>{nl}");
    let mut value = String::new();
    let (mut start, mut script, mut open, mut close) = (0, false, false, false);
    for edit in inserts {
        if edit.text.len() > 512 {
            return Err(CONFLICT);
        }
        match edit.text.as_str() {
            OPEN if !open && !close => open = true,
            CLOSE if open && !close => close = true,
            text if !script && (text == import || text == setup) => script = true,
            _ => return Err(CONFLICT),
        }
        value.push_str(source.get(start..edit.start_byte).ok_or(CONFLICT)?);
        value.push_str(&edit.text);
        start = edit.start_byte;
    }
    value.push_str(source.get(start..).ok_or(CONFLICT)?);
    if !script || !open || !close || value.len() > MAX {
        return Err(CONFLICT);
    }
    Ok(value)
}

fn original_text(current: &str, patch: &Patch) -> Result<String> {
    if hash(current.as_bytes()) != patch.after || patch.inserts.len() != 3 {
        return Err(CONFLICT);
    }
    let mut source = current.to_owned();
    for edit in &patch.inserts {
        let end = edit
            .start_byte
            .checked_add(edit.text.len())
            .ok_or(CONFLICT)?;
        if edit.text.len() > 512 || source.get(edit.start_byte..end) != Some(edit.text.as_str()) {
            return Err(CONFLICT);
        }
        source.replace_range(edit.start_byte..end, "");
    }
    if hash(source.as_bytes()) != patch.before {
        return Err(CONFLICT);
    }
    Ok(source)
}

// Group insertions on the same source line. Include the original line ending,
// so replacing these fragments in reverse order reproduces the exact result.
fn hunks(change: &Change, inverse: bool) -> Result<Vec<Value>> {
    if change.already_restored {
        return Ok(vec![]);
    }
    let source = change.original.as_str();
    let mut rows = BTreeMap::new();
    for edit in &change.patch.inserts {
        let prefix = source.get(..edit.start_byte).ok_or(CONFLICT)?;
        let start = prefix.rfind('\n').map_or(0, |i| i + 1);
        let end = source[edit.start_byte..]
            .find('\n')
            .map_or(source.len(), |i| edit.start_byte + i + 1);
        rows.entry((start, end)).or_insert_with(Vec::new).push(edit);
    }
    let mut added_lines = 0;
    let mut out = vec![];
    for ((start, end), edits) in rows {
        let line =
            1 + source[..start].matches('\n').count() + if inverse { added_lines } else { 0 };
        let column = 1 + source[start..edits[0].start_byte].chars().count();
        let before = &source[start..end];
        let mut after = before.to_owned();
        for edit in edits.into_iter().rev() {
            added_lines += edit.text.matches('\n').count();
            after.insert_str(edit.start_byte - start, &edit.text);
        }
        if after.len() > ROW_LIMIT {
            return Err("oversize");
        }
        let (old, new) = if inverse {
            (after.as_str(), before)
        } else {
            (before, after.as_str())
        };
        out.push(json!({"line":line,"column":column,"before":old,"after":new}));
    }
    Ok(out)
}

pub(super) struct Review {
    revision: String,
    nonce: String,
    inverse: bool,
    ids: Vec<String>,
    views: Vec<String>,
}

struct Plan {
    report: Value,
    changes: Vec<Change>,
    previous: Option<journal::Record>,
    recovery: bool,
    inverse: bool,
}

fn validate_ids(ids: &[String]) -> Result<()> {
    if !(1..=5).contains(&ids.len())
        || ids.iter().collect::<BTreeSet<_>>().len() != ids.len()
        || ids.iter().any(|id| {
            id.is_empty()
                || id.len() > 120
                || !id
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        })
    {
        return Err(INVALID);
    }
    Ok(())
}

impl Project {
    pub(super) fn binding_flags(&self, summary: &mut Value) {
        if summary["ready"] != true {
            return;
        }
        match journal::read(self) {
            Ok(record) => {
                summary["bindingUndoAvailable"] = record.is_some().into();
                summary["bindingRecoveryPending"] = record
                    .as_ref()
                    .is_some_and(|v| v.originals.is_some())
                    .into();
            }
            Err(_) => {
                summary["bindingUndoAvailable"] = false.into();
                summary["bindingRecoveryPending"] = true.into();
            }
        }
    }

    fn binding_scope(&self, id: &str) -> Result<Value> {
        self.check(id)?;
        if self.plan.is_some() {
            return Err("NOT_PROJECT");
        }
        let summary = commands::inspect_project_entry(&self.root, None).map_err(error)?;
        if summary["ready"] != true {
            return Err("NOT_PROJECT");
        }
        if summary["readOnly"] == true {
            return Err("ASSET_REMOVED");
        }
        trusted(&base()?)?;
        Ok(summary)
    }

    fn binding_plan(
        &self,
        id: &str,
        chosen: Option<&[String]>,
        inverse: bool,
        nonce: &str,
    ) -> Result<Plan> {
        let scope = self.binding_scope(id)?;
        let previous = journal::read(self)?;
        let recovery = previous.as_ref().is_some_and(|r| r.originals.is_some());
        let inventory = chosen.is_none() && !inverse;
        check_generator(&self.root)?;
        if recovery && !inverse && !inventory {
            return Err(INTERRUPTED);
        }
        let mut originals = BTreeMap::new();
        let mut ids = chosen.unwrap_or_default().to_vec();
        if inverse {
            let record = previous.as_ref().ok_or("NO_BINDING_UNDO")?;
            ids = record
                .patches
                .iter()
                .map(|patch| patch.id.clone())
                .collect();
            validate_ids(&ids)?;
            for (i, patch) in record.patches.iter().enumerate() {
                // Never use paths from a local journal to locate files unless
                // they are independently declared by this exact current app.
                if !scope["pages"]
                    .as_array()
                    .ok_or(CONFLICT)?
                    .iter()
                    .any(|p| p["id"] == patch.id && p["view"] == patch.view)
                    || !ui_manager_core::commands::is_binding_view(&patch.view)
                {
                    return Err(CONFLICT);
                }
                let original = if let Some(copies) = &record.originals {
                    copies.get(i).ok_or(CONFLICT)?.clone()
                } else {
                    let current = journal::read_page(&self.root, &patch.view)?;
                    original_text(&current, patch)?
                };
                if original.len() > MAX || hash(original.as_bytes()) != patch.before {
                    return Err(CONFLICT);
                }
                originals.insert(patch.id.clone(), original);
            }
        }
        if !inventory {
            validate_ids(&ids)?;
        }
        let candidates =
            commands::desktop_binding_candidates(&self.root, &ids, &originals).map_err(error)?;
        let mut changes = vec![];
        let mut files = vec![];
        let mut keys = BTreeSet::new();
        for candidate in candidates {
            let page = &candidate.id;
            let view = &candidate.view;
            let mut reason = candidate.reason.as_str();
            let mut edits = vec![];
            if reason == "ok" {
                let inserts: Vec<Insert> =
                    serde_json::from_value(candidate.edits).map_err(|_| CONFLICT)?;
                let source = originals.get(page).unwrap_or(&candidate.source);
                let bound = transformed(view, page, source, &inserts)?;
                let restored = inverse && recovery && candidate.source == *source;
                if inverse && !restored && candidate.source != bound {
                    return Err(CONFLICT);
                }
                let stamp = journal::inspect(&self.root, view, &candidate.source);
                if let Ok(file) = stamp {
                    if !keys.insert(file) {
                        return Err(CONFLICT);
                    }
                    let patch = Patch {
                        id: page.clone(),
                        view: view.clone(),
                        file,
                        proof: candidate.proof,
                        before: hash(source.as_bytes()),
                        after: hash(bound.as_bytes()),
                        inserts,
                    };
                    if inverse
                        && previous.as_ref().and_then(|r| r.patches.get(files.len()))
                            != Some(&patch)
                    {
                        return Err(CONFLICT);
                    }
                    let change = Change {
                        patch,
                        original: source.clone(),
                        bound,
                        already_restored: restored,
                    };
                    match hunks(&change, inverse) {
                        Ok(rows) => {
                            edits = rows;
                            if !inventory {
                                changes.push(change);
                            }
                        }
                        Err("oversize") => reason = "oversize",
                        Err(e) => return Err(e),
                    }
                } else {
                    reason = "conflict";
                }
            }
            if inverse && reason != "ok" {
                return Err(CONFLICT);
            }
            let mut item = json!({"pageId":page,"view":view,"reason":reason});
            if !inventory {
                item["edits"] = Value::Array(edits);
            }
            files.push(item);
        }
        self.check(id)?;
        let mut report = json!({"files":files});
        if !inventory {
            let kind = if inverse { "undo" } else { "bind" };
            report["kind"] = kind.into();
            report["revision"] = Value::Null;
            if recovery {
                report["recovery"] = true.into();
            }
            if changes.len() == ids.len() {
                let payload = changes
                    .iter()
                    .map(|c| (&c.patch, c.already_restored))
                    .collect::<Vec<_>>();
                let history = journal::digest(previous.as_ref())?;
                let token = json!([id, nonce, kind, history, payload]);
                report["revision"] = hash(token.to_string().as_bytes()).into();
            }
        }
        Ok(Plan {
            report,
            changes,
            previous,
            recovery,
            inverse,
        })
    }
    pub(crate) fn binding_scan(&mut self, id: &str) -> Result<Value> {
        self.binding_review = None;
        let plan = self.binding_plan(id, None, false, "")?;
        self.public(plan.report)
    }

    fn review_pages(&mut self, id: &str, ids: Option<&[String]>, inverse: bool) -> Result<Value> {
        self.binding_review = None;
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).map_err(|_| FAILED)?;
        let nonce = format!("{:032x}", u128::from_le_bytes(bytes));
        let plan = self.binding_plan(id, ids, inverse, &nonce)?;
        let report = self.public(plan.report)?;
        if let Some(revision) = report["revision"].as_str() {
            self.binding_review = Some(Review {
                revision: revision.to_owned(),
                nonce,
                inverse,
                ids: plan.changes.iter().map(|c| c.patch.id.clone()).collect(),
                views: plan.changes.iter().map(|c| c.patch.view.clone()).collect(),
            });
        }
        Ok(report)
    }

    pub(crate) fn binding_preview(&mut self, id: &str, ids: &[String]) -> Result<Value> {
        self.review_pages(id, Some(ids), false)
    }
    pub(crate) fn binding_undo_preview(&mut self, id: &str) -> Result<Value> {
        self.review_pages(id, None, true)
    }

    fn commit_pages(
        &mut self,
        id: &str,
        revision: &str,
        inverse: bool,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.check(id)?;
        let review = self.binding_review.take().ok_or(CHANGED)?;
        if review.revision != revision || review.inverse != inverse {
            return Err(CHANGED);
        }
        let verify = || {
            let plan = self.binding_plan(id, Some(&review.ids), inverse, &review.nonce)?;
            if plan.report["revision"] != revision {
                return Err(CHANGED);
            }
            Ok(plan)
        };
        let plan = verify()?;
        let action = if plan.recovery {
            "recover bindings"
        } else if inverse {
            "undo bindings"
        } else {
            "bind pages"
        };
        if !approve(&self.root, action) {
            return Err(CANCELLED);
        }
        // Acquire a project lock and deny writes/renames on each selected
        // input *after* user consent. Then recompute under those guards.
        self.check(id)?;
        check_generator(&self.root)?;
        let store = storage::Store::for_desktop(&self.root, &self.home)
            .map_err(|_| CONFLICT)?
            .ok_or("PENDING_RECOVERY")?;
        let mut guard = journal::Guard::acquire(self, &store, &plan)?;
        let checked = verify()?;
        // Only after consent and after the project and metadata directories
        // have been pinned. Refuse another build or incomplete generation.
        store
            .with_binding_guard(|| guard.commit(self, &checked))
            // Only the outer error belongs to guard acquisition. A racing
            // marker may have disappeared: that is not proof of a source edit.
            .map_err(|_| {
                check_generator(&self.root)
                    .err()
                    .unwrap_or(GENERATOR_UNAVAILABLE)
            })??;
        Ok(
            json!({"kind":if inverse {"undo"}else{"bind"},"pageIds":review.ids,
            "undoAvailable":!inverse}),
        )
    }

    pub(crate) fn binding_apply(
        &mut self,
        id: &str,
        revision: &str,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.commit_pages(id, revision, false, approve)
    }

    pub(crate) fn binding_undo(
        &mut self,
        id: &str,
        revision: &str,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.commit_pages(id, revision, true, approve)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Selection {
    project_id: String,
    page_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Consent {
    project_id: String,
    revision: String,
}

#[tauri::command]
pub async fn project_binding_scan<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Binding = parse(&window, &request)?;
    scoped(String::new(), move |project| {
        project
            .as_mut()
            .ok_or(STALE)?
            .binding_scan(&data.project_id)
    })
    .await
}

#[tauri::command]
pub async fn project_binding_preview<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Selection = parse(&window, &request)?;
    scoped(String::new(), move |project| {
        project
            .as_mut()
            .ok_or(STALE)?
            .binding_preview(&data.project_id, &data.page_ids)
    })
    .await
}

#[tauri::command]
pub async fn project_binding_undo_preview<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Binding = parse(&window, &request)?;
    scoped(String::new(), move |project| {
        project
            .as_mut()
            .ok_or(STALE)?
            .binding_undo_preview(&data.project_id)
    })
    .await
}

async fn consent<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
    inverse: bool,
) -> Result<Value> {
    let data: Consent = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped(String::new(), move |project| {
        let project = project.as_mut().ok_or(STALE)?;
        let views = project
            .binding_review
            .as_ref()
            .ok_or(CHANGED)?
            .views
            .clone();
        let approve = |root: &Path, op: &str| picker::approve_bindings(owner, root, op, &views);
        if inverse {
            project.binding_undo(&data.project_id, &data.revision, approve)
        } else {
            project.binding_apply(&data.project_id, &data.revision, approve)
        }
    })
    .await
}

#[tauri::command]
pub async fn project_binding_apply<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    consent(window, request, false).await
}

#[tauri::command]
pub async fn project_binding_undo<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    consent(window, request, true).await
}

#[cfg(test)]
pub(crate) fn failure_tests(temp: &Path, home: &Path) {
    use ui_manager_core::commands::{apply_project_setup, dispatch_at, prepare_project};
    let root = temp.join("binding-failure");
    let folder = root.join("app/pages");
    fs::create_dir_all(&folder).unwrap();
    fs::write(
        root.join("package.json"),
        r#"{"name":"failure","dependencies":{"nuxt":"^4.6.4"}}"#,
    )
    .unwrap();
    let source = "<template><main>Binding rollback</main></template>\r\n";
    let ids = vec!["one".to_string(), "two".to_string()];
    for id in &ids {
        fs::write(folder.join(format!("{id}.vue")), source).unwrap();
    }
    let plan = prepare_project(&root, home).unwrap();
    apply_project_setup(&root, home, plan["review"].as_str().unwrap()).unwrap();
    dispatch_at(&root, home, "build", &json!({})).unwrap();
    let mut project = Project::open(&root, home).unwrap();
    let id = project.id.clone();
    let lock = root.join(".ui-manager/build.lock");
    // A standalone generator can start, stop or leave a transaction during
    // the native prompt. Do not replace even an apparently abandoned lock.
    let mut observed = Vec::new();
    let mut expected = Vec::new();
    for (name, marker, code) in [
        (
            "build.lock",
            Some(std::process::id().to_string()),
            "BINDING_BUILD_LOCK",
        ),
        (
            "build.lock",
            Some("4294967295".into()),
            "BINDING_BUILD_LOCK",
        ),
        (
            "transaction.json",
            Some("{}".into()),
            "BINDING_GENERATION_PENDING",
        ),
        // A directory is not a regular marker. No privilege changes needed.
        ("transaction.json", None, "BINDING_GENERATOR_UNAVAILABLE"),
    ] {
        let path = root.join(".ui-manager").join(name);
        let plan = project.binding_preview(&id, &ids).unwrap();
        let revision = plan["revision"].as_str().unwrap();
        assert!(!lock.exists());
        let result = project.binding_apply(&id, revision, |_, _| {
            assert!(!path.exists());
            assert!(!lock.exists());
            if let Some(content) = &marker {
                fs::write(&path, content).unwrap();
            } else {
                fs::create_dir(&path).unwrap();
            }
            true
        });
        observed.push([
            result.unwrap_err(),
            project.binding_scan(&id).unwrap_err(),
            project.binding_preview(&id, &ids).unwrap_err(),
            project.binding_undo_preview(&id).unwrap_err(),
        ]);
        expected.push([code; 4]);
        let store = storage::Store::for_desktop(&root, home).unwrap().unwrap();
        assert!(
            store
                .with_binding_guard(|| panic!("active Vue writer"))
                .is_err()
        );
        drop(store);
        if let Some(content) = &marker {
            assert_eq!(&fs::read_to_string(&path).unwrap(), content);
        } else {
            assert_eq!(fs::read_dir(&path).unwrap().count(), 0);
        }
        assert!(journal::read(&project).unwrap().is_none());
        for page in &ids {
            assert_eq!(
                fs::read_to_string(folder.join(format!("{page}.vue"))).unwrap(),
                source
            );
        }
        if marker.is_some() {
            fs::remove_file(&path).unwrap();
        } else {
            fs::remove_dir(&path).unwrap();
        }
        assert!(!lock.exists());
        assert_eq!(
            project
                .binding_apply(&id, revision, |_, _| panic!("consent reused"))
                .unwrap_err(),
            CHANGED
        );
    }
    assert_eq!(
        observed, expected,
        "generator markers are not changed source files"
    );
    let plan = project.binding_preview(&id, &ids).unwrap();
    let revision = plan["revision"].as_str().unwrap();
    journal::TEST_FAULT.with(|f| f.set(1));
    let failed = project.binding_apply(&id, revision, |_, _| true);
    journal::TEST_FAULT.with(|f| f.set(0));
    assert_eq!(failed.unwrap_err(), FAILED);
    assert!(!lock.exists());
    assert!(journal::read(&project).unwrap().is_none());
    for id in &ids {
        assert_eq!(
            fs::read_to_string(folder.join(format!("{id}.vue"))).unwrap(),
            source
        );
    }
    // Simulate a durable interrupted state: the first write completed, while
    // the second target did not change. Opening the app must not recover it.
    let plan = project
        .binding_plan(&id, Some(&ids), false, "fixture")
        .unwrap();
    journal::simulate_interruption(&project, &plan);
    drop(project);
    let mut resumed = Project::open(&root, home).unwrap();
    let id = resumed.id.clone();
    assert_eq!(resumed.describe().unwrap()["bindingRecoveryPending"], true);
    assert_eq!(resumed.binding_preview(&id, &ids).unwrap_err(), INTERRUPTED);
    let recovery = resumed.binding_undo_preview(&id).unwrap();
    assert_eq!(recovery["recovery"], true);
    let revision = recovery["revision"].as_str().unwrap();
    assert_eq!(
        resumed
            .binding_undo(&id, revision, |_, _| false)
            .unwrap_err(),
        CANCELLED
    );
    assert_eq!(
        fs::read_to_string(folder.join("one.vue")).unwrap(),
        plan.changes[0].bound
    );
    let recovery = resumed.binding_undo_preview(&id).unwrap();
    let revision = recovery["revision"].as_str().unwrap();
    resumed
        .binding_undo(&id, revision, |_, op| op == "recover bindings")
        .unwrap();
    assert!(journal::read(&resumed).unwrap().is_none());
    for id in &ids {
        assert_eq!(
            fs::read_to_string(folder.join(format!("{id}.vue"))).unwrap(),
            source
        );
    }
}
