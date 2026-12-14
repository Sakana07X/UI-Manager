//! Fixed, read-only probes shared by local entry points. The caller owns both roots.
//! No project scripts run, and neither paths nor raw errors leave this module.
use crate::storage::{check_path, hash};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::BTreeSet,
    fs,
    io::Read,
    path::{Component, Path},
};

#[derive(Debug, Serialize)]
pub struct WorkspaceChecks {
    pub project: bool,
    pub lock: bool,
    pub layout: bool,
    /// Permission hint, not a guarantee that a subsequent write will succeed.
    pub writable: Option<bool>,
    pub cli: bool,
}

fn safe(path: &Path) -> bool {
    path.is_absolute()
        && !path
            .components()
            .any(|segment| segment == Component::ParentDir)
        && path.ancestors().all(|p| check_path(p).is_ok())
}

fn read(path: &Path) -> Option<Vec<u8>> {
    const LIMIT: u64 = 2_000_000;
    if !safe(path) || !path.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= LIMIT).then_some(bytes)
}

fn json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&read(path)?).ok()
}

const SHARED: [&str; 7] = [
    "app-shell.layout.vue",
    "icons-sprite.svg",
    "icons.d.ts",
    "layout.css",
    "motion.d.ts",
    "tokens.css",
    "transitions.css",
];
pub(crate) fn generated(project: &Value) -> Option<BTreeSet<String>> {
    let pages = project["pages"].as_array()?;
    if project["schemaVersion"] != 1
        || project["target"] != "vue3"
        || !(1..=100).contains(&pages.len())
    {
        return None;
    }
    let mut files = BTreeSet::from(SHARED.map(str::to_owned));
    for page in pages {
        let id = crate::registry::slug(&page["id"]).ok()?;
        if !files.insert(format!("{id}.layout.vue")) {
            return None;
        }
    }
    Some(files)
}

/// Read-only integrity of managed layout output; deliberately separate from
/// evidence that business views actually mount the generated slots.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutDetail {
    pub reason: &'static str,
    pub page_count: usize,
    pub expected_count: usize,
    pub matched_count: usize,
    pub missing_count: usize,
    pub empty_count: usize,
    pub unreadable_count: usize,
    pub changed_count: usize,
    pub examples: Vec<String>,
}

fn absent(path: &Path) -> bool {
    safe(path)
        && matches!(fs::symlink_metadata(path), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
}
fn layouts(root: &Path, names: Option<&BTreeSet<String>>) -> LayoutDetail {
    let mut detail = LayoutDetail {
        reason: "project-invalid",
        ..Default::default()
    };
    let Some(names) = names else { return detail };
    detail.expected_count = names.len();
    detail.page_count = names.len() - SHARED.len();
    let file = root.join(".ui-manager/generated.json");
    let Some(Value::Object(manifest)) = json(&file) else {
        detail.reason = if absent(&file) {
            "manifest-missing"
        } else {
            "manifest-invalid"
        };
        return detail;
    };
    // Never open, retain or display unrecognized names from a user's manifest.
    if manifest.len() != names.len() || names.iter().any(|key| !manifest.contains_key(key)) {
        detail.reason = "manifest-mismatch";
        return detail;
    }
    if !manifest.values().all(|v| {
        v.as_str()
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|ch| ch.is_ascii_hexdigit()))
    }) {
        detail.reason = "manifest-invalid";
        return detail;
    }
    for name in names {
        let path = root.join("src/ui-gen").join(name);
        match read(&path) {
            None if absent(&path) => detail.missing_count += 1,
            None => detail.unreadable_count += 1,
            Some(bytes) if bytes.is_empty() => detail.empty_count += 1,
            Some(bytes) if manifest[name] != hash(&bytes) => detail.changed_count += 1,
            Some(_) => {
                detail.matched_count += 1;
                continue;
            }
        }
        if detail.examples.len() < 3 {
            detail.examples.push(format!("src/ui-gen/{name}"));
        }
    }
    detail.reason = if detail.missing_count > 0 {
        "files-missing"
    } else if detail.empty_count > 0 {
        "files-empty"
    } else if detail.unreadable_count > 0 {
        "files-unreadable"
    } else if detail.changed_count > 0 {
        "files-changed"
    } else {
        "ok"
    };
    detail
}

pub(crate) fn layouts_healthy(root: &Path, brief: &Value) -> bool {
    layouts(root, generated(brief).as_ref()).reason == "ok"
}

pub fn inspect(root: &Path, cli: &Path) -> WorkspaceChecks {
    inspect_detailed(root, cli).0
}

pub fn inspect_detailed(root: &Path, cli: &Path) -> (WorkspaceChecks, LayoutDetail) {
    let pages = json(&root.join(".ui-manager.json"))
        .as_ref()
        .and_then(generated);
    let lock = json(&root.join(".ui-manager/lock.json")).is_some_and(|value| {
        value["schemaVersion"] == 1
            && value["target"]["id"] == "@ui-manager/target-vue3"
            && value["target"]["version"]
                .as_str()
                .is_some_and(|s| !s.is_empty())
            && value["assets"]
                .as_array()
                .is_some_and(|assets| !assets.is_empty())
    });
    let writable = if safe(root) {
        fs::metadata(root)
            .ok()
            .filter(|meta| meta.is_dir())
            .map(|meta| !meta.permissions().readonly())
    } else {
        None
    };
    let detail = layouts(root, pages.as_ref());
    (
        WorkspaceChecks {
            project: pages.is_some(),
            lock,
            layout: detail.reason == "ok",
            writable,
            cli: safe(cli) && cli.is_file() && cli.metadata().is_ok_and(|meta| meta.len() > 0),
        },
        detail,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn missing_or_invalid_projects_are_not_successes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("missing");
        let checks = inspect(dir.path(), &file);
        assert!(!checks.project && !checks.lock && !checks.layout && !checks.cli);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
        let project = json!({"schemaVersion":1,"target":"vue3","pages":[{"id":"../private"}]});
        assert!(generated(&project).is_none());
        let mut valid = project.clone();
        valid["pages"][0]["id"] = "a".repeat(120).into();
        assert_eq!(generated(&valid).unwrap().len(), 8);
        valid["pages"][0]["id"] = "a".repeat(121).into();
        assert!(generated(&valid).is_none());
        let serialized = serde_json::to_string(&checks).unwrap();
        assert!(!serialized.contains("private"));
        assert!(!serialized.contains(dir.path().file_name().unwrap().to_str().unwrap()));
    }
}
