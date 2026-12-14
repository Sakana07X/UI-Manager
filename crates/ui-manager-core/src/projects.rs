//! Project discovery and registration. Never use the common git directory as identity.
use crate::storage::{atomic_write, directory, exclusive, hash, invalid, optional};
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    fs, io,
    path::{Path, PathBuf},
    time::SystemTime,
};

pub fn resolve(explicit: Option<&Path>, roots: &[PathBuf], cwd: &Path) -> io::Result<PathBuf> {
    if let Some(path) = explicit {
        return canonical(path);
    }
    let roots = roots
        .iter()
        .map(|p| canonical(p))
        .collect::<io::Result<BTreeSet<_>>>()?;
    if roots.len() > 1 {
        return Err(invalid(format!("Select a workspace: {roots:?}")));
    }
    let start = canonical(cwd)?;
    let boundary = roots.first();
    if let Some(root) = boundary
        && !start.starts_with(root)
    {
        return Ok(root.clone());
    }
    let mut target = None;
    for dir in start.ancestors() {
        if dir.join(".ui-manager.json").is_file() {
            return Ok(dir.to_owned());
        }
        if target.is_none()
            && ["package.json", "Cargo.toml", "index.html", "vite.config.ts"]
                .iter()
                .any(|marker| dir.join(marker).is_file())
        {
            target = Some(dir.to_owned());
        }
        if dir.join(".git").exists() || Some(dir) == boundary.map(PathBuf::as_path) {
            return Ok(target.unwrap_or_else(|| dir.to_owned()));
        }
    }
    Ok(target.unwrap_or(start))
}

pub(crate) fn canonical(path: &Path) -> io::Result<PathBuf> {
    let root = fs::canonicalize(path)?;
    if !root.is_dir() || root.to_str().is_none() {
        return Err(invalid("Expected a UTF-8 project directory"));
    }
    Ok(root)
}

pub fn identity(root: &Path) -> io::Result<String> {
    let root = canonical(root)?;
    let mut slug = root
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    slug.truncate(48);
    if slug.is_empty() {
        slug.push_str("project");
    }
    let path = root.to_string_lossy();
    #[cfg(windows)]
    let path = path.to_lowercase().replace('\\', "/");
    Ok(format!("{}_{}", slug, &hash(path.as_bytes())[..12]))
}

pub(crate) fn register(home: &Path, state: &Path, root: &Path, id: &str) -> io::Result<()> {
    let _guard = exclusive(&home.join("registry.lock"))?;
    let meta = state.join("meta.json");
    let index = home.join("projects.json");
    let read = |path: &Path| -> io::Result<Value> {
        match optional(path)? {
            Some(bytes) => {
                let v: Value = serde_json::from_slice(&bytes)?;
                if !v.is_object() {
                    return Err(invalid("Invalid project metadata"));
                }
                Ok(v)
            }
            None => Ok(json!({})),
        }
    };
    let mut projects = read(&index)?;
    let mut entry = read(&meta)?;
    let root = json!(root);
    for old in [&entry, &projects[id]] {
        if !old.is_null() && *old != json!({}) && old["root"] != root {
            return Err(invalid("Project identity collision; state left intact"));
        }
    }
    entry["root"] = root;
    entry["id"] = json!(id);
    entry["lastAccess"] = json!(
        SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs()
    );
    entry["pinned"] = json!(projects[id]["pinned"].as_bool().unwrap_or_default());
    projects[id] = entry.clone();
    directory(&state.join("history"))?;
    directory(&state.join("baselines"))?;
    atomic_write(&meta, &serde_json::to_vec(&entry)?)?;
    atomic_write(&index, &serde_json::to_vec(&projects)?)
}
