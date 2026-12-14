//! Evidence for one completed check, distinct from read/build and quick events.
use super::{blocks, gate, incomplete, local, now, persist, text};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    io,
    path::Path,
    sync::LazyLock,
    time::{SystemTime, UNIX_EPOCH},
};

// Invalidate local evidence even when the package version has not changed.
static REVISION: LazyLock<String> = LazyLock::new(|| {
    let mut hash = Sha256::new();
    for module in [
        include_str!("../rules.rs"),
        include_str!("../rules/markup.rs"),
        include_str!("../rules/styles.rs"),
        include_str!("../hooks.rs"),
        include_str!("validation.rs"),
    ] {
        hash.update(module.as_bytes());
    }
    crate::storage::hex(&hash.finalize())
});
const SCOPE: &[&str] = &[
    "project",
    "worktree",
    "snapshotKind",
    "snapshot",
    "scope",
    "rev",
    "target",
    "targetVersion",
    "gate",
];

fn usable_scope(request: &Value) -> bool {
    SCOPE
        .iter()
        .all(|key| !text(request, key).trim().is_empty())
        && matches!(
            text(request, "snapshotKind"),
            "workspace" | "staged" | "candidate"
        )
        && matches!(text(request, "target"), "vue3" | "html")
        && gate(request).is_some()
}

fn digest_set(values: &Value) -> bool {
    values.as_object().is_some_and(|items| {
        !items.is_empty()
            && items.iter().all(|(file, digest)| {
                local(file)
                    && !file.contains('\\')
                    && digest.as_str().is_some_and(|s| !s.trim().is_empty())
            })
    })
}

/// Local lookup only. The caller must obtain current digests from the same
/// worktree and snapshot source, not from the previous receipt or a client.
pub fn is_current(record: &Value, request: &Value) -> bool {
    matches_snapshot(record, request)
        && record["status"] == "pass"
        && record["exitCode"] == 0
        && text(record, "receipt").starts_with("UIM-PASS-")
}

// A failed check may supply current diagnostics, but never a passing receipt.
pub(crate) fn matches_snapshot(record: &Value, request: &Value) -> bool {
    usable_scope(request)
        && record["rulesRevision"] == REVISION.as_str()
        && SCOPE.iter().all(|key| {
            record[*key] == request[*key]
                || (*key == "scope" && record["scope"] == "all" && record["all"] == true)
        })
}

/// Full path. Inputs come only from the checker, not a user-supplied verdict.
/// Missing, inapplicable, failed, and out-of-date checks are distinct outcomes.
pub fn validate(v: &Value) -> Value {
    let level = gate(v).unwrap_or(3);
    let vue = v["target"] == "vue3";
    let mut skipped = v["skipped"].as_array().cloned().unwrap_or_default();
    let mut need = |met: bool, label: &str| {
        if !met {
            skipped.push(label.into());
        }
    };
    need(usable_scope(v), "scope");
    need(
        matches!(text(v, "via"), "cli" | "mcp" | "local" | "ci"),
        "entrypoint",
    );
    need(digest_set(&v["files"]), "input digests");
    need(digest_set(&v["outputs"]), "output digests");
    need(!text(v, "after").is_empty(), "final snapshot");
    need(v["general"] == true, "UI001-UI006");
    need(v["compiled"] == true, "generated output comparison");
    need(v["bindings"] == true, "slot bindings");
    need(v["quick"] != true && v["paused"] != true, "full validation");
    if v["snapshotKind"] == "candidate" {
        // An untrusted project cannot select a weaker policy for CI.
        need(level == 3 && v["via"] == "ci", "candidate L3");
    }
    if level == 3 || v["scope"] == "all" {
        need(v["all"] == true, "all files");
    }
    if vue {
        need(v["vueAst"] == true, "VUE001-VUE003");
        if level == 3 || v["all"] == true {
            need(v["typecheck"] == true, "vue-tsc");
        }
    }
    if incomplete(v) && skipped.is_empty() {
        skipped.push("diagnostic evidence".into());
    }
    let diagnostics = v["diagnostics"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let count = |severity: &str| {
        diagnostics
            .iter()
            .filter(|d| d["severity"] == severity)
            .count()
    };
    let (status, code) = if !text(v, "after").is_empty() && v["snapshot"] != v["after"] {
        ("stale", 1)
    } else if diagnostics.iter().any(|d| blocks(d, level)) {
        ("blocked", 2)
    } else if !skipped.is_empty() {
        ("incomplete", 1)
    } else {
        ("pass", 0)
    };
    let mut result = json!({
        "status":status,"exitCode":code,"via":v["via"],"rulesRevision":REVISION.as_str(),
        "blockers":count("blocker"),"warnings":count("warning"),"review":count("review"),
        "diagnostics":diagnostics,"skipped":skipped,"all":v["all"]==true,
        "notApplicable":if vue {json!([])} else {json!(["VUE001","VUE002","VUE003","vue-tsc"])},
        "files":v["files"],"outputs":v["outputs"],"after":v["after"],
        "receipt":null, "checkedAt":now()
    });
    for &key in SCOPE {
        result[key] = v[key].clone();
    }
    if code == 0 {
        // Rechecking an unchanged page after review must be a distinct event.
        let mut hash = Sha256::new();
        hash.update(result.to_string().as_bytes());
        hash.update(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
                .to_le_bytes(),
        );
        let index = crate::storage::hex(&hash.finalize()[..6]);
        result["receipt"] = format!("UIM-PASS-{}", index.to_ascii_uppercase()).into();
    }
    result
}

/// Persist failures as well as passes, but never replace a workspace result
/// with a check of another snapshot source or a quick check.
pub fn record_validation(state: &Path, request: &Value) -> io::Result<Value> {
    let file = match text(request, "snapshotKind") {
        "workspace" => "last-validation.json",
        "staged" => "last-staged-validation.json",
        "candidate" => "last-candidate-validation.json",
        _ => return Err(io::ErrorKind::InvalidInput.into()),
    };
    if request["quick"] == true {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let result = validate(request);
    persist(&state.join(file), &result)?;
    Ok(result)
}
