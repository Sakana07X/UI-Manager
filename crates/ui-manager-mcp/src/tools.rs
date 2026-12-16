use crate::workspace::{Roots, source_file};
use serde_json::{Value, json};
use ui_manager_core::commands::dispatch;

struct Tool {
    name: &'static str,
    command: &'static str,
    description: &'static str,
    required: &'static [&'static str],
    optional: &'static [&'static str],
}

const TOOLS: &[Tool] = &[
    Tool {
        name: "context",
        command: "context",
        description: "Read a page, its delta (since), one asset (assetId) or design guidance (query, up to 256 UTF-8 bytes, limit 1–5, default 2). Or compare brief candidates; use the user's chosen scenario and optional matching layoutId or priority block ID for a read-only proposal. Use one mode.",
        required: &["pageId"],
        optional: &[
            "assetId", "query", "since", "cursor", "limit", "brief", "scenario", "layoutId",
            "priority",
        ],
    },
    Tool {
        name: "compose",
        command: "compose",
        description: "Preview page composition without changing the project.",
        required: &["pageId"],
        optional: &["recipeId", "query"],
    },
    Tool {
        name: "build",
        command: "build",
        description: "Regenerate src/ui-gen and its manifest. Set refresh=true only for an explicitly reviewed asset lock update.",
        required: &[],
        optional: &["details", "refresh"],
    },
    Tool {
        name: "check",
        command: "check",
        description: "Check generated output and sources. fix=true may edit matching sources and recheck.",
        required: &[],
        optional: &["all", "file", "fix", "diff", "pageId", "cursor", "limit"],
    },
    Tool {
        name: "knowledge_search",
        command: "knowledge search",
        description: "Search offline design guidance by text (256 UTF-8 bytes), source, kind or framework.",
        required: &["query"],
        optional: &["source", "kind", "framework", "limit", "cursor"],
    },
    Tool {
        name: "knowledge_get",
        command: "knowledge get",
        description: "Read one design entry with attribution.",
        required: &["assetId"],
        optional: &[],
    },
    Tool {
        name: "icon_search",
        command: "icon search",
        description: "Search this project's icons and aliases.",
        required: &["query"],
        optional: &["limit", "cursor"],
    },
    Tool {
        name: "motion_get",
        command: "motion get",
        description: "Read a motion and its reduced-motion fallback.",
        required: &["assetId"],
        optional: &[],
    },
    Tool {
        name: "review_pull",
        command: "review pull",
        description: "Read unresolved review notes.",
        required: &[],
        optional: &["pageId", "limit", "cursor"],
    },
    Tool {
        name: "review_resolve",
        command: "review resolve",
        description: "Resolve one note in the selected project at the checked revision.",
        required: &["reviewId", "revision"],
        optional: &["receipt"],
    },
];
const COMMON: &[&str] = &["workspaceDir", "task", "lang"];

fn field_schema(name: &str, tool: &str) -> Value {
    match name {
        "pageId" | "recipeId" => json!({"type":"string","pattern":"^[A-Za-z0-9_-]{1,120}$"}),
        "brief" => {
            json!({"type":"string","minLength":1,"maxLength":1024,"description":"Single-line design goal, up to 1024 UTF-8 bytes."})
        }
        "scenario" => json!({"type":"string","pattern":"^uupm-scenario-[0-9]{1,4}$"}),
        "layoutId" => {
            json!({"type":"string","pattern":"^[a-z][a-z0-9-]{0,119}$","description":"Reviewed layout for the chosen scenario and brief. Do not combine with priority."})
        }
        "priority" => json!({"type":"string","pattern":"^[a-z][a-z0-9-]{0,119}$"}),
        "query" => json!({"type":"string","minLength":1,"maxLength":256}),
        "lang" => json!({"type":"string","enum":["zh","en"]}),
        "fix" | "all" | "diff" | "details" | "refresh" => json!({"type":"boolean"}),
        "framework" => json!({"type":"string","enum":["web","vue","react","svelte","css"]}),
        "limit" if tool == "knowledge_search" => {
            json!({"type":"integer","minimum":1,"maximum":20,"default":5})
        }
        "limit" => json!({"type":"integer","minimum":1,"maximum":100}),
        _ => json!({"type":"string","minLength":1,"maxLength":4096}),
    }
}

