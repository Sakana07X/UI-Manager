//! Desktop authority is one local directory selected by a native dialog. The
//! webview gets only an opaque session ID, never a general filesystem bridge.
pub(crate) mod binding;
pub(crate) mod discovery;
pub(crate) mod intake;
#[cfg(windows)]
pub(crate) mod preview;
pub(crate) mod skill;
#[cfg(not(windows))]
pub(crate) mod preview {
    #[tauri::command]
    pub fn project_preview() -> Result<(), &'static str> {
        Err("PREVIEW_UNAVAILABLE")
    }
    pub fn disconnect() {}
}
use crate::diagnostics::base;
use crate::picker;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};
use ui_manager_core::{commands, storage};

type Result<T> = std::result::Result<T, &'static str>;
const INDEX: &str = include_str!(concat!(env!("OUT_DIR"), "/runtime.json"));
const INVALID: &str = "INVALID_REQUEST";
const MISSING: &str = "DEPENDENCY";

type Files = BTreeMap<String, String>;
pub fn manifest() -> Result<&'static Files> {
    static FILES: OnceLock<Files> = OnceLock::new();
    let files = FILES.get_or_init(|| serde_json::from_str(INDEX).unwrap_or_default());
    if files.is_empty() {
        return Err(MISSING);
    }
    Ok(files)
}

fn no_links(path: &Path) -> Result<()> {
    if !path.is_absolute() {
        return Err(MISSING);
    }
    for part in path.ancestors() {
        match fs::symlink_metadata(part) {
            Ok(info) => {
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if info.file_attributes() & 0x400 != 0 {
                        return Err(MISSING);
                    }
                }
                if info.is_symlink() {
                    return Err(MISSING);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(MISSING),
        }
    }
    Ok(())
}

fn hash(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}
pub fn verified(root: &Path, name: &str) -> Result<Vec<u8>> {
    let expected = manifest()?.get(name).ok_or(MISSING)?;
    let path = root.join(name);
    no_links(&path)?;
    let meta = fs::metadata(&path).map_err(|_| MISSING)?;
    if !meta.is_file() || meta.len() > 128 * 1024 * 1024 {
        return Err(MISSING);
    }
    let bytes = fs::read(path).map_err(|_| MISSING)?;
    if &hash(&bytes) != expected {
        return Err(MISSING);
    }
    Ok(bytes)
}

const STALE: &str = "INVALID_SESSION";
const FAILED: &str = "OPERATION_FAILED";
const CANCELLED: &str = "operation cancelled";
static SELECTED: Mutex<Option<Project>> = Mutex::new(None);

fn error(e: commands::CommandError) -> &'static str {
    match e.code.as_str() {
        "NOT_PROJECT" => "NOT_PROJECT",
        "ASSET_REMOVED" => "ASSET_REMOVED",
        "INVALID_ARGUMENT" => "INVALID_ARGUMENT",
        "STALE_REVISION" => "STALE_REVISION",
        "CONFLICT" => "CONFLICT",
        "DEPENDENCY" => MISSING,
        "TARGET_ERROR" => "TARGET_ERROR",
        "PENDING_BINDINGS" => "PENDING_BINDINGS",
        "PENDING_RECOVERY" => "PENDING_RECOVERY",
        "BLOCKED" => "BLOCKED",
        _ => FAILED,
    }
}

// Always check the executable-adjacent runtime, never a project's dependencies.
fn trusted(base: &Path) -> Result<()> {
    let index = manifest()?;
    if !index.contains_key("bin/node.exe")
        || !index.contains_key("node_modules/@ui-manager/target-vue3/dist/cli.js")
        || base
            .join("packages/target-vue3/dist")
            .try_exists()
            .map_err(|_| MISSING)?
    {
        return Err(MISSING);
    }
    for name in index.keys().filter(|name| {
        name.starts_with("bin/")
            || name.starts_with("node_modules/")
            || name.starts_with("registry/core/shared/")
    }) {
        verified(base, name)?;
    }
    Ok(())
}

#[cfg(windows)]
fn drive(path: &Path) -> Result<()> {
    use std::path::{Component, Prefix};
    use windows::{Win32::Storage::FileSystem::GetDriveTypeW, core::HSTRING};
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return Err(STALE);
    };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else {
        return Err(STALE);
    };
    let root = HSTRING::from(format!("{}:\\", letter as char));
    // SAFETY: root is an owned NUL-terminated drive root. DRIVE_FIXED only.
    if unsafe { GetDriveTypeW(&root) } != 3 {
        return Err(STALE);
    }
    Ok(())
}

