//! Only the trusted companion distribution is executable. A selected project is data.
use super::*;
use std::process::{Command, Output};

fn local(path: &Path) -> Result<&str> {
    let path = path
        .to_str()
        .ok_or_else(|| invalid("Invalid project path"))?;
    #[cfg(windows)]
    let path = path
        .strip_prefix(r"\\?\")
        .filter(|s| !s.starts_with("UNC"))
        .unwrap_or(path);
    Ok(path)
}
fn node(script: &str) -> Result<Command> {
    let base = resources()?;
    let file = under(&base, script)?;
    if !file.is_file() {
        return Err(CommandError::new(
            "DEPENDENCY",
            format!("Missing {script}. Install dependencies and run npm run build:vue."),
        ));
    }
    let host = std::env::current_exe()?;
    let builtin = under(&base, "bin/node.exe")?;
    let is_tool = matches!(
        host.file_stem().and_then(|s| s.to_str()),
        Some("ui-manager" | "ui-manager-mcp")
    );
    let mut process = if builtin.is_file() {
        crate::captured_command(builtin)
    } else if is_tool {
        crate::captured_command("node")
    } else {
        return Err(CommandError::new(
            "DEPENDENCY",
            "Missing trusted bin/node.exe",
        ));
    };
    process
        .current_dir(&base)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .arg(file);
    Ok(process)
}
fn run(mut cmd: Command) -> Result<Output> {
    cmd.output()
        .map_err(|_| CommandError::new("DEPENDENCY", "Node 24+ is required for this operation"))
}
fn decode(cmd: Command, root: &Path) -> Result<Value> {
    let output = run(cmd)?;
    if output.status.success() {
        return Ok(serde_json::from_slice(&output.stdout)?);
    }
    let diagnostic = String::from_utf8_lossy(&output.stderr).replace(local(root)?, ".");
    let code = if ["Modified:", "Unmanaged:", "Conflict:", "Concurrent"]
        .iter()
        .any(|s| diagnostic.contains(s))
    {
        "CONFLICT"
    } else if diagnostic.contains("Unavailable project asset:") {
        "ASSET_REMOVED"
    } else if diagnostic.contains("Cannot find") {
        "DEPENDENCY"
    } else {
        "TARGET_ERROR"
    };
    Err(CommandError::new(
        code,
        diagnostic
            .lines()
            .take(3)
            .collect::<Vec<_>>()
            .join("\n")
            .chars()
            .take(800)
            .collect::<String>(),
    ))
}

pub fn adapter(root: &Path, op: &str, a: &Value) -> Result<Value> {
    let mut cmd = node("tools/adapters/doctor.mjs")?;
    cmd.arg("--workspace-dir").arg(local(root)?).arg("--json");
    if op != "doctor" {
        let client = required(a, "client")?;
        if !slug(client) {
            return Err(invalid("Invalid client"));
        }
        let action = if a["refresh"] == true { "refresh" } else { op };
        cmd.arg("--action").arg(action).arg("--client").arg(client);
    }
    decode(cmd, root)
}
fn compiler() -> Result<Command> {
    let base = resources()?;
    let module = if base.join("packages/target-vue3/dist/cli.js").is_file() {
        "packages/target-vue3/dist/cli.js"
    } else {
        "node_modules/@ui-manager/target-vue3/dist/cli.js"
    };
    node(module)
}

pub(super) fn binding_status(snapshot: &Value) -> Result<Value> {
    binding_request("binding-status", snapshot)
}

pub(super) fn binding_plan(snapshot: &Value) -> Result<Value> {
    binding_request("binding-plan", snapshot)
}

fn binding_request(action: &str, snapshot: &Value) -> Result<Value> {
    use std::io::Write;
    use std::process::Stdio;
    // No registry access, writable cache, project paths, or source on argv.
    let payload = serde_json::to_vec(snapshot)?;
    let mut child = compiler()?
        .arg(action)
        .env_remove("NODE_COMPILE_CACHE")
        .env_remove("NODE_V8_COVERAGE")
        .env("NODE_DISABLE_COMPILE_CACHE", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let sent = child
        .stdin
        .take()
        .ok_or_else(|| invalid("Missing compiler pipe"))?
        .write_all(&payload);
    let output = child.wait_with_output()?;
    sent?;
    if !output.status.success() {
        return Err(CommandError::new(
            "TARGET_ERROR",
            "Cannot inspect page layout binding",
        ));
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}

pub fn vue(root: &Path, action: &str, file: Option<&str>) -> Result<Value> {
    let base = resources()?;
    let mut cmd = compiler()?;
    cmd.env_remove("UI_MANAGER_ASSET_VERSION");
    if let Some((path, id)) = crate::update::registry(root)? {
        cmd.env("UI_MANAGER_REGISTRY", path)
            .env("UI_MANAGER_ASSET_VERSION", id);
    } else {
        cmd.env("UI_MANAGER_REGISTRY", base.join("registry/core/shared"));
    }
    cmd.arg(action).arg(local(root)?);
    if let Some(relative) = file {
        under(root, relative)?;
        cmd.arg(relative);
    }
    decode(cmd, root)
}

pub fn typecheck(root: &Path) -> Result<()> {
    let config = under(root, "tsconfig.json")?;
    if !config.is_file() {
        return Err(CommandError::new("DEPENDENCY", "Missing tsconfig.json"));
    }
    let mut cmd = node("node_modules/vue-tsc/bin/vue-tsc.js")?;
    cmd.args(["--noEmit", "--pretty", "false", "-p", local(&config)?]);
    let out = run(cmd)?;
    if out.status.success() {
        return Ok(());
    }
    let text = String::from_utf8_lossy(&out.stdout).replace(local(root)?, ".");
    let msg = text
        .lines()
        .next()
        .unwrap_or("Install project dependencies and verify tsconfig.json");
    Err(CommandError::new(
        "TYPECHECK",
        format!("vue-tsc: {}", msg.chars().take(300).collect::<String>()),
    ))
}

pub fn source(store: &Store, op: &str, a: &Value) -> Result<Value> {
    if a["entry"] != "cli" {
        return Err(invalid("Source import requires the local CLI"));
    }
    let input = required(a, "input")?;
    if input.starts_with('-') || input.chars().any(char::is_control) {
        return Err(invalid("Invalid import identifier"));
    }
    let action = op
        .strip_prefix("source ")
        .ok_or_else(|| invalid("Invalid source action"))?;
    if action != "stage" && !slug(input) {
        return Err(invalid("Invalid staging id"));
    }
    let mut cmd = node("tools/sync/cli.mjs")?;
    cmd.env("UI_MANAGER_HOME", local(&store.home)?);
    cmd.args([
        action,
        input,
        "--workspace-dir",
        local(&store.root)?,
        "--json",
    ]);
    for key in ["scope", "license", "author", "name", "file"] {
        if let Some(value) = a[key].as_str() {
            if value.starts_with('-') || value.chars().any(char::is_control) {
                return Err(invalid("Invalid source option"));
            }
            cmd.arg(format!("--{key}")).arg(value);
        }
    }
    if a["cancel"] == true {
        cmd.arg("--cancel");
    }
    decode(cmd, &store.root)
}

/// A file selected by the operating system, never a renderer-provided path.
/// Data travels to the trusted companion in a pipe, not process arguments.
pub fn private_intake(
    workspace: &Path,
    home: &Path,
    op: &str,
    args: &Value,
    selected: Option<&Path>,
) -> Result<Value> {
    use std::io::Write;
    use std::process::Stdio;

    let allowed: &[&str] = match op {
        "stage" => &["name", "scope", "license", "author", "notice"],
        "candidate" | "commit" | "cancel" => &["stagingId"],
        "list" => &["scope"],
        "copy" if workspace != home => &["id", "kind", "sha256"],
        _ => return Err(invalid("Unknown private action")),
    };
    if !args.is_object()
        || args.as_object().unwrap().iter().any(|(k, v)| {
            !allowed.contains(&k.as_str()) || !v.is_string() || v.as_str().unwrap().len() > 65536
        })
        || selected.is_some() != matches!(op, "stage" | "candidate")
    {
        return Err(invalid("Invalid private action"));
    }
    if let Some(scope) = args.get("scope")
        && (scope != "user" && (scope != "project" || workspace == home))
    {
        return Err(invalid("Choose a valid library"));
    }
    if matches!(op, "candidate" | "commit" | "cancel") {
        let id = required(args, "stagingId")?;
        if id.len() != 64 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(invalid("Invalid staging id"));
        }
    }
    workspace::local(workspace)?;
    workspace::local(home)?;
    if op == "list" && !home.try_exists()? && home == workspace {
        return Ok(json!({"items":[],"truncated":false}));
    }
    if workspace != home {
        workspace::inspect_project(workspace)?;
    }
    let project_store = if op == "commit" && workspace != home {
        Some(Store::for_desktop(workspace, home)?.ok_or_else(|| {
            CommandError::new("PENDING_RECOVERY", "Resolve pending recovery first")
        })?)
    } else {
        None
    };
    if let Some(store) = &project_store {
        super::check_import(store, required(args, "stagingId")?)?;
    }
    let mut request =
        json!({"op":op,"args":args,"workspace":local(workspace)?,"home":local(home)?});
    if let Some(path) = selected {
        workspace::local(path).map_err(|_| invalid("Choose a local file"))?;
        let ext = path
            .extension()
            .and_then(|x| x.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(
            ext.as_str(),
            "json" | "svg" | "hex" | "css" | "html" | "md" | "txt" | "vue"
        ) || (op == "candidate" && ext != "json")
        {
            return Err(invalid("Unsupported private file format"));
        }
        let parent = path.parent().ok_or_else(|| invalid("Missing directory"))?;
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| invalid("Invalid name"))?;
        if name.contains([':', '\\', '/'])
            || name.ends_with([' ', '.'])
            || path
                .to_string_lossy()
                .replace('\\', "/")
                .to_ascii_lowercase()
                .contains("/skills/scrolltide-ai-studio/library/")
        {
            return Err(invalid("Restricted source"));
        }
        let raw = workspace::bounded(
            parent,
            name,
            if op == "candidate" { 262144 } else { 1048576 },
        )
        .map_err(|_| invalid("Select a regular local file within the size limit"))?;
        request["ext"] = ext.into();
        request["source"] = String::from_utf8(raw)
            .map_err(|_| invalid("UTF-8 required"))?
            .into();
    }
    let mut command = node("tools/sync/cli.mjs")?;
    let mut child = command
        .arg("desktop")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let sent = child
        .stdin
        .take()
        .unwrap()
        .write_all(&serde_json::to_vec(&request)?);
    let output = child.wait_with_output()?;
    sent?;
    if !output.status.success() {
        let fault = serde_json::from_slice::<Value>(&output.stderr).unwrap_or_default();
        let code = fault["code"]
            .as_str()
            .filter(|s| s.len() < 64 && s.bytes().all(|b| b.is_ascii_uppercase() || b == b'_'))
            .unwrap_or("INVALID_INPUT");
        return Err(CommandError::new(
            code,
            "Private library operation declined",
        ));
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}
