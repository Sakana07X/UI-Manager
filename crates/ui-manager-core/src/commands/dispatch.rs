use super::*;
pub(super) fn dispatch_impl(
    workspace: &Path,
    home: Option<&Path>,
    command: &str,
    args: &Value,
) -> Result<Value> {
    args::validate(command, args)?;
    if matches!(
        command,
        "project preview"
            | "project adopt"
            | "binding status"
            | "update"
            | "palette synthesize"
            | "studio synthesize"
    ) {
        return local(workspace, command, args);
    }
    if !workspace.is_absolute() {
        return Err(invalid("Absolute workspace required"));
    }
    let workspace = crate::projects::resolve(Some(workspace), &[], workspace)?;
    if matches!(command, "doctor" | "connect" | "disconnect") {
        return bridge::adapter(&workspace, command, args);
    }
    if matches!(command, "knowledge search" | "knowledge get") {
        return details::knowledge(&workspace, command, args);
    }
    project(&workspace, home, command, args)
}
fn local(workspace: &Path, command: &str, args: &Value) -> Result<Value> {
    if command == "palette synthesize" {
        return palette::cli(args);
    }
    if command == "studio synthesize" {
        return palette::studio_preview(&args["payload"]);
    }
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
    Err(invalid("Unsupported local operation"))
}
fn project(workspace: &Path, home: Option<&Path>, command: &str, args: &Value) -> Result<Value> {
    if command != "new" && !workspace.join(".ui-manager.json").is_file() {
        return Err(CommandError::new("NOT_PROJECT", "Missing .ui-manager.json"));
    }
    let modifies = matches!(
        command,
        "build" | "history undo" | "studio apply" | "studio undo"
    ) || command == "check" && args["fix"] == true;
    let publish = command == "source commit" && args["cancel"] != true;
    // Check before automatic recovery and again under the project lock.
    if modifies && retired(workspace)? {
        return Err(removed());
    }
    let store = open(workspace, home, command, args, publish)?;
    if modifies && retired(&store.root)? {
        return Err(removed());
    }
    if publish {
        check_import(&store, required(args, "input")?)?;
    }
    record(&store, command, args)
}
fn open(
    workspace: &Path,
    home: Option<&Path>,
    command: &str,
    args: &Value,
    publish: bool,
) -> Result<Store> {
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
        Store::for_desktop(workspace, home)?.ok_or_else(|| CommandError::new(
            "PENDING_RECOVERY",
            "Interrupted save: back up this project, run ui-manager review pull --json from its root to recover, then reopen it.",
        ))?
    } else {
        Store::open(workspace)?
    };
    Ok(store)
}
fn record(store: &Store, command: &str, args: &Value) -> Result<Value> {
    let mut a = args.clone();
    let start = Instant::now();
    let result = run(store, command, &mut a);
    let event = json!({"project":store.id,"entry":a["entry"].as_str().unwrap_or("cli"),"command":command,
        "page":a["pageId"],"task":a["task"],"durationMs":start.elapsed().as_millis(),
        "result":result.as_ref().map(|_|"ok").unwrap_or_else(|e|e.code.as_str())});
    store.activity(&event)?;
    result
}