fn local(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute()
        || path.parent().is_none()
        || path
            .components()
            .any(|x| matches!(x, std::path::Component::ParentDir))
    {
        return Err(STALE);
    }
    #[cfg(windows)]
    drive(path)?;
    no_links(path).map_err(|_| STALE)?;
    // The data home may not yet exist. Resolve the closest existing ancestor
    // first so a short-name alias cannot defeat the disjoint-root check.
    let mut at = path;
    let mut missing = Vec::new();
    while !at.try_exists().map_err(|_| STALE)? {
        missing.push(at.file_name().ok_or(STALE)?);
        at = at.parent().ok_or(STALE)?;
    }
    let mut resolved = at.canonicalize().map_err(|_| STALE)?;
    for part in missing.into_iter().rev() {
        resolved.push(part)
    }
    let name = resolved.to_str().ok_or(STALE)?;
    if name
        .chars()
        .any(|ch| ch.is_control() || matches!(ch,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
    {
        return Err(STALE);
    }
    Ok(resolved)
}

fn separate(a: &Path, b: &Path) -> Result<()> {
    let a = PathBuf::from(a.to_str().ok_or(STALE)?.to_lowercase());
    let b = PathBuf::from(b.to_str().ok_or(STALE)?.to_lowercase());
    if a.starts_with(&b) || b.starts_with(&a) {
        return Err(STALE);
    }
    Ok(())
}

#[cfg(windows)]
fn directory_key(path: &Path) -> Result<[u32; 3]> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS, GetFileInformationByHandle,
        },
    };
    let folder = fs::File::options()
        .access_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
        .open(path)
        .map_err(|_| STALE)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: folder owns this handle for the duration of the call.
    unsafe { GetFileInformationByHandle(HANDLE(folder.as_raw_handle()), &mut info) }
        .map_err(|_| STALE)?;
    Ok([
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    ])
}
#[cfg(not(windows))]
fn directory_key(_: &Path) -> Result<[u32; 3]> {
    Err(STALE)
}

// The caller chooses a fixed IPC operation, never a filename or directory.
// Both binaries have their own entry in the embedded runtime manifest.
#[derive(Clone, Copy)]
pub(crate) enum Companion {
    Cli,
    Mcp,
}

