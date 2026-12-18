//! Desktop authority is one local directory selected by a native dialog. The
//! webview gets only an opaque session ID, never a general filesystem bridge.
pub(crate) mod binding;
mod boundary;
pub(crate) mod discovery;
pub(crate) mod history;
pub(crate) mod intake;
mod ipc;
mod operations;
#[cfg(windows)]
pub(crate) mod preview;
pub(crate) mod skill;
#[cfg(test)]
mod tests;
mod trust;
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
pub use ipc::*;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};
use trust::{directory_key, local, no_links, separate, trusted};
pub use trust::{manifest, verified};
use ui_manager_core::{commands, storage, storage::hash};

type Result<T> = std::result::Result<T, &'static str>;
const INVALID: &str = "INVALID_REQUEST";
const MISSING: &str = "DEPENDENCY";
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

pub(crate) struct Project {
    root: PathBuf,
    home: PathBuf,
    key: [u32; 3],
    id: String,
    plan: Option<Value>,
    initial_review: Option<(String, Value)>,
    skill_review: Option<String>,
    binding_review: Option<binding::Review>,
    skill_workspace: Option<(PathBuf, [u32; 3])>,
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
        Self::load(root, home, manual, false)
    }
    fn load(root: &Path, home: &Path, manual: Option<&str>, managed: bool) -> Result<Self> {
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
        if managed && summary["ready"] != true {
            return Err(STALE);
        }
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
            skill_workspace: None,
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
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Binding {
    project_id: String,
}

pub(crate) fn parse<T: serde::de::DeserializeOwned, R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    request: &tauri::ipc::Request<'_>,
) -> Result<T> {
    if window.label() != "main" {
        return Err(INVALID);
    }
    let tauri::ipc::InvokeBody::Json(value) = request.body() else {
        return Err(INVALID);
    };
    if !value.is_object() {
        return Err(INVALID);
    }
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
        if matches!(op.as_str(), "choose project" | "setup project")
            && let (Some(project), Ok(summary)) = (&*selected, &result)
            && summary["ready"] == true
        {
            history::remember(project, summary);
        }
        if !op.is_empty() {
            crate::diagnostics::record(&op, result.is_ok(), start);
        }
        result
    })
    .await
    .map_err(|_| FAILED)?
}
