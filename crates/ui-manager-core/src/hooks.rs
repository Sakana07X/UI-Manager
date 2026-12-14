//! Hook decisions are not delivery evidence. Never infer that an editor actually
//! prevented an edit from the subprocess exit status.
use serde_json::{Value, json};
use std::{
    io,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

mod validation;
pub(crate) use validation::matches_snapshot;
pub use validation::{is_current, record_validation, validate};
#[cfg(test)]
mod tests;

const PAUSE_SECONDS: u64 = 15 * 60;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}

fn gate(v: &Value) -> Option<u8> {
    match text(v, "gate") {
        "L0" => Some(0),
        "L1" => Some(1),
        "L2" => Some(2),
        "L3" => Some(3),
        _ => None,
    }
}

fn local(path: &str) -> bool {
    !path.contains([':', '\0'])
        && !path.chars().any(char::is_control)
        && path
            .split('/')
            .all(|part| !part.is_empty() && !part.ends_with(['.', ' ']))
}

fn incomplete(v: &Value) -> bool {
    v["skipped"].as_array().is_none_or(|a| !a.is_empty())
        || v["diagnostics"].as_array().is_none_or(|list| {
            list.iter().any(|d| {
                text(d, "rule").is_empty()
                    || !matches!(text(d, "severity"), "blocker" | "warning" | "review")
            })
        })
}

fn blocks(finding: &Value, level: u8) -> bool {
    text(finding, "severity") == "blocker" || (level == 3 && text(finding, "severity") == "warning")
}

fn pause_remaining(v: &Value) -> u64 {
    if !matches!(text(v, "snapshotKind"), "" | "workspace") {
        return 0;
    }
    let end = v["pauseUntil"].as_u64().unwrap_or_default();
    let remaining = end.saturating_sub(v["now"].as_u64().unwrap_or_else(now));
    if remaining <= PAUSE_SECONDS {
        remaining
    } else {
        0
    }
}

fn line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Fast path. The host supplies actual capability, canonical project-relative
/// file, compiled-input comparison and post-write diagnostics, never a verdict.
pub fn evaluate(v: &Value) -> Value {
    let level = gate(v);
    let capability = text(v, "capability");
    let pre = capability == "pre-write";
    let file = text(v, "file").replace('\\', "/");
    let normalized = file.to_ascii_lowercase();
    let owned = normalized == "src/ui-gen" || normalized.starts_with("src/ui-gen/");
    let remaining = pause_remaining(v);
    let findings = v["diagnostics"].as_array();
    let diagnostic = findings.and_then(|list| list.iter().find(|d| blocks(d, level.unwrap_or(3))));
    let (code, rule, message, fix) = if level.is_none()
        || !local(&file)
        || !matches!(capability, "pre-write" | "post-write" | "none")
    {
        (
            1,
            "INPUT",
            "Unknown gate, file or capability",
            "Supply a validated project-relative path, gate and hook capability",
        )
    } else if owned {
        (
            2,
            "OWNERSHIP",
            "Generated output is compiler-owned",
            if pre {
                "Change .ui-manager.json and run ui-manager build"
            } else {
                "Review and restore the generated file, then run ui-manager build"
            },
        )
    } else if remaining > 0 || level == Some(0) {
        (
            0,
            "ON_DEMAND",
            "Automatic checks inactive",
            "Run ui-manager check before delivery",
        )
    } else if level >= Some(2) && v["view"] != false && v["compiled"] != true {
        (
            2,
            "BUILD",
            "No matching build for this view",
            "Run ui-manager build against the current brief",
        )
    } else if pre {
        (
            0,
            "PRE",
            "Write eligible; content not yet checked",
            "Run a post-write check on the saved file",
        )
    } else if capability == "none" {
        (
            0,
            "MANUAL",
            "No write hook; retrospective checks only",
            "Run ui-manager check --all",
        )
    } else if let Some(d) = diagnostic {
        let fix = if text(d, "fix").is_empty() {
            text(d, "message")
        } else {
            text(d, "fix")
        };
        (2, text(d, "rule"), text(d, "message"), fix)
    } else if incomplete(v) {
        (
            1,
            "INCOMPLETE",
            "Quick check incomplete",
            "Inspect missing checks and run ui-manager check --all",
        )
    } else {
        (
            0,
            "QUICK",
            "Quick check only",
            "Run ui-manager check before delivery",
        )
    };
    let previous = &v["previous"];
    let repeat = code == 2
        && previous["exitCode"] == 2
        && previous["file"] == file
        && previous["rule"] == rule;
    let page = text(v, "page");
    let location = if page.is_empty() {
        file.clone()
    } else {
        format!("{page} · {file}")
    };
    json!({
        "file":file, "gate":v["gate"], "capability":capability, "rule":rule,
        "exitCode":code, "remainingSeconds":remaining, "stopRetry":repeat,
        "status":match code {1=>"incomplete",2 if pre=>"deny",2=>"repair",_=>rule},
        "decision":if pre && code != 0 {"deny"} else if pre {"allow"} else {"report"},
        "lines":[line(message),line(&location),if repeat {
            format!("Stop automatic retries; ask a maintainer to review {rule}")
        } else {line(fix)}],
        "diagnostics":v["diagnostics"],"skipped":v["skipped"]
    })
}

fn read_state(path: &Path) -> io::Result<Value> {
    match std::fs::symlink_metadata(path) {
        Ok(info) if !info.is_file() || info.is_symlink() => Err(io::ErrorKind::InvalidInput.into()),
        Ok(_) => Ok(serde_json::from_slice(&std::fs::read(path)?)?),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Value::Null),
        Err(e) => Err(e),
    }
}

fn persist(path: &Path, record: &Value) -> io::Result<()> {
    crate::storage::atomic_write(path, &serde_json::to_vec_pretty(record)?)
}

/// Project state is under the caller's exclusive Store lock. No repository
/// settings or host hook configurations are created or modified here.
pub fn run_hook(state: &Path, request: &Value) -> io::Result<Value> {
    if !request.is_object()
        || gate(request).is_none()
        || !matches!(text(request, "snapshotKind"), "" | "workspace")
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let pause = state.join("hook-pause.json");
    let last = state.join("last-hook.json");
    let when = now();
    match text(request, "action") {
        "pause" | "resume" => {
            let seconds = if request["action"] == "pause" {
                PAUSE_SECONDS
            } else {
                0
            };
            let result = json!({"action": request["action"],"gate":request["gate"],
                "pauseUntil":when+seconds,"remainingSeconds":seconds,"exitCode":0,
                "lines":[if seconds==0 {"Checks resumed"} else {"Checks paused locally"},
                    format!("Recovery in {seconds}s"),"Generated ownership and repository checks remain active"]});
            persist(&pause, &result)?;
            Ok(result)
        }
        "check" | "" => {
            let mut v = request.clone();
            v["now"] = when.into();
            v["pauseUntil"] = read_state(&pause)?["pauseUntil"].clone();
            v["previous"] = read_state(&last)?;
            let result = evaluate(&v);
            // A successful preflight is not a successful recheck of the content.
            if result["rule"] != "PRE" {
                persist(&last, &result)?;
            }
            Ok(result)
        }
        _ => Err(io::ErrorKind::InvalidInput.into()),
    }
}
