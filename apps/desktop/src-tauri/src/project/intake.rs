//! All entry points here are main-window only. Neither the iframe nor renderer
//! text can supply a source path, output path, staging ID, process or URL.
pub(crate) mod batch;
use super::*;
use serde::Serialize;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Scope {
    Project,
    Global,
}
impl Scope {
    fn native(self) -> &'static str {
        match self {
            Self::Project => "project",
            Self::Global => "user",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Choice {
    scope: Scope,
    project_id: Option<String>,
    name: String,
    author: String,
    license: String,
    notice: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    scope: Scope,
    project_id: Option<String>,
    review: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Library {
    scope: Scope,
    project_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CopyRequest {
    scope: Scope,
    project_id: String,
    id: String,
    kind: String,
    sha256: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Search {
    project_id: String,
    query: String,
    limit: u8,
    lang: String,
}

fn safe(label: &str) -> bool {
    !label.trim().is_empty()
        && !label.chars().any(|c| {
            c.is_control() || matches!(c,'<'|'>'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
        })
}

fn valid_notice(license: &str, author: &str, note: &str) -> bool {
    if note.len() > 65536 || !note.contains(author) {
        return false;
    }
    let body = note
        .replace(',', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase();
    license_terms(license, &body)
}

fn license_terms(license: &str, body: &str) -> bool {
    let has = |terms: &[&str]| terms.iter().all(|s| body.contains(s));
    match license {
        "MIT" => {
            has(&["copyright", "permission is hereby granted"])
                && (has(&["without warranty"]) || has(&["provided", "as is"]))
        }
        "Apache-2.0" => has(&[
            "apache license version 2.0",
            "terms and conditions for use reproduction and distribution",
            "grant of copyright license",
        ]),
        "BSD-2-Clause" | "BSD-3-Clause" => {
            has(&[
                "redistribution and use in source and binary forms",
                "redistributions of source code must retain",
                "redistributions in binary form must reproduce",
                "this list of conditions",
                "following disclaimer",
            ]) && has(&["neither the name"]) == (license == "BSD-3-Clause")
                && has(&["endorse or promote"]) == (license == "BSD-3-Clause")
        }
        "ISC" => has(&[
            "permission to use copy modify",
            "distribute this software",
            "disclaims all warranties",
        ]),
        "CC-BY-4.0" => has(&[
            "creative commons",
            "attribution 4.0 international",
            "licensed rights",
            "license conditions",
        ]),
        _ => false,
    }
}

impl Choice {
    fn args(&self) -> Result<Value> {
        if self.name.len() > 96
            || !self.name.starts_with(|c: char| c.is_ascii_lowercase())
            || !self
                .name
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
            || !safe(&self.author)
            || self.author.encode_utf16().count() > 256
        {
            return Err("INVALID_ARGUMENT");
        }
        let mut v = json!({"scope":self.scope.native(),"name":self.name,"author":self.author,"license":self.license});
        match (self.license.as_str(), &self.notice) {
            ("owned", None) => {}
            (license, Some(note)) if valid_notice(license, &self.author, note) => {
                v["notice"] = json!(note)
            }
            _ => return Err("RIGHTS_REQUIRED"),
        }
        Ok(v)
    }
}

#[derive(Clone, PartialEq, Eq)]
struct Target {
    scope: Scope,
    session: Option<String>,
    root: PathBuf,
    home: PathBuf,
    revision: Value,
    directory: Option<[u32; 3]>,
}
fn destination(
    scope: Scope,
    id: Option<&str>,
    selected: Option<&Project>,
    home: &Path,
) -> Result<Target> {
    let home = local(home)?;
    separate(&home, &local(&base()?)?)?;
    let (root, revision) = match (scope, id, selected) {
        (Scope::Project, Some(id), Some(p)) => {
            p.check(id)?;
            let summary = p.describe()?;
            if summary["readOnly"] == true {
                return Err("ASSET_REMOVED");
            }
            if summary["ready"] != true || p.home != home {
                return Err(STALE);
            }
            (p.root.clone(), summary["revision"].clone())
        }
        // The core treats equal roots as a personal library only. This never
        // borrows an unrelated project as a fake workspace for global imports.
        (Scope::Global, None, _) => (home.clone(), Value::Null),
        _ => return Err(STALE),
    };
    Ok(Target {
        scope,
        session: id.map(str::to_owned),
        directory: match scope {
            Scope::Project => Some(selected.ok_or(STALE)?.key),
            Scope::Global => None,
        },
        root,
        home,
        revision,
    })
}

fn native(scope: Scope, id: Option<&str>, selected: Option<&Project>) -> Result<Target> {
    destination(scope, id, selected, &storage::home().map_err(|_| FAILED)?)
}

fn verify_tools() -> Result<()> {
    let app = base()?;
    for file in [
        "bin/node.exe",
        "tools/sync/cli.mjs",
        "tools/sync/private.mjs",
        "tools/sync/convert.mjs",
        "tools/sync/io.mjs",
        "tools/sync/tokens.mjs",
        "tools/sync/svg.mjs",
        "schemas/validate.mjs",
        "schemas/asset.schema.json",
    ] {
        verified(&app, file)?;
    }
    for name in manifest()?
        .keys()
        .filter(|name| name.starts_with("node_modules/"))
    {
        verified(&app, name)?;
    }
    Ok(())
}

impl Target {
    fn call(&self, op: &str, args: &Value, path: Option<&Path>) -> Result<Value> {
        if local(&self.root)? != self.root || local(&self.home)? != self.home {
            return Err(STALE);
        }
        verify_tools()?;
        if let Some(expected) = self.directory
            && directory_key(&self.root)? != expected
        {
            return Err(STALE);
        }
        commands::private_intake(&self.root, &self.home, op, args, path).map_err(|e| {
            match e.code.as_str() {
                "INVALID_INPUT" => "INVALID_INPUT",
                "INVALID_STAGE" => "INVALID_STAGE",
                "WRONG_WORKSPACE" => "WRONG_WORKSPACE",
                "UNVERIFIED_PROVENANCE" => "UNVERIFIED_PROVENANCE",
                "MATERIAL_REQUIRES_CONVERSION" => "MATERIAL_REQUIRES_CONVERSION",
                "UNSUPPORTED_PRIVATE_KIND" => "UNSUPPORTED_PRIVATE_KIND",
                "MIT_NOTICE_REQUIRED" => "MIT_NOTICE_REQUIRED",
                "INVALID_CANDIDATE" => "INVALID_CANDIDATE",
                "INVALID_SCOPE" => "INVALID_SCOPE",
                "CUSTOM_ICON_PROJECT_ONLY" => "CUSTOM_ICON_PROJECT_ONLY",
                "UNSAFE_CONTENT" => "UNSAFE_CONTENT",
                "INVALID_SOURCE" => "INVALID_SOURCE",
                "INPUT_TOO_LARGE" => "INPUT_TOO_LARGE",
                _ => error(e),
            }
        })
    }

    fn list(&self) -> Result<Value> {
        let mut result = self.call("list", &json!({"scope":self.scope.native()}), None)?;
        let rows = result["items"].as_array_mut().ok_or(FAILED)?;
        for item in rows {
            if item["scope"] != self.scope.native() {
                return Err(FAILED);
            }
            item["scope"] = json!(self.scope);
        }
        Ok(result)
    }
}

struct Pending {
    target: Target,
    created: Instant,
    review: String,
    staging: String,
    id: String,
    status: String,
}
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
static CLEANUP: Mutex<Vec<Pending>> = Mutex::new(Vec::new());

fn retry(
    queue: &mut Vec<Pending>,
    items: impl IntoIterator<Item = Pending>,
    discard: impl Fn(&Pending) -> Result<()>,
) {
    queue.extend(items);
    queue.retain(|item| discard(item).is_err());
}

// Retired reviews can only be cancelled, using their original target and nonce.
fn retire(items: impl IntoIterator<Item = Pending>) {
    let mut queue = CLEANUP.lock().unwrap_or_else(|e| e.into_inner());
    retry(&mut queue, items, Pending::cancel);
}

impl Pending {
    fn args(&self) -> Value {
        json!({"stagingId":self.staging})
    }
    fn cancel(&self) -> Result<()> {
        self.target.call("cancel", &self.args(), None).map(|_| ())
    }
    fn check(&self, target: &Target, review: &str) -> Result<()> {
        if self.target != *target
            || self.review != review
            || self.created.elapsed() > Duration::from_secs(20 * 60)
        {
            return Err("INVALID_STAGE");
        }
        Ok(())
    }
}

pub(super) fn on_switch(_previous: Option<&Project>) -> Result<()> {
    let mut single = PENDING.lock().map_err(|_| FAILED)?;
    batch::clear(&mut single)
}

// Never wait on an in-flight OS dialog while the event loop exits.
pub(crate) fn on_exit() {
    if let Ok(mut single) = PENDING.try_lock() {
        let _ = batch::clear(&mut single);
    }
}

fn source_leaf(path: &Path, scope: Scope, candidate: bool) -> Result<&str> {
    let leaf = path
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| safe(s))
        .ok_or(INVALID)?;
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .ok_or(INVALID)?
        .to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "svg" | "css" | "hex" | "json" | "txt" | "md" | "html" | "vue"
    ) || (candidate && ext != "json")
    {
        return Err("INVALID_INPUT");
    }
    if ext == "svg" && scope != Scope::Project {
        return Err("CUSTOM_ICON_PROJECT_ONLY");
    }
    let bytes = fs::metadata(path).map_err(|_| INVALID)?.len();
    if bytes == 0 || bytes > if candidate { 262_144 } else { 1_048_576 } {
        return Err("INVALID_INPUT");
    }
    Ok(leaf)
}

fn stage(
    target: Target,
    choice: Option<&Choice>,
    review: Option<&str>,
    path: &Path,
) -> Result<Value> {
    let path = local(path)?;
    let leaf = source_leaf(&path, target.scope, choice.is_none())?;
    let mut pending = PENDING.lock().map_err(|_| FAILED)?;
    let nonce = fresh_review()?;
    let preview = if let Some(choice) = choice {
        if choice.scope != target.scope || choice.project_id != target.session {
            return Err(STALE);
        }
        let args = choice.args()?;
        retire(pending.take());
        target.call("stage", &args, Some(&path))?
    } else {
        let old = pending.as_ref().ok_or("INVALID_STAGE")?;
        old.check(&target, review.ok_or(INVALID)?)?;
        if old.status != "material-only" {
            return Err(INVALID);
        }
        target.call("candidate", &old.args(), Some(&path))?
    };
    record_preview(
        target,
        &mut pending,
        preview,
        leaf,
        choice.map(|c| c.name.as_str()),
        nonce,
    )
}

fn fresh_review() -> Result<String> {
    let mut nonce = [0; 16];
    getrandom::fill(&mut nonce).map_err(|_| FAILED)?;
    Ok(format!("{:032x}", u128::from_le_bytes(nonce)))
}

fn check_copy(target: &Target, data: &CopyRequest) -> Result<()> {
    if data.scope != Scope::Project
        || target.scope != Scope::Project
        || target.session.as_deref() != Some(data.project_id.as_str())
        || !matches!(
            data.kind.as_str(),
            "palette" | "decision" | "recipe" | "transition"
        )
        || !data.id.starts_with(|c: char| c.is_ascii_lowercase())
        || data.id.len() > 96
        || !data
            .id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        || data.sha256.len() != 64
        || !data
            .sha256
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    {
        return Err(INVALID);
    }
    Ok(())
}

fn copy_selected(target: Target, data: &CopyRequest) -> Result<Value> {
    check_copy(&target, data)?;
    let nonce = fresh_review()?;
    let args = json!({"id":data.id, "kind":data.kind, "sha256":data.sha256});
    let mut pending = PENDING.lock().map_err(|_| FAILED)?;
    let preview = target.call("copy", &args, None)?;
    if preview["copiedFrom"] != "global" || preview["id"] != data.id || preview["kind"] != data.kind
    {
        return Err("UNVERIFIED_PROVENANCE");
    }
    retire(pending.take());
    record_preview(
        target,
        &mut pending,
        preview,
        &format!("{}.json", data.id),
        None,
        nonce,
    )
}

fn record_preview(
    target: Target,
    pending: &mut Option<Pending>,
    mut preview: Value,
    leaf: &str,
    name: Option<&str>,
    review: String,
) -> Result<Value> {
    if preview["scope"] != target.scope.native() {
        return Err("INVALID_SCOPE");
    }
    let staging = preview
        .as_object_mut()
        .ok_or(FAILED)?
        .remove("stagingId")
        .ok_or(FAILED)?;
    let staging = staging
        .as_str()
        .filter(|s| s.len() == 64 && s.bytes().all(|v| v.is_ascii_hexdigit()))
        .ok_or(FAILED)?;
    let id = preview["id"]
        .as_str()
        .filter(|s| safe(s) && s.len() <= 128)
        .ok_or(FAILED)?
        .to_owned();
    let status = preview["status"].as_str().ok_or(FAILED)?.to_owned();
    preview["scope"] = json!(target.scope);
    preview["review"] = json!(review);
    preview["fileName"] = json!(leaf);
    preview["sizeBytes"] = preview["bytes"].clone();
    preview["digest"] = preview["sourceSha256"].clone();
    preview["name"] = name.map_or_else(|| json!(id), |s| json!(s));
    *pending = Some(Pending {
        target,
        review,
        staging: staging.to_owned(),
        created: Instant::now(),
        id,
        status,
    });
    Ok(preview)
}

fn finish(
    target: &Target,
    review: &str,
    cancel: bool,
    approve: impl FnOnce(&Path, &str, bool) -> bool,
) -> Result<Value> {
    retire([]);
    let mut pending = PENDING.lock().map_err(|_| FAILED)?;
    let old = pending.as_ref().ok_or("INVALID_STAGE")?;
    if old.target != *target || old.review != review {
        return Err("INVALID_STAGE");
    }
    if cancel {
        old.cancel()?;
        *pending = None;
        return Ok(json!({"status":"cancelled"}));
    }
    authorize(old, target, review, approve)?;
    let v = target.call("commit", &old.args(), None)?;
    let result = json!({"scope":target.scope,"status":v["status"],"id":v["id"],
        "paths":v["paths"],"cleanupWarning":v["cleanupWarning"] == true});
    if v["stageCleanupPending"] == true {
        retire(pending.take());
    } else {
        *pending = None;
    }
    Ok(result)
}

fn authorize(
    old: &Pending,
    target: &Target,
    review: &str,
    approve: impl FnOnce(&Path, &str, bool) -> bool,
) -> Result<()> {
    old.check(target, review)?;
    match old.status.as_str() {
        "ready" => {}
        "material-only" => return Err("MATERIAL_REQUIRES_CONVERSION"),
        _ => return Err("CONFLICT"),
    }
    let global = target.scope == Scope::Global;
    let destination = target.root.join(if global {
        "user-registry"
    } else {
        ".ui-manager/overrides"
    });
    no_links(&destination)?;
    if !approve(&destination, &old.id, global) {
        return Err(CANCELLED);
    }
    if !global
        && commands::inspect_project(&target.root).map_err(error)?["revision"] != target.revision
    {
        return Err("STALE_REVISION");
    }
    old.check(target, review)
}

fn picked(owner: isize, pick: picker::Pick) -> Result<Option<PathBuf>> {
    std::thread::spawn(move || picker::select(owner, pick))
        .join()
        .map_err(|_| FAILED)?
}

#[tauri::command]
pub async fn intake_choose<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Choice = parse(&window, &request)?;
    data.args()?;
    let owner = picker::owner(&window)?;
    scoped("intake stage".into(), move |selected| {
        let target = native(data.scope, data.project_id.as_deref(), selected.as_ref())?;
        let Some(path) = picked(owner, picker::Pick::Asset)? else {
            return Ok(Value::Null);
        };
        stage(target, Some(&data), None, &path)
    })
    .await
}

#[tauri::command]
pub async fn intake_copy<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: CopyRequest = parse(&window, &request)?;
    scoped("intake copy".into(), move |selected| {
        let target = native(data.scope, Some(&data.project_id), selected.as_ref())?;
        copy_selected(target, &data)
    })
    .await
}

#[tauri::command]
pub async fn intake_candidate<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Request = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("intake candidate".into(), move |selected| {
        let target = native(data.scope, data.project_id.as_deref(), selected.as_ref())?;
        {
            let pending = PENDING.lock().map_err(|_| FAILED)?;
            let old = pending.as_ref().ok_or("INVALID_STAGE")?;
            old.check(&target, &data.review)?;
            if old.status != "material-only" {
                return Err(INVALID);
            }
        }
        let Some(path) = picked(owner, picker::Pick::Candidate)? else {
            return Ok(Value::Null);
        };
        stage(target, None, Some(&data.review), &path)
    })
    .await
}

#[tauri::command]
pub async fn intake_commit<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Request = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("intake commit".into(), move |selected| {
        let dest = native(data.scope, data.project_id.as_deref(), selected.as_ref())?;
        finish(&dest, &data.review, false, |root, id, global| {
            picker::approve_import(owner, root, id, global)
        })
    })
    .await
}

#[tauri::command]
pub async fn intake_cancel<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Request = parse(&window, &request)?;
    scoped("intake cancel".into(), move |selected| {
        let dest = native(data.scope, data.project_id.as_deref(), selected.as_ref())?;
        finish(&dest, &data.review, true, |_, _, _| false)
    })
    .await
}

