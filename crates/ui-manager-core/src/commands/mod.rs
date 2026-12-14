//! Shared, project-scoped command boundary for local entry points.
use crate::storage::{Store, atomic_write};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Instant,
};

mod args;
mod bridge;
mod context;
mod details;
mod init;
mod io;
mod proposal;
mod review;
mod review_projection;
mod studio;
mod task;
mod verify;
mod web;
mod workspace;
use args::*;
pub use bridge::private_intake;
use io::*;
pub(crate) use workspace::vue_view;
pub use workspace::{
    BindingCandidate, apply_desktop_entry, apply_project_entry, apply_project_setup,
    confirm_initial_layout, desktop_binding_candidates, inspect_project, inspect_project_at,
    inspect_project_entry, is_binding_view, prepare_desktop_entry, prepare_project,
    prepare_project_entry, preview_initial_layout, project_entries,
};

#[derive(Debug)]
pub struct CommandError {
    pub code: String,
    pub message: String,
    pub details: Value,
}
impl CommandError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            details: Value::Null,
        }
    }
    pub fn exit_code(&self) -> u8 {
        match self.code.as_str() {
            "BLOCKED" | "CONFLICT" | "STALE_REVISION" | "STALE_CURSOR" => 2,
            _ => 1,
        }
    }
}
impl std::fmt::Display for CommandError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl std::error::Error for CommandError {}
impl From<std::io::Error> for CommandError {
    fn from(e: std::io::Error) -> Self {
        Self::new("IO", e.to_string())
    }
}
impl From<serde_json::Error> for CommandError {
    fn from(e: serde_json::Error) -> Self {
        Self::new("INVALID_JSON", e.to_string())
    }
}
type Result<T> = std::result::Result<T, CommandError>;

fn invalid(message: impl Into<String>) -> CommandError {
    CommandError::new("INVALID_ARGUMENT", message)
}
fn build(store: &Store, brief: &Value, a: &Value) -> Result<Value> {
    if a["refresh"] == true {
        let lock = if brief["target"] == "vue3" {
            bridge::vue(&store.root, "snapshot", None)?
        } else {
            web::lock(store, brief)?
        };
        if io::brief(&store.root)? != *brief {
            return Err(CommandError::new(
                "CONFLICT",
                "Brief changed before refresh",
            ));
        }
        store.save(brief, &lock)?;
    }
    let result = if brief["target"] == "vue3" {
        workspace::compile_vue(store, brief)?
    } else {
        web::compile(store, brief, false)?
    };
    if io::brief(&store.root)? != *brief {
        return Err(CommandError::new("CONFLICT", "Brief changed during build"));
    }
    store.checkpoint()?;
    let files = array(&result["changed"]);
    let mut summary = json!({"build":"ok","rev":context::revision(store,brief,a)?,"changed":files});
    if files.len() > 5 && a["details"] != true {
        summary.as_object_mut().unwrap().remove("changed");
        summary["changedCount"] = files.len().into();
    }
    if !array(&result["pending"]).is_empty() {
        summary["pending"] = result["pending"].clone()
    }
    let usage = store.usage()?;
    if usage.large_brief || usage.optional_downloads_paused {
        summary["storageWarning"] = json!(usage)
    }
    Ok(summary)
}
fn execute(s: &Store, op: &str, a: &Value, b: &Value, task: Option<&Value>) -> Result<Value> {
    if op == "compose" {
        let data = assets(s, b)?;
        let index = crate::search::SearchIndex::memory(&data).map_err(invalid)?;
        let mut output = crate::compose::resolve(
            b,
            required(a, "pageId")?,
            a["recipeId"].as_str(),
            a["query"].as_str().unwrap_or(""),
            &index,
            &data,
        )
        .map_err(invalid)?;
        output["preview"] = true.into();
        return Ok(output);
    }
    if let Some(id) = a["pageId"].as_str() {
        page(b, id)?;
    }
    match op {
        "studio read" | "studio preview" | "studio apply" | "studio save" | "studio undo"
        | "studio propose" => studio::execute(s, op, a, b),
        "build" if a["refresh"] == true => s.with_input_rollback(|| build(s, b, a)),
        "build" => build(s, b, a),
        "history undo" => {
            let restored = s.undo()?;
            Ok(json!({"restored":restored,"rebuildRequired":restored}))
        }
        "context" if a.get("brief").is_some() => proposal::existing(s, b, a),
        "context" => context::context(s, b, a),
        "stats" => Ok(task::stats(task.ok_or_else(|| invalid("Missing task"))?)),
        "icon search" => details::icon_search(s, b, a),
        "motion get" => details::motion(s, b, a),
        "review pull" => review::pull(s, a),
        "review add" => review::add(s, b, a),
        "review resolve" => review::resolve(s, b, a),
        "check" => verify::check(s, b, a),
        "hook" => verify::hook(s, b, a),
        _ => Err(invalid("Unsupported operation")),
    }
}
fn run(s: &Store, op: &str, a: &mut Value) -> Result<Value> {
    if op == "new" {
        return init::create(s, a);
    }
    if matches!(op, "source stage" | "source commit" | "source candidate") {
        return bridge::source(s, op, a);
    }
    let b = brief(&s.root)?;
    let task = task::bind(s, &b, op, a)?;
    let mut result = execute(s, op, a, &b, task.as_ref());
    if let Ok(output) = &mut result
        && task.is_some()
    {
        output["task"] = a["task"].clone()
    }
    if let Some(task) = task
        && op != "stats"
    {
        task::count(s, op, a, task, &result)?
    }
    result
}
pub fn dispatch(workspace: &Path, command: &str, args: &Value) -> Result<Value> {
    dispatch_impl(workspace, None, command, args)
}
/// The native host supplies its own isolated state root, never an argument from project data.
pub fn dispatch_at(workspace: &Path, home: &Path, command: &str, args: &Value) -> Result<Value> {
    if !home.is_absolute()
        || !matches!(
            command,
            "build"
                | "binding status"
                | "check"
                | "context"
                | "stats"
                | "compose"
                | "review pull"
                | "review add"
                | "review resolve"
                | "icon search"
                | "motion get"
                | "history undo"
                | "studio read"
                | "studio propose"
                | "studio apply"
                | "studio save"
                | "studio undo"
                | "studio preview"
        )
    {
        return Err(invalid("Invalid native operation or data root"));
    }
    if command == "review pull" && args.get("includeResolved").is_some() {
        return review_projection::read_projection(workspace, home, args);
    }
    let mut native = args.clone();
    if !native.is_object() {
        return Err(invalid("Object required"));
    }
    native["entry"] = "desktop".into();
    dispatch_impl(workspace, Some(home), command, &native)
}
fn retired(root: &Path) -> Result<bool> {
    let key = ".ui-manager/lock.json";
    if !under(root, key)?.try_exists()? {
        return Ok(false);
    }
    let raw = workspace::bounded(root, key, 2 * 1024 * 1024)?;
    Ok(!workspace::retired_assets(&serde_json::from_slice(&raw)?).is_empty())
}

