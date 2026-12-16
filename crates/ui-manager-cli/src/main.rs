use serde_json::{Value, json};
use std::{env, path::PathBuf, process::ExitCode};
use ui_manager_core::commands::{CommandError, dispatch};

fn parse() -> Result<(PathBuf, String, Value), String> {
    let mut flags = json!({"entry":"cli"});
    let mut root = None;
    let mut words = Vec::new();
    let mut stdin = false;
    let mut args = env::args().skip(1);
    while let Some(key) = args.next() {
        if key == "--stdin" && stdin {
            return Err("Repeated --stdin".into());
        }
        if key == "--stdin" {
            stdin = true;
            continue;
        }
        if key == "--json" {
            continue;
        }
        if !key.starts_with('-') {
            words.push(key);
            continue;
        }
        if words == ["palette", "synthesize"] && key == "--id" {
            set_value("id", args.next().ok_or("Missing palette id")?, &mut flags)?;
            continue;
        }
        option(&key, &mut args, &mut root, &mut flags)?;
    }
    if stdin {
        read_payload(&words, &mut flags)?;
    }
    let workspace = workspace(&words, root)?;
    positional(&mut words, &mut flags)?;
    Ok((workspace, words.join(" "), flags))
}

fn option(
    key: &str,
    args: &mut impl Iterator<Item = String>,
    root: &mut Option<PathBuf>,
    flags: &mut Value,
) -> Result<(), String> {
    if [
        "--approve",
        "--all",
        "--fix",
        "--diff",
        "--details",
        "--pause",
        "--resume",
        "--refresh",
        "--cancel",
        "--stage",
        "--rollback",
        "--cli",
    ]
    .contains(&key)
    {
        flags[&key[2..]] = true.into();
        return Ok(());
    }
    let value = args
        .next()
        .filter(|s| !s.starts_with("--"))
        .ok_or_else(|| format!("Value required: {key}"))?;
    if key == "--workspace-dir" {
        if root.replace(PathBuf::from(value)).is_some() {
            return Err("Multiple workspaces".into());
        }
        return Ok(());
    }
    set_value(key, value, flags)
}
fn set_value(key: &str, value: String, flags: &mut Value) -> Result<(), String> {
    let name = match key {
        "--page" => "pageId",
        "--asset" => "assetId",
        "--recipe" => "recipeId",
        "--layout" => "layoutId",
        "--id" | "--review-id" => "reviewId",
        "--rev" => "revision",
        _ => key.trim_start_matches("--"),
    };
    if flags.get(name).is_some() {
        return Err(format!("Repeated option: {key}"));
    }
    flags[name] = if name == "limit" {
        value.parse::<u32>().map_err(|_| "Invalid limit")?.into()
    } else {
        value.into()
    };
    Ok(())
}
fn read_payload(words: &[String], flags: &mut Value) -> Result<(), String> {
    use std::io::Read;
    if words.len() != 2
        || words[0] != "studio"
        || !matches!(
            words[1].as_str(),
            "read" | "preview" | "apply" | "undo" | "save" | "propose" | "synthesize"
        )
        || flags.get("payload").is_some()
    {
        return Err("--stdin only applies to Studio".into());
    }
    let mut raw = Vec::new();
    std::io::stdin()
        .lock()
        .take(131073)
        .read_to_end(&mut raw)
        .map_err(|e| e.to_string())?;
    if raw.len() > 131072 {
        return Err("Studio payload too large".into());
    }
    let payload: Value = serde_json::from_slice(&raw).map_err(|_| "Invalid Studio JSON")?;
    if !payload.is_object() {
        return Err("Expected Studio object".into());
    }
    flags["payload"] = payload;
    Ok(())
}
fn workspace(words: &[String], root: Option<PathBuf>) -> Result<PathBuf, String> {
    let cwd = env::current_dir().map_err(|e| e.to_string())?;
    if words.first().is_some_and(|w| w == "project") && root.is_none() {
        return Err("Project onboarding requires explicit --workspace-dir".into());
    }
    if words.first().is_some_and(|w| w == "binding") && root.is_none() {
        return Err("Binding status requires explicit --workspace-dir".into());
    }
    let workspace = if let Some(path) = root {
        cwd.join(path)
    } else if matches!(
        words.first().map(String::as_str),
        Some("palette" | "knowledge" | "new" | "doctor" | "connect" | "disconnect")
    ) || words == ["studio", "synthesize"]
    {
        cwd
    } else {
        ui_manager_core::projects::resolve(None, &[], &cwd).map_err(|e| e.to_string())?
    };
    Ok(workspace)
}
fn positional(words: &mut Vec<String>, flags: &mut Value) -> Result<(), String> {
    if words.len() != 3 {
        return Ok(());
    }
    let field = match (words[0].as_str(), words[1].as_str()) {
        ("knowledge" | "icon", "search") => "query",
        ("knowledge" | "motion", "get") => "assetId",
        ("source", "stage" | "commit" | "candidate") => "input",
        _ => return Ok(()),
    };
    if flags.get(field).is_some() {
        return Err(format!("Repeated option: {field}"));
    }
    flags[field] = words.pop().unwrap().into();
    Ok(())
}
fn hook_reply(result: &Result<Value, CommandError>) -> Option<ExitCode> {
    let reply = match result {
        Ok(v) => v,
        Err(e) => &e.details,
    };
    if let Some(lines) = reply["lines"].as_array() {
        for line in lines {
            println!("{}", line.as_str().unwrap_or_default())
        }
        return Some(ExitCode::from(reply["exitCode"].as_u64().unwrap_or(1) as u8));
    }
    None
}
fn report(result: Result<Value, CommandError>) -> ExitCode {
    if env::args().nth(1).as_deref() == Some("hook")
        && !env::args().any(|s| s == "--json")
        && let Some(code) = hook_reply(&result)
    {
        return code;
    }
    match result {
        Ok(output) => {
            println!("{output}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            let exit = e.exit_code();
            let error = json!({"code":e.code,"message":e.message,"details":e.details});
            eprintln!("{error}");
            ExitCode::from(exit)
        }
    }
}
fn main() -> ExitCode {
    if matches!(env::args().nth(1).as_deref(), Some("--version" | "-V")) {
        println!("ui-manager {}", env!("CARGO_PKG_VERSION"));
        return ExitCode::SUCCESS;
    }
    if matches!(
        env::args().nth(1).as_deref(),
        None | Some("--help") | Some("-h")
    ) || env::args().skip(1).eq(["palette", "synthesize", "--help"])
    {
        println!(
            "ui-manager <new|project preview|project adopt --review HASH --approve|binding status --workspace-dir PATH --page ID|build|compose|context|check|knowledge search|knowledge get|icon search|motion get|review pull|review resolve|review add|stats|history undo|palette synthesize|studio read|studio synthesize|studio propose|studio preview|studio apply|studio undo|studio save|hook|source stage|source candidate ID --file FILE|source commit|update|doctor|connect|disconnect> [--workspace-dir PATH] [--json]"
        );
        println!(
            "Read-only design: context --page ID --brief TEXT [--scenario ID [--layout ID | --priority BLOCK]]"
        );
        println!(
            "For a new page: studio propose --stdin accepts an optional layoutId with its matching scenario. Review layoutOption separately before applying."
        );
        println!(
            "knowledge search QUERY [--source ID] [--kind KIND] [--framework web|vue|react|svelte|css] [--limit 1..20] [--cursor TOKEN] [--lang zh|en]"
        );
        println!("knowledge get ID [--lang zh|en]");
        println!(
            "palette synthesize --primary HEX --secondary HEX --cta HEX --background HEX --text HEX [--id local-NAME] [--title TITLE] [--extras-json JSON] [--json]"
        );
        return ExitCode::SUCCESS;
    }
    match parse() {
        Ok((workspace, operation, args)) => report(dispatch(&workspace, &operation, &args)),
        Err(message) => report(Err(CommandError::new("INVALID_ARGUMENT", message))),
    }
}
