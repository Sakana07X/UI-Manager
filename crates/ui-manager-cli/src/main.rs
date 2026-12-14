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
        if key == "--stdin" {
            if stdin {
                return Err("Repeated --stdin".into());
            }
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
        .contains(&key.as_str())
        {
            flags[&key[2..]] = true.into();
            continue;
        }
        let value = args
            .next()
            .filter(|s| !s.starts_with("--"))
            .ok_or_else(|| format!("Value required: {key}"))?;
        if key == "--workspace-dir" {
            if root.replace(PathBuf::from(value)).is_some() {
                return Err("Multiple workspaces".into());
            }
            continue;
        }
        let name = match key.as_str() {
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
    }
    if stdin {
        use std::io::Read;
        if words.len() != 2
            || words[0] != "studio"
            || !matches!(
                words[1].as_str(),
                "read" | "preview" | "apply" | "undo" | "save" | "propose"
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
    }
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
        Some("new" | "doctor" | "connect" | "disconnect")
    ) {
        cwd
    } else {
        ui_manager_core::projects::resolve(None, &[], &cwd).map_err(|e| e.to_string())?
    };
    if words.len() == 3 && words[0] == "icon" && words[1] == "search" {
        flags["query"] = words.pop().unwrap().into()
    }
    if words.len() == 3 && words[0] == "motion" && words[1] == "get" {
        flags["assetId"] = words.pop().unwrap().into()
    }
    if words.len() == 3
        && words[0] == "source"
        && matches!(words[1].as_str(), "stage" | "commit" | "candidate")
    {
        flags["input"] = words.pop().unwrap().into();
    }
    Ok((workspace, words.join(" "), flags))
}
fn report(result: Result<Value, CommandError>) -> ExitCode {
    if env::args().nth(1).as_deref() == Some("hook") && !env::args().any(|s| s == "--json") {
        let reply = match &result {
            Ok(v) => v,
            Err(e) => &e.details,
        };
        if let Some(lines) = reply["lines"].as_array() {
            for line in lines {
                println!("{}", line.as_str().unwrap_or_default())
            }
            return ExitCode::from(reply["exitCode"].as_u64().unwrap_or(1) as u8);
        }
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
    ) {
        println!(
            "ui-manager <new|project preview|project adopt --review HASH --approve|binding status --workspace-dir PATH --page ID|build|compose|context|check|icon search|motion get|review pull|review resolve|review add|stats|history undo|studio read|studio propose|studio preview|studio apply|studio undo|studio save|hook|source stage|source candidate ID --file FILE|source commit|update|doctor|connect|disconnect> [--workspace-dir PATH] [--json]"
        );
        println!(
            "Read-only design: context --page ID --brief TEXT [--scenario ID [--layout ID | --priority BLOCK]]"
        );
        println!(
            "For a new page: studio propose --stdin accepts an optional layoutId with its matching scenario. Review layoutOption separately before applying."
        );
        return ExitCode::SUCCESS;
    }
    match parse() {
        Ok((workspace, operation, args)) => report(dispatch(&workspace, &operation, &args)),
        Err(message) => report(Err(CommandError::new("INVALID_ARGUMENT", message))),
    }
}