fn removed() -> CommandError {
    CommandError::new(
        "ASSET_REMOVED",
        "Project lock references retired built-in assets. No files changed; review the project before migrating.",
    )
}

// The scope of a staged import is committed by its content hash, not by a
// mutable flag supplied at confirmation. Global-only imports stay independent.
fn check_import(store: &Store, id: &str) -> Result<()> {
    if !retired(&store.root)? {
        return Ok(());
    }
    if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(invalid("Invalid staging id"));
    }
    let bytes = workspace::bounded(
        &store.home,
        &format!("staging/private/{id}.json"),
        2 * 1024 * 1024,
    )?;
    if sha(&bytes) != id {
        return Err(invalid("Invalid stage digest"));
    }
    let stage: Value = serde_json::from_slice(&bytes)?;
    if stage["metadata"]["scope"] != "user" {
        return Err(removed());
    }
    Ok(())
}
fn dispatch_impl(
    workspace: &Path,
    home: Option<&Path>,
    command: &str,
    args: &Value,
) -> Result<Value> {
    args::validate(command, args)?;
    if command == "binding status" {
        return workspace::binding_status(workspace, required(args, "pageId")?);
    }
    if matches!(command, "project preview" | "project adopt") {
        if args["entry"] != "cli" || args.get("task").is_some() || args.get("lang").is_some() {
            return Err(invalid("Local CLI only"));
        }
        let data = crate::storage::home()?;
        if command == "project preview" {
            return prepare_project(workspace, &data);
        }
        if args["approve"] != true {
            return Err(invalid("Review and explicitly approve the setup first"));
        }
        return apply_project_setup(workspace, &data, required(args, "review")?);
    }
    if command == "update" {
        if args["entry"] != "cli" {
            return Err(invalid("Local update requires CLI"));
        }
        return Ok(crate::update::run(args)?);
    }
    if !workspace.is_absolute() {
        return Err(invalid("Absolute workspace required"));
    }
    let workspace = crate::projects::resolve(Some(workspace), &[], workspace)?;
    if matches!(command, "doctor" | "connect" | "disconnect") {
        return bridge::adapter(&workspace, command, args);
    }
    if command != "new" && !workspace.join(".ui-manager.json").is_file() {
        return Err(CommandError::new("NOT_PROJECT", "Missing .ui-manager.json"));
    }
    let modifies = matches!(
        command,
        "build" | "history undo" | "studio apply" | "studio undo"
    ) || command == "check" && args["fix"] == true;
    let publish = command == "source commit" && args["cancel"] != true;
    // Check before automatic recovery and again under the project lock.
    if modifies && retired(&workspace)? {
        return Err(removed());
    }
    // Read-only design lookups must not replay a pending write into the project.
    let scoped_home = if home.is_none()
        && (publish
            || command == "studio propose"
            || command == "context" && (args.get("brief").is_some() || args.get("query").is_some()))
    {
        Some(crate::storage::home()?)
    } else {
        None
    };
    let store = if let Some(home) = home.or(scoped_home.as_deref()) {
        Store::for_desktop(&workspace, home)?.ok_or_else(|| CommandError::new(
            "PENDING_RECOVERY",
            "Interrupted save: back up this project, run ui-manager review pull --json from its root to recover, then reopen it.",
        ))?
    } else {
        Store::open(&workspace)?
    };
    if modifies && retired(&store.root)? {
        return Err(removed());
    }
    if publish {
        check_import(&store, required(args, "input")?)?;
    }
    let mut a = args.clone();
    let start = Instant::now();
    let result = run(&store, command, &mut a);
    let event = json!({"project":store.id,"entry":a["entry"].as_str().unwrap_or("cli"),"command":command,
        "page":a["pageId"],"task":a["task"],"durationMs":start.elapsed().as_millis(),
        "result":result.as_ref().map(|_|"ok").unwrap_or_else(|e|e.code.as_str())});
    store.activity(&event)?;
    result
}