impl Companion {
    fn operation(self) -> &'static str {
        match self {
            Self::Cli => "show cli",
            Self::Mcp => "show mcp",
        }
    }

    pub(crate) fn record(self, app: &Path, workspace: &Path) -> Result<Value> {
        let name = match self {
            Self::Cli => "ui-manager.exe",
            Self::Mcp => "ui-manager-mcp.exe",
        };
        verified(app, name)?;
        fn display(path: &Path) -> Result<&str> {
            let text = path.to_str().ok_or(FAILED)?;
            Ok(text.strip_prefix(r"\\?\").unwrap_or(text))
        }
        let exe = app.join(name);
        Ok(json!({"command":display(&exe)?,"args":["--workspace-dir",display(workspace)?]}))
    }
}

pub(crate) struct Project {
    root: PathBuf,
    home: PathBuf,
    key: [u32; 3],
    id: String,
    plan: Option<Value>,
    initial_review: Option<(String, Value)>,
    skill_review: Option<String>,
    binding_review: Option<binding::Review>,
    dsh_workspace: Option<(PathBuf, [u32; 3])>,
}
impl Project {
    #[cfg(test)]
    pub(crate) fn open(root: &Path, home: &Path) -> Result<Self> {
        Self::open_entry(root, home, None)
    }
    fn manual(&self) -> Option<&str> {
        let setup = &self.plan.as_ref()?["setup"];
        (setup["basis"] == "manual")
            .then(|| setup["entry"].as_str())
            .flatten()
    }
    fn open_entry(root: &Path, home: &Path, manual: Option<&str>) -> Result<Self> {
        let root = local(root)?;
        let home = local(home)?;
        let app = local(&base()?)?;
        separate(&root, &home)?;
        separate(&root, &app)?;
        separate(&home, &app)?;
        let key = directory_key(&root)?;
        let mut nonce = [0u8; 16];
        getrandom::fill(&mut nonce).map_err(|_| FAILED)?;
        let id = format!("{:032x}", u128::from_le_bytes(nonce));
        let summary = commands::inspect_project_entry(&root, manual).map_err(error)?;
        let plan = if summary["ready"] == false && summary["setup"].is_object() {
            trusted(&app)?;
            let preview = commands::prepare_desktop_entry(&root, &home, manual).map_err(error)?;
            if preview["revision"] != summary["revision"] {
                return Err(STALE);
            }
            Some(preview)
        } else {
            None
        };
        Ok(Self {
            root,
            home,
            key,
            id,
            plan,
            initial_review: None,
            skill_review: None,
            binding_review: None,
            dsh_workspace: None,
        })
    }

    fn check(&self, id: &str) -> Result<()> {
        if self.id != id
            || local(&self.root)? != self.root
            || local(&self.home)? != self.home
            || directory_key(&self.root)? != self.key
        {
            return Err(STALE);
        }
        Ok(())
    }

    fn public(&self, value: Value) -> Result<Value> {
        let text = value.to_string().replace("\\\\", "/").to_lowercase();
        for path in [&self.root, &self.home, &base()?] {
            let path = path
                .to_str()
                .ok_or(STALE)?
                .trim_start_matches(r"\\?\")
                .replace('\\', "/")
                .to_lowercase();
            if text.contains(&path) {
                return Err(FAILED);
            }
        }
        Ok(value)
    }

    pub(crate) fn describe(&self) -> Result<Value> {
        self.check(&self.id)?;
        let mut summary = if self.plan.is_some() {
            commands::inspect_project_entry(&self.root, self.manual())
        } else {
            commands::inspect_project_at(&self.root, &self.home)
        }
        .map_err(error)?;
        if let Some(plan) = &self.plan {
            if summary["revision"] != plan["revision"] || summary["ready"] != false {
                return Err("STALE_REVISION");
            }
            summary = plan.clone()
        }
        self.binding_flags(&mut summary);
        summary["id"] = self.id.clone().into();
        self.public(summary)
    }

    // This is the only explicit export of absolute paths. The main-window
    // renderer receives only the chosen, verified executable and workspace.
    pub(crate) fn handoff(
        &self,
        id: &str,
        program: Companion,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.check(id)?;
        let summary = self.describe()?;
        if summary["readOnly"] == true {
            return Err("ASSET_REMOVED");
        }
        if self.plan.is_some() || summary["ready"] != true {
            return Err("NOT_PROJECT");
        }
        if !approve(&self.root, program.operation()) {
            return Err(CANCELLED);
        }
        self.check(id)?;
        let current = self.describe()?;
        if current["ready"] != true
            || current["readOnly"] == true
            || current["revision"] != summary["revision"]
        {
            return Err(STALE);
        }
        program.record(&base()?, &self.root)
    }

    pub(crate) fn setup(
        &mut self,
        id: &str,
        review: &str,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.check(id)?;
        let plan = self.plan.as_ref().ok_or(STALE)?;
        if review.is_empty()
            || plan["review"] != review
            || !plan["setup"]["files"]
                .as_array()
                .is_some_and(|files| files.iter().any(|f| f == ".ui-manager/generated.json"))
        {
            return Err("STALE_REVISION");
        }
        self.describe()?;
        if !approve(&self.root, "setup project") {
            return Err(CANCELLED);
        }
        trusted(&base()?)?;
        self.check(id)?;
        commands::apply_desktop_entry(&self.root, &self.home, self.manual(), review, || {
            self.check(id).is_ok()
        })
        .map_err(error)?;
        self.plan = None;
        self.describe()
    }

    pub(crate) fn preview_initial_layout(&mut self, id: &str) -> Result<Value> {
        self.check(id)?;
        self.initial_review = None;
        if self.plan.is_some() {
            return Err("NOT_PROJECT");
        }
        let before = self.describe()?;
        if before["readOnly"] == true {
            return Err("ASSET_REMOVED");
        }
        trusted(&base()?)?;
        let preview =
            self.public(commands::preview_initial_layout(&self.root, &self.home).map_err(error)?)?;
        if self.describe()?["revision"] != before["revision"] {
            return Err("STALE_REVISION");
        }
        self.initial_review = Some((
            preview["revision"].as_str().ok_or(FAILED)?.to_owned(),
            before["revision"].clone(),
        ));
        Ok(preview)
    }

    pub(crate) fn confirm_initial_layout(
        &mut self,
        id: &str,
        revision: &str,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.check(id)?;
        let (review, base_revision) = self.initial_review.as_ref().ok_or("STALE_REVISION")?;
        if self.plan.is_some()
            || review != revision
            || self.describe()?["revision"] != *base_revision
        {
            return Err("STALE_REVISION");
        }
        if !approve(&self.root, "initial layout") {
            return Err(CANCELLED);
        }
        self.initial_review = None;
        trusted(&base()?)?;
        self.check(id)?;
        commands::confirm_initial_layout(&self.root, &self.home, revision, || {
            self.check(id).is_ok()
        })
        .map_err(error)?;
        self.describe()
    }

    pub(crate) fn run(
        &self,
        id: &str,
        op: &str,
        payload: Value,
        studio: bool,
        approve: impl FnOnce(&Path, &str) -> bool,
    ) -> Result<Value> {
        self.check(id)?;
        if self.plan.is_some() {
            return Err("NOT_PROJECT");
        }
        let args = validate(op, &payload, studio)?;
        if op == "binding status" {
            trusted(&base()?)?;
            self.check(id)?;
            let evidence =
                commands::dispatch_at(&self.root, &self.home, op, &args).map_err(error)?;
            self.check(id)?;
            return self.public(evidence);
        }
        let summary = self.describe()?;
        if summary["ready"] != true {
            return Err("NOT_PROJECT");
        }
        if summary["readOnly"] == true && !(op == "review pull" && args["includeResolved"] == true)
        {
            return Err("ASSET_REMOVED");
        }
        if !studio
            && !summary["pages"]
                .as_array()
                .ok_or(INVALID)?
                .iter()
                .any(|p| p["id"] == args["pageId"])
        {
            return Err(INVALID);
        }
        if matches!(
            op,
            "studio apply" | "studio save" | "studio undo" | "review add"
        ) && !approve(&self.root, op)
        {
            return Err(CANCELLED);
        }
        if matches!(op, "studio preview" | "studio apply" | "studio undo") {
            trusted(&base()?)?
        }
        self.check(id)?;
        if self.describe()?["revision"] != summary["revision"] {
            return Err("STALE_REVISION");
        }
        let value = commands::dispatch_at(&self.root, &self.home, op, &args).map_err(error)?;
        self.public(value)
    }
}

fn validate(op: &str, payload: &Value, studio: bool) -> Result<Value> {
    let object = payload.as_object().ok_or(INVALID)?;
    if payload.to_string().len() > 512 * 1024 {
        return Err(INVALID);
    }
    if matches!(op, "context" | "studio propose")
        && let Some(layout) = payload.get("layoutId")
        && (!payload["scenario"].is_string()
            || object.contains_key("priority")
            || !layout.as_str().is_some_and(|id| {
                (1..=120).contains(&id.len())
                    && id.as_bytes()[0].is_ascii_lowercase()
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            }))
    {
        return Err(INVALID);
    }
    if studio {
        match op {
            "studio read" if object.is_empty() => {}
            "studio propose"
                if object.len()
                    == 5 + usize::from(object.contains_key("scenario"))
                        + usize::from(object.contains_key("layoutId"))
                    && payload["base"].as_str().is_some_and(|v| {
                        v.len() == 64 && v.bytes().all(|c| c.is_ascii_hexdigit())
                    })
                    && payload["pageId"].as_str().is_some_and(|s| {
                        (1..=64).contains(&s.len())
                            && s.as_bytes()[0].is_ascii_lowercase()
                            && s != "app-shell"
                            && !s.ends_with('-')
                            && s.bytes()
                                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
                    })
                    && payload["title"].as_str().is_some_and(|s| {
                        !s.is_empty()
                            && s.trim() == s
                            && s.len() <= 200
                            && !s.chars().any(|c| c.is_control() || "<>{}".contains(c))
                    })
                    && payload["brief"].as_str().is_some_and(|s| {
                        !s.trim().is_empty() && s.len() <= 1024 && !s.chars().any(char::is_control)
                    })
                    && (!object.contains_key("scenario")
                        || payload["scenario"]
                            .as_str()
                            .and_then(|v| v.strip_prefix("uupm-scenario-"))
                            .is_some_and(|v| {
                                (1..=4).contains(&v.len()) && v.bytes().all(|c| c.is_ascii_digit())
                            }))
                    && matches!(payload["lang"].as_str(), Some("zh" | "en")) => {}
            "studio preview" | "studio save" if payload["base"].is_string() => {}
            "studio apply" | "studio undo"
                if payload["approved"] == true
                    && payload["review"].is_string()
                    && payload["base"].is_string() => {}
            _ => return Err(INVALID),
        }
        return Ok(json!({"payload":payload}));
    }
    let allowed: &[&str] = match op {
        "context" if object.contains_key("brief") => {
            if !payload["base"].is_string()
                || !matches!(payload["lang"].as_str(), Some("zh" | "en"))
                || !payload["brief"].as_str().is_some_and(|s| {
                    !s.trim().is_empty() && s.len() <= 1024 && !s.chars().any(char::is_control)
                })
            {
                return Err(INVALID);
            }
            &[
                "pageId", "base", "brief", "lang", "priority", "scenario", "layoutId",
            ]
        }
        "context" | "binding status" => &["pageId"],
        "review pull" => &["pageId", "cursor", "limit", "includeResolved"],
        "review add"
            if payload["message"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty()) =>
        {
            &["pageId", "slot", "message"]
        }
        _ => return Err(INVALID),
    };
    if !payload["pageId"].is_string()
        || object.iter().any(|(k, v)| {
            !allowed.contains(&k.as_str())
                || if k == "includeResolved" {
                    v != true
                } else if k == "limit" {
                    !v.as_u64().is_some_and(|n| (1..=100).contains(&n))
                } else {
                    !v.as_str().is_some_and(|s| !s.is_empty() && s.len() <= 2048)
                }
        })
    {
        return Err(INVALID);
    }
    Ok(payload.clone())
}

pub fn current() -> Result<Value> {
    let state = SELECTED.lock().map_err(|_| FAILED)?;
    match state.as_ref() {
        Some(p) => p.describe(),
        None => Ok(Value::Null),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Binding {
    project_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Setup {
    project_id: String,
    review: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Operation {
    project_id: String,
    op: String,
    payload: Value,
}

fn parse<T: serde::de::DeserializeOwned, R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    request: &tauri::ipc::Request<'_>,
) -> Result<T> {
    if window.label() != "main" {
        return Err(INVALID);
    }
    let tauri::ipc::InvokeBody::Json(value) = request.body() else {
        return Err(INVALID);
    };
    serde_json::from_value(value.clone()).map_err(|_| INVALID)
}

async fn scoped(
    op: String,
    call: impl FnOnce(&mut Option<Project>) -> Result<Value> + Send + 'static,
) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let start = std::time::Instant::now();
        let mut selected = SELECTED.lock().map_err(|_| FAILED)?;
        let result = call(&mut selected);
        if !op.is_empty() {
            crate::diagnostics::record(&op, result.is_ok(), start);
        }
        result
    })
    .await
    .map_err(|_| FAILED)?
}

#[tauri::command]
pub async fn project_choose<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    crate::diagnostics::no_args(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("choose project".into(), move |selected| {
        discovery::reset()?;
        let Some(path) = std::thread::spawn(move || picker::choose(owner))
            .join()
            .map_err(|_| FAILED)??
        else {
            return Ok(Value::Null);
        };
        let home = storage::home().map_err(|_| FAILED)?;
        discovery::choose(&path, &home, selected)
    })
    .await
}

#[tauri::command]
pub async fn project_setup<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Setup = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("setup project".into(), move |selected| {
        selected
            .as_mut()
            .ok_or(STALE)?
            .setup(&data.project_id, &data.review, |root, op| {
                picker::approve(owner, root, op)
            })
    })
    .await
}

#[tauri::command]
pub async fn preview_initial_layout<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Binding = parse(&window, &request)?;
    scoped("preview initial layout".into(), move |selected| {
        selected
            .as_mut()
            .ok_or(STALE)?
            .preview_initial_layout(&data.project_id)
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InitialLayout {
    project_id: String,
    revision: String,
}
#[tauri::command]
pub async fn confirm_initial_layout<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: InitialLayout = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("initial layout".into(), move |selected| {
        selected.as_mut().ok_or(STALE)?.confirm_initial_layout(
            &data.project_id,
            &data.revision,
            |root, op| picker::approve(owner, root, op),
        )
    })
    .await
}

#[tauri::command]
pub async fn workspace_doctor<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let data: Binding = parse(&window, &request)?;
    scoped("doctor".into(), move |selected| {
        let p = selected.as_ref().ok_or(STALE)?;
        p.check(&data.project_id)?;
        serde_json::to_value(crate::diagnostics::report(&p.root, &base()?)).map_err(|_| FAILED)
    })
    .await
}

async fn run<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
    studio: bool,
) -> Result<Value> {
    let data: Operation = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    let record = if data.op == "binding status"
        || (data.op == "review pull" && data.payload["includeResolved"] == true)
    {
        String::new()
    } else {
        data.op.clone()
    };
    scoped(record, move |selected| {
        selected.as_ref().ok_or(STALE)?.run(
            &data.project_id,
            &data.op,
            data.payload,
            studio,
            |root, op| picker::approve(owner, root, op),
        )
    })
    .await
}