#[tauri::command]
pub async fn intake_list<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Library = parse(&window, &request)?;
    scoped("intake list".into(), move |selected| {
        native(data.scope, data.project_id.as_deref(), selected.as_ref())?.list()
    })
    .await
}

fn icon_search(p: &Project, request: Search) -> Result<Value> {
    p.check(&request.project_id)?;
    if request.limit != 30
        || !matches!(request.lang.as_str(), "zh" | "en")
        || request.query.len() > 256
        || request.query.chars().any(char::is_control)
        || p.describe()?["ready"] != true
    {
        return Err(INVALID);
    }
    let result = commands::dispatch_at(
        &p.root,
        &p.home,
        "icon search",
        &json!({"query":request.query,"lang":request.lang,"limit":30}),
    )
    .map_err(error)?;
    p.public(result)
}

#[tauri::command]
pub async fn project_icon_search<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Search = parse(&window, &request)?;
    scoped("icon search".into(), move |selected| {
        icon_search(selected.as_ref().ok_or(STALE)?, data)
    })
    .await
}

#[cfg(test)]
pub(crate) fn acceptance(p: &Project, scratch: &Path) {
    assert!(scratch.parent().unwrap().ends_with("windows-stage-test"));
    let work = scratch.join("imported");
    let home = scratch.join("private-data");
    for file in [".ui-manager.json", ".ui-manager/lock.json"] {
        let path = work.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::copy(p.root.join(file), path).unwrap();
    }
    let other = Project::open(&work, &home).unwrap();
    let project = destination(Scope::Project, Some(&other.id), Some(&other), &home).unwrap();
    assert!(destination(Scope::Project, Some(&p.id), Some(&other), &home).is_err());
    assert!(destination(Scope::Global, Some(&other.id), Some(&other), &home).is_err());
    let user = destination(Scope::Global, None, None, &home).unwrap();
    let choice = |target: &Target, name: &str| Choice {
        scope: target.scope,
        project_id: target.session.clone(),
        name: name.into(),
        author: "Workshop".into(),
        license: "owned".into(),
        notice: None,
    };
    let prepare = |target: &Target, name: &str, file: &Path| {
        stage(target.clone(), Some(&choice(target, name)), None, file).unwrap()
    };
    let ticket = |v: &Value| v["review"].as_str().unwrap().to_owned();

    let svg = scratch.join("mark.svg");
    fs::write(&svg,r#"<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><script>unsupported()</script></svg>"#).unwrap();
    assert!(stage(user.clone(), Some(&choice(&user, "mark")), None, &svg).is_err());
    let icon = prepare(&project, "round-mark", &svg);
    assert_eq!(icon["id"], "custom:round-mark");
    assert_eq!(icon["status"], "ready");
    assert!(icon.get("stagingId").is_none());
    assert!(!icon.to_string().contains("windows-stage-test"));
    let token = ticket(&icon);
    let output = work.join(".ui-manager/overrides/icons/round-mark.svg");
    assert!(finish(&user, &token, false, |_, _, _| panic!()).is_err());
    assert_eq!(
        finish(&project, &token, false, |_, _, _| false).unwrap_err(),
        CANCELLED
    );
    assert!(!output.exists());
    let committed = finish(&project, &token, false, |path, id, global| {
        !global && id == "custom:round-mark" && path.ends_with(".ui-manager/overrides")
    })
    .unwrap();
    assert_eq!(committed["status"], "committed");
    assert!(!fs::read_to_string(&output).unwrap().contains("script"));
    assert!(finish(&project, &token, false, |_, _, _| panic!()).is_err());
    let hits = icon_search(
        &other,
        Search {
            project_id: other.id.clone(),
            query: "round-mark".into(),
            limit: 30,
            lang: "en".into(),
        },
    )
    .unwrap();
    assert!(
        hits["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["id"] == "custom:round-mark"),
        "missing private icon"
    );
    let duplicate = prepare(&project, "round-mark", &svg);
    assert_eq!(duplicate["status"], "duplicate");
    assert!(finish(&project, &ticket(&duplicate), false, |_, _, _| panic!()).is_err());
    on_switch(Some(&other)).unwrap();
    assert!(finish(&project, &ticket(&duplicate), false, |_, _, _| panic!()).is_err());

    let token_file = scratch.join("skin.hex");
    fs::write(&token_file, "#2357A4").unwrap();
    let theme = prepare(&user, "mist", &token_file);
    assert_eq!(theme["scope"], "global");
    assert_eq!(theme["kind"], "palette");
    let token = ticket(&theme);
    PENDING.lock().unwrap().as_mut().unwrap().created -= Duration::from_secs(1201);
    assert_eq!(
        finish(&user, &token, false, |_, _, _| panic!()).unwrap_err(),
        "INVALID_STAGE"
    );
    finish(&user, &token, true, |_, _, _| panic!()).unwrap();
    let theme = prepare(&user, "mist", &token_file);
    finish(&user, &ticket(&theme), false, |path, _, global| {
        global && path.ends_with("user-registry")
    })
    .unwrap();
    assert!(
        !work
            .join(".ui-manager/overrides/palettes/mist.palette.json")
            .exists()
    );
    assert!(
        home.join("user-registry/palettes/mist.palette.json")
            .is_file()
    );
    let global = user.list().unwrap();
    assert_eq!(global["items"][0]["id"], "mist");
    assert_eq!(global["items"][0]["scope"], "global");
    let local = project.list().unwrap();
    assert_eq!(local["items"][0]["id"], "custom:round-mark");
    assert_eq!(local["items"][0]["scope"], "project");

    fs::write(&token_file, "#C15520").unwrap();
    let conflict = prepare(&user, "mist", &token_file);
    assert_eq!(conflict["status"], "conflict");
    assert!(finish(&user, &ticket(&conflict), false, |_, _, _| panic!()).is_err());
    let staged = home.join("staging/private").join(format!(
        "{}.json",
        PENDING.lock().unwrap().as_ref().unwrap().staging
    ));
    assert!(staged.is_file());
    on_exit();
    assert!(!staged.exists());
    assert_eq!(global, user.list().unwrap());

    let palette = &global["items"][0];
    assert_eq!(palette["copyable"], true);
    let mut data = CopyRequest {
        scope: Scope::Project,
        project_id: other.id.clone(),
        id: "mist".into(),
        kind: "palette".into(),
        sha256: "0".repeat(64),
    };
    assert!(copy_selected(project.clone(), &data).is_err());
    data.sha256 = palette["sha256"].as_str().unwrap().into();
    assert!(copy_selected(user.clone(), &data).is_err());
    let copy = copy_selected(project.clone(), &data).unwrap();
    let file = work.join(".ui-manager/overrides/palettes/mist.palette.json");
    assert_eq!(copy["copiedFrom"], "global");
    assert_eq!(copy["scope"], "project");
    assert_eq!(copy["status"], "ready");
    assert!(!file.exists());
    let review = ticket(&copy);
    assert_eq!(
        finish(&project, &review, false, |_, _, _| false).unwrap_err(),
        CANCELLED
    );
    assert!(!file.exists());
    finish(&project, &review, false, |_, _, global| !global).unwrap();
    assert!(file.is_file());
    assert_eq!(global, user.list().unwrap());

    let source = scratch.join("guide.txt");
    fs::write(&source, "<script>skip this</script> Fade in for 160ms.").unwrap();
    let material = prepare(&project, "faint", &source);
    assert_eq!(material["status"], "material-only");
    assert!(!material["material"].as_str().unwrap().contains("skip this"));
    assert!(finish(&project, &ticket(&material), false, |_, _, _| panic!()).is_err());
    let json = scratch.join("faint.json");
    let candidate = material["handoff"]
        .as_str()
        .unwrap()
        .lines()
        .find_map(|line| line.strip_prefix("Example: "))
        .unwrap();
    fs::write(&json, candidate).unwrap();
    let result = stage(project.clone(), None, Some(&ticket(&material)), &json).unwrap();
    assert_eq!(result["status"], "ready");
    assert_eq!(result["materialSha256"], material["digest"]);
    assert_ne!(ticket(&result), ticket(&material));
    assert!(finish(&project, &ticket(&material), false, |_, _, _| panic!()).is_err());
    finish(&project, &ticket(&result), false, |_, _, global| !global).unwrap();
    assert!(
        work.join(".ui-manager/overrides/transitions/faint.transition.json")
            .is_file()
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requests_never_accept_paths_or_staging_ids() {
        for key in [
            "path",
            "input",
            "workspace",
            "home",
            "url",
            "stagingId",
            "file",
            "command",
        ] {
            let mut input =
                json!({"scope":"global","author":"Owner","license":"owned","name":"ink"});
            input[key] = json!("not-a-filename");
            assert!(serde_json::from_value::<Choice>(input).is_err());
        }
        assert!(
            serde_json::from_value::<Request>(json!({"scope":"user","review":"fake"})).is_err()
        );
        for (name, license) in [
            ("../palette", "owned"),
            ("safe", "MIT"),
            ("unsafe", "unchecked"),
        ] {
            let choice: Choice = serde_json::from_value(
                json!({"scope":"global","author":"Owner","license":license,"name":name}),
            )
            .unwrap();
            assert!(choice.args().is_err());
        }
    }
}
