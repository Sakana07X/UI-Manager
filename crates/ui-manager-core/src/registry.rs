//! Read only the caller-selected asset root. Pack/override precedence belongs to the caller.
use serde_json::Value;
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};

// Exact pre-expansion indexes used by signed installations and locked HTML builds.
pub(crate) const PREVIOUS_ICONS: [(&str, u64, &str); 4] = [
    (
        "registry/core/shared/icons/lucide.index.json",
        4872,
        "e41c6d355e4235ef6787132a964003eda629c98143faf70cd930d4a77b9dfcb9",
    ),
    (
        "registry/core/shared/icons/tabler.index.json",
        4589,
        "67422705f959a25eb363ebbf77289b4478036913ae7ebf11d8bc8ef12d25aa6d",
    ),
    (
        "registry/core/shared/icons/ph.index.json",
        5759,
        "301a56cf3633c5eda5d38f3987b73cc70d47043e77ddb9bf3edc3c1018095101",
    ),
    (
        "registry/core/shared/icons/heroicons.index.json",
        5091,
        "18bd160ec4a67b871a17a005007c1fe3fe3da3fc169d0c4bf7776ba63a0d2070",
    ),
];

pub(crate) fn text(value: &Value) -> Result<&str, String> {
    value
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "expected non-empty string".into())
}
pub(crate) fn slug(value: &Value) -> Result<&str, String> {
    let s = text(value)?;
    if s.len() > 120
        || !s.as_bytes()[0].is_ascii_lowercase()
        || !s
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        return Err(format!("invalid identifier {s}"));
    }
    Ok(s)
}
pub(crate) fn array(value: &Value) -> Result<&[Value], String> {
    value
        .as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| "expected array".into())
}
pub fn find<'a>(assets: &'a [Value], kind: &str, id: &str) -> Result<&'a Value, String> {
    if kind == "palette" {
        return crate::palettes::resolve(id, assets)?
            .value()
            .ok_or_else(|| "System colors have no palette asset".into());
    }
    unique_asset(assets, kind, id)
}

pub(crate) fn unique_asset<'a>(
    assets: &'a [Value],
    kind: &str,
    id: &str,
) -> Result<&'a Value, String> {
    let mut hits = assets.iter().filter(|a| a["kind"] == kind && a["id"] == id);
    let asset = hits.next().ok_or_else(|| format!("missing {kind}: {id}"))?;
    if hits.next().is_some() {
        return Err(format!("ambiguous {kind}: {id}"));
    }
    Ok(asset)
}

fn collect_paths(
    dir: &Path,
    dirs: &mut Vec<PathBuf>,
    paths: &mut Vec<PathBuf>,
) -> Result<(), String> {
    for item in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = item.map_err(|e| e.to_string())?;
        let ty = entry.file_type().map_err(|e| e.to_string())?;
        let path = entry.path();
        // Reject Windows junctions as well as ordinary symlinks before descending.
        crate::storage::check_path(&path).map_err(|e| e.to_string())?;
        if ty.is_dir() {
            dirs.push(path);
        } else if ty.is_file() && path.extension().is_some_and(|x| x == "json") {
            paths.push(path);
        }
    }
    Ok(())
}

pub fn load(shared: &Path) -> Result<Vec<Value>, String> {
    crate::storage::check_path(shared).map_err(|e| e.to_string())?;
    let mut paths = Vec::new();
    let mut dirs = vec![shared.to_owned()];
    while let Some(dir) = dirs.pop() {
        collect_paths(&dir, &mut dirs, &mut paths)?;
    }
    paths.sort();
    let mut seen = BTreeSet::new();
    let mut assets = Vec::new();
    for path in paths {
        // Neither old release caches nor runtime interfaces are a catalog.
        // Private and project records are resolved separately by overrides.
        let allowed = ["lucide", "ph", "heroicons", "tabler"]
            .into_iter()
            .find(|id| path == shared.join("icons").join(format!("{id}.index.json")));
        let Some(expected) = allowed else { continue };
        let bytes = fs::read(&path).map_err(|e| e.to_string())?;
        let item: Value =
            serde_json::from_slice(&bytes).map_err(|e| format!("{}: {e}", path.display()))?;
        let id = text(&item["id"])?;
        let pack = text(&item["pack"])?;
        if pack != "core"
            || id != expected
            || item["kind"] != "icon"
            || item["source"]["verification"] != "verified"
        {
            return Err(format!("Invalid offline icon index: {expected}"));
        }
        if item["schemaVersion"] != 1 || !seen.insert((pack.to_owned(), id.to_owned())) {
            return Err(format!("duplicate or unsupported asset {pack}:{id}"));
        }
        text(&item["kind"])?;
        text(&item["version"])?;
        assets.push(item);
    }
    Ok(assets)
}

#[cfg(test)]
pub(crate) fn fixture() -> Vec<Value> {
    load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../registry/core/shared")).unwrap()
}
#[cfg(test)]
pub(crate) fn orders() -> Value {
    serde_json::from_str(include_str!(
        "../../../packages/target-vue3/example/.ui-manager.json"
    ))
    .unwrap()
}