#[tauri::command]
pub async fn studio<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    run(window, request, true).await
}

#[tauri::command]
pub async fn project_review<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    run(window, request, false).await
}

async fn reveal<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
    program: Companion,
) -> Result<Value> {
    let data: Binding = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped(program.operation().into(), move |selected| {
        selected
            .as_ref()
            .ok_or(STALE)?
            .handoff(&data.project_id, program, |root, op| {
                picker::approve(owner, root, op)
            })
    })
    .await
}

#[tauri::command]
pub async fn project_cli<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    reveal(window, request, Companion::Cli).await
}

#[tauri::command]
pub async fn project_mcp<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    reveal(window, request, Companion::Mcp).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_unbound_or_unexpected_inputs() {
        for op in [
            "check",
            "review resolve",
            "source commit",
            "build",
            "history undo",
            "doctor",
        ] {
            assert!(validate(op, &json!({"pageId":"home"}), false).is_err())
        }
        assert!(validate("studio apply", &json!({"base":"1","review":"2"}), true).is_err());
        assert!(validate("review pull", &json!({"pageId":"home","path":"/"}), false).is_err());
        assert!(validate("review pull", &json!({"pageId":"home","limit":101}), false).is_err());
        assert!(
            validate(
                "review pull",
                &json!({"pageId":"home","includeResolved":true}),
                false
            )
            .is_ok()
        );
        assert!(
            validate(
                "review pull",
                &json!({"pageId":"home","includeResolved":"true"}),
                false
            )
            .is_err()
        );
        assert!(
            validate(
                "review pull",
                &json!({"pageId":"home","limit":10,"cursor":"a"}),
                false
            )
            .is_ok()
        );
        assert!(
            serde_json::from_value::<Operation>(
                json!({"projectId":"x","op":"context","payload":{},"path":"elsewhere"})
            )
            .is_err()
        );
        assert!(validate("studio read", &json!({}), true).is_ok());
        let draft = json!({"base":"a".repeat(64),"pageId":"reports","title":"Reports","brief":"Analytics","scenario":"uupm-scenario-7","lang":"en"});
        assert!(validate("studio propose", &draft, true).is_ok());
        assert!(validate("studio propose", &draft, false).is_err());
        let mut selected = draft.clone();
        selected["layoutId"] = "meta-astryx-dashboard".into();
        assert!(validate("studio propose", &selected, true).is_ok());
        selected.as_object_mut().unwrap().remove("title");
        assert!(validate("context", &selected, false).is_ok());
        selected["priority"] = "content".into();
        assert!(validate("context", &selected, false).is_err());
        selected.as_object_mut().unwrap().remove("priority");
        selected.as_object_mut().unwrap().remove("scenario");
        assert!(validate("context", &selected, false).is_err());
        let mut compare = draft.clone();
        compare.as_object_mut().unwrap().remove("scenario");
        assert!(validate("studio propose", &compare, true).is_ok());
        compare["view"] = json!("src/views/new.vue");
        assert!(validate("studio propose", &compare, true).is_err());
        for (key, value) in [
            ("pageId", "../reports"),
            ("title", "<title>"),
            ("view", "src/x.vue"),
            ("scenario", "7"),
            ("layoutId", "../layout"),
            ("base", "old"),
            ("brief", "line\nbreak"),
        ] {
            let mut invalid = draft.clone();
            invalid[key] = json!(value);
            assert!(validate("studio propose", &invalid, true).is_err());
        }
    }
}
