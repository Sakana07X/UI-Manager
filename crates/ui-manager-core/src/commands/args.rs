use super::*;

pub fn validate(op: &str, a: &Value) -> Result<()> {
    if op == "binding status" {
        if !matches!(a["entry"].as_str(), Some("cli" | "desktop"))
            || !a["pageId"].as_str().is_some_and(slug)
            || a.as_object().is_none_or(|fields| fields.len() != 2)
        {
            return Err(invalid("Expected one local page for binding status"));
        }
        return Ok(());
    }
    if matches!(
        op,
        "studio read"
            | "studio preview"
            | "studio apply"
            | "studio save"
            | "studio undo"
            | "studio propose"
            | "studio synthesize"
    ) {
        if !matches!(a["entry"].as_str(), Some("desktop" | "cli"))
            || !a["payload"].is_object()
            || a.as_object()
                .is_none_or(|obj| obj.keys().any(|k| k != "entry" && k != "payload"))
        {
            return Err(invalid("Local Studio requires a bounded JSON object"));
        }
        return Ok(());
    }
    validate_fields(op, a)?;
    validate_options(op, a)
}
fn permitted(op: &str) -> Result<&'static str> {
    Ok(match op {
        "palette synthesize" => "primary secondary cta background text id title extras-json",
        "project preview" => "",
        "project adopt" => "review approve",
        "update" => "cli rollback channel offline mirror stage",
        "new" => "target recipeId name",
        "source stage" => "input scope license author name",
        "source candidate" => "input file",
        "source commit" => "input cancel",
        "compose" => "pageId query recipeId",
        "doctor" | "history undo" => "",
        "connect" => "client refresh",
        "disconnect" => "client",
        "build" => "details refresh",
        "context" => {
            "pageId assetId query since limit cursor brief scenario layoutId priority base"
        }
        "knowledge search" => "query source kind framework limit cursor",
        "knowledge get" => "assetId",
        "icon search" => "query limit cursor",
        "motion get" => "assetId",
        "review pull" => "pageId limit cursor",
        "review add" => "pageId slot message",
        "review resolve" => "reviewId revision receipt",
        "stats" => "",
        "check" => "all file fix diff pageId limit cursor",
        "hook" => "capability file pageId pause resume",
        _ => return Err(invalid("Unknown command")),
    })
}
fn validate_fields(op: &str, a: &Value) -> Result<()> {
    let permitted = permitted(op)?;
    for (key, v) in a.as_object().ok_or_else(|| invalid("Expected an object"))? {
        if !["entry", "task", "lang"].contains(&key.as_str())
            && !permitted.split_whitespace().any(|x| x == key)
        {
            return Err(invalid(format!("Unsupported option: {key}")));
        }
        let valid = match key.as_str() {
            "approve" | "cli" | "rollback" | "stage" | "all" | "fix" | "diff" | "details"
            | "pause" | "resume" | "refresh" | "cancel" => v.is_boolean(),
            "limit" => matches!(v.as_u64(), Some(1..=100)),
            "entry" => matches!(v.as_str(), Some("cli" | "mcp" | "desktop" | "hook")),
            "lang" => matches!(v.as_str(), Some("zh" | "en")),
            "target" => matches!(v.as_str(), Some("vue3" | "html")),
            "capability" => matches!(v.as_str(), Some("pre-write" | "post-write" | "none")),
            "task" | "pageId" | "slot" | "recipeId" | "reviewId" | "since" | "revision" => {
                v.as_str().is_some_and(slug)
            }
            _ => v
                .as_str()
                .is_some_and(|s| !s.trim().is_empty() && s.len() <= 2048 && !s.contains('\0')),
        };
        if !valid {
            return Err(invalid(format!("Invalid {key}")));
        }
    }
    Ok(())
}
fn validate_options(op: &str, a: &Value) -> Result<()> {
    if (a["fix"] == true && a["diff"] == true) || (a["pause"] == true && a["resume"] == true) {
        return Err(invalid("Conflicting options"));
    }
    if (a.get("since").is_some() || a.get("cursor").is_some() && op == "context")
        && a.get("task").is_none()
    {
        return Err(invalid("Context continuation requires task"));
    }
    if op == "context" && a.get("assetId").is_some() && a.get("since").is_some() {
        return Err(invalid("Details have no delta"));
    }
    if op == "new" && a.get("task").is_some() {
        return Err(invalid("New project has no task"));
    }
    if op == "context" {
        validate_context(a)?;
    }
    Ok(())
}
fn validate_context(a: &Value) -> Result<()> {
    if ["brief", "scenario", "layoutId", "priority", "base"]
        .iter()
        .any(|k| a.get(*k).is_some())
    {
        if !matches!(a["entry"].as_str(), Some("cli" | "mcp" | "desktop"))
            || !a["pageId"].is_string()
        {
            return Err(invalid("A scoped page is required for a proposal"));
        }
        super::proposal::validate(a)?;
    }
    if a.get("query").is_some() {
        if !matches!(a["entry"].as_str(), Some("cli" | "mcp" | "desktop"))
            || a.get("assetId").is_some()
            || a.get("since").is_some()
        {
            return Err(invalid("Use query without assetId or since"));
        }
        if a["limit"].as_u64().is_some_and(|n| n > 5) || required(a, "query")?.len() > 256 {
            return Err(invalid(
                "Use a short design query (256 bytes) and a limit of 1–5",
            ));
        }
    }
    Ok(())
}

pub fn slug(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 120
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

pub fn required<'a>(args: &'a Value, k: &str) -> Result<&'a str> {
    args[k]
        .as_str()
        .ok_or_else(|| invalid(format!("Missing {k}")))
}
pub fn page<'a>(brief: &'a Value, id: &str) -> Result<&'a Value> {
    array(&brief["pages"])
        .iter()
        .find(|p| p["id"] == id)
        .ok_or_else(|| invalid("Page not found"))
}
pub fn array(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
pub fn language<'a>(brief: &'a Value, a: &'a Value) -> &'a str {
    a["lang"]
        .as_str()
        .or(brief["lang"].as_str())
        .unwrap_or("zh")
}

pub fn paginate(args: &Value, rows: &[Value], scope: &Value, default: usize) -> Result<Value> {
    let limit = args["limit"]
        .as_u64()
        .map(|n| n as usize)
        .unwrap_or(default);
    let prefix = short(&json!([scope, rows, limit, args["task"]])) + "-";
    let offset = match args["cursor"].as_str() {
        None => 0,
        Some(token) => token
            .strip_prefix(&prefix)
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&n| n > 0 && n < rows.len() && n % limit == 0)
            .ok_or_else(|| CommandError::new("STALE_CURSOR", "Restart from first page"))?,
    };
    let end = rows.len().min(offset + limit);
    let mut out = json!({"complete":end==rows.len(),"items":&rows[offset..end]});
    if end < rows.len() {
        out["cursor"] = format!("{prefix}{end}").into();
        out["remaining"] = (rows.len() - end).into()
    }
    Ok(out)
}
