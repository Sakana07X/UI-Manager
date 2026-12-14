//! Resolve by (kind, id). An explicit full asset takes precedence over
//! lower-level ambiguity; otherwise a tie requires an explicit source choice.
use crate::storage::{Store, check_path, invalid, optional};
use serde_json::Value;
use std::{collections::BTreeMap, fs, io, path::Path};

fn read_layer(dir: &Path, prefix: &str, rows: &mut Vec<(String, Value)>) -> io::Result<()> {
    check_path(dir)?;
    if !dir.try_exists()? {
        return Ok(());
    }
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let p = entry.path();
        check_path(&p)?;
        let source = format!("{prefix}/{}", entry.file_name().to_string_lossy());
        if p.is_dir() {
            read_layer(&p, &source, rows)?
        } else if p.extension().is_some_and(|s| s == "json") && p.is_file() {
            let v = serde_json::from_slice(&fs::read(p)?)?;
            rows.push((source, v));
        }
    }
    Ok(())
}
fn identifier(v: &Value) -> io::Result<&str> {
    let text = v
        .as_str()
        .ok_or_else(|| invalid("Expected asset identifier"))?;
    if text.is_empty()
        || text.len() > 120
        || !text
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-.".contains(&c))
        || text.starts_with('.')
        || text.ends_with('.')
    {
        return Err(invalid("Invalid asset identifier"));
    }
    Ok(text)
}

pub fn merge(store: &Store, brief: &Value, core: Vec<Value>) -> io::Result<Vec<Value>> {
    resolve(store, brief, core, false)
}

// The Vue compiler only reads project-owned overrides and the pinned core.
// Imported global assets are discoverable, but are not selectable in Studio
// until the user has reviewed a reproducible copy for this project.
pub(crate) fn resolve(
    store: &Store,
    brief: &Value,
    core: Vec<Value>,
    studio: bool,
) -> io::Result<Vec<Value>> {
    let mut packs = vec![];
    let mut global = vec![];
    let mut local = vec![];
    let active = optional(&store.home.join("current.json"))?
        .map(|b| serde_json::from_slice::<Value>(&b))
        .transpose()?;
    if let Some(active) = active {
        let release = store
            .home
            .join("releases")
            .join(identifier(&active["current"])?);
        check_path(&release)?;
        let folder = release.join("packs");
        check_path(&folder)?;
        for pack in brief["enabledPacks"].as_array().into_iter().flatten() {
            let id = identifier(pack)?;
            if !id.eq_ignore_ascii_case("core") && !id.eq_ignore_ascii_case("pack-calm-motion") {
                read_layer(&folder.join(id), &format!("packs/{id}"), &mut packs)?
            }
        }
    }
    read_layer(
        &store.home.join("user-registry"),
        "user-registry",
        &mut global,
    )?;
    if studio {
        global.retain(|(_, asset)| asset["private"] != true);
    }
    check_path(&store.root.join(".ui-manager"))?;
    read_layer(
        &store.root.join(".ui-manager/overrides"),
        "overrides",
        &mut local,
    )?;
    let inline = brief["assetOverrides"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(n, v)| (format!("brief/{n}"), v.clone()))
        .collect();
    let base = core
        .into_iter()
        .map(|v| {
            let source = format!(
                "core/{}/{}",
                v["kind"].as_str().unwrap_or_default(),
                v["id"].as_str().unwrap_or_default()
            );
            (source, v)
        })
        .collect();
    let mut slots = BTreeMap::<String, Vec<(String, Value)>>::new();
    for mut level in [inline, local, global, packs, base] {
        level.sort_by(|a, b| a.0.cmp(&b.0));
        let mut grouped = BTreeMap::<String, Vec<(String, Value)>>::new();
        for (source, v) in level {
            if v["schemaVersion"] != 1 || !v["version"].is_string() || !v["pack"].is_string() {
                return Err(invalid(format!("Unsupported asset: {source}")));
            }
            let key = format!("{}:{}", identifier(&v["kind"])?, identifier(&v["id"])?);
            if let Some(choice) = brief["assetSelections"][&key].as_str()
                && choice != source
            {
                continue;
            }
            grouped.entry(key).or_default().push((source, v));
        }
        for (key, candidates) in grouped {
            slots.entry(key).or_insert(candidates);
        }
    }
    if let Some(selected) = brief["assetSelections"].as_object() {
        for key in selected.keys() {
            if !slots.contains_key(key) {
                return Err(invalid(format!("Unknown asset selection: {key}")));
            }
        }
    }
    let mut result = vec![];
    for (key, mut candidates) in slots {
        if candidates.len() != 1 {
            let choices = candidates.into_iter().map(|x| x.0).collect::<Vec<_>>();
            return Err(invalid(format!(
                "Set assetSelections[{key}] to one of {choices:?}"
            )));
        }
        result.push(candidates.pop().unwrap().1);
    }
    Ok(result)
}