pub fn list() -> Value {
    let entries:Vec<_>=TOOLS.iter().map(|tool|{
        let mut fields=json!({});
        for name in COMMON.iter().chain(tool.required).chain(tool.optional) {
            fields[*name]=field_schema(name,tool.name);
        }
        let required:Vec<_>=std::iter::once("workspaceDir").chain(tool.required.iter().copied()).collect();
        json!({"name":tool.name,"description":tool.description,
            "inputSchema":{"type":"object","properties":fields,"required":required,"additionalProperties":false}})
    }).collect();
    let mut result = json!({"tools":entries});
    let bytes = result.to_string().len();
    result["_meta"] = json!({"ui-manager/registrationBytes":bytes});
    result
}

fn valid_field(name: &str, value: &Value) -> bool {
    match name {
        "all" | "fix" | "details" | "diff" | "refresh" => value.is_boolean(),
        "pageId" | "recipeId" => value.as_str().is_some_and(|s| {
            !s.is_empty()
                && s.len() <= 120
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
        }),
        "query" => value.as_str().is_some_and(|s| {
            !s.trim().is_empty() && !s.chars().any(char::is_control) && s.chars().count() <= 256
        }),
        "lang" => matches!(value.as_str(), Some("zh" | "en")),
        "limit" => value.as_u64().is_some_and(|n| (1..=100).contains(&n)),
        _ => value.as_str().is_some_and(|s| {
            !s.trim().is_empty() && !s.chars().any(char::is_control) && s.chars().count() <= 4096
        }),
    }
}

fn output(command: &str, data: Value, structured: bool, failed: bool) -> Value {
    let mut result = if structured && data.is_object() {
        let summary = if failed {
            format!(
                "{}: {}",
                data["code"].as_str().unwrap_or("ERROR"),
                data["message"].as_str().unwrap_or("command failed")
            )
        } else {
            summary(command, &data)
        };
        json!({"content":[{"type":"text","text":summary}],"structuredContent":data,"isError":failed})
    } else {
        json!({"content":[{"type":"text","text":data.to_string()}],"isError":failed})
    };
    let bytes = result.to_string().len();
    result["_meta"] = json!({"ui-manager/resultBytes":bytes});
    result
}

pub fn call(roots: &Roots, params: &Value, structured: bool) -> Result<Value, &'static str> {
    let name = params["name"].as_str().ok_or("Missing tool name")?;
    let tool = TOOLS
        .iter()
        .find(|t| t.name == name)
        .ok_or("Unknown tool")?;
    let mut args = arguments(tool, params)?;
    let workspace = args.remove("workspaceDir").ok_or("Missing workspaceDir")?;
    let root = roots
        .resolve(workspace.as_str().ok_or("Invalid workspaceDir")?)
        .ok_or("Workspace not registered")?;
    if let Some(file) = args.get("file").and_then(Value::as_str)
        && (!source_file(&root, file) || args.get("all") == Some(&json!(true)))
    {
        return Err("Expected one local source file without all=true");
    }
    args.insert("entry".into(), json!("mcp"));
    Ok(match dispatch(&root, tool.command, &Value::Object(args)) {
        Ok(data) => output(name, data, structured, false),
        Err(error) => output(
            name,
            json!({"code":error.code,"message":error.message,"details":error.details}),
            structured,
            true,
        ),
    })
}

fn arguments(tool: &Tool, params: &Value) -> Result<serde_json::Map<String, Value>, &'static str> {
    let args = params["arguments"]
        .as_object()
        .ok_or("Expected argument object")?
        .clone();
    if !args.contains_key("workspaceDir")
        || tool.required.iter().any(|key| !args.contains_key(*key))
    {
        return Err("Missing required argument");
    }
    for (key, item) in &args {
        if ![COMMON, tool.required, tool.optional]
            .iter()
            .any(|keys| keys.contains(&key.as_str()))
            || !valid_field(key, item)
        {
            return Err("Unknown argument or invalid type");
        }
    }
    Ok(args)
}
fn summary(command: &str, data: &Value) -> String {
    let mut text = format!("{command}: ok");
    for key in ["page", "pageId", "revision", "rev", "scope"] {
        if let Some(s) = data[key].as_str() {
            text.push_str(&format!(" {key}={s}"))
        }
    }
    if let Some(files) = data["changed"].as_array() {
        text.push_str(&format!(" changed={}", files.len()))
    }
    text
}
