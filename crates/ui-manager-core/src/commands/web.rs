use super::*;
use std::collections::BTreeMap;

const MANIFEST: &str = ".ui-manager/generated.json";
type Files = BTreeMap<String, String>;

mod bind;
mod inputs;
mod publish;
#[cfg(test)]
mod tests;

pub use bind::seed;
pub use inputs::lock;
use inputs::{private_icons, selected};

fn check_views<'a>(root: &Path, b: &'a Value, strict: bool) -> Result<Vec<&'a str>> {
    let mut pending = vec![];
    for page in array(&b["pages"]) {
        let name = required(page, "view")?;
        let path = under(root, name)?;
        if !strict && !path.try_exists()? {
            pending.push(name);
            continue;
        }
        bind::bindings(page, &fs::read_to_string(path)?)?;
    }
    Ok(pending)
}

fn changed_paths(root: &Path, changes: &[publish::Change]) -> Vec<String> {
    changes
        .iter()
        .filter_map(|c| c.path.strip_prefix(root.join("src/ui-gen")).ok())
        .map(|file| format!("src/ui-gen/{}", file.to_string_lossy()))
        .collect()
}

fn ensure_inputs_stable(root: &Path, b: &Value, custom: &Files, lock: &Value) -> Result<()> {
    if private_icons(root, b)? != *custom
        || brief(root)? != *b
        || read(&under(root, ".ui-manager/lock.json")?)? != *lock
    {
        return Err(invalid("Inputs changed during compilation"));
    }
    Ok(())
}

pub fn compile(s: &Store, b: &Value, strict: bool) -> Result<Value> {
    let root = &s.root;
    let data = assets(s, b)?;
    let lock = read(&under(root, ".ui-manager/lock.json")?)?;
    let custom = private_icons(root, b)?;
    let mut expected = selected(b, &data, &custom)?;
    if let Some((_, id)) = crate::update::registry(root)? {
        expected["release"] = id.into()
    }
    if expected != lock {
        return Err(invalid("HTML asset lock mismatch"));
    }
    let mut files = crate::target_html::compile_with(b, &data, &custom).map_err(invalid)?;
    for (name, body) in &mut files {
        *body = bind::stamped(name, body);
    }
    let pending = check_views(root, b, strict)?;
    let changes = publish::compare(root, files, strict)?;
    if strict && !changes.is_empty() {
        return Err(invalid("HTML generated drift"));
    }
    let changed = changed_paths(root, &changes);
    if !changes.is_empty() {
        fs::create_dir_all(under(root, "src/ui-gen")?)?;
        ensure_inputs_stable(root, b, &custom, &lock)?;
        publish::publish(&changes)?;
    }
    Ok(json!({"changed":changed,"pending":pending}))
}
