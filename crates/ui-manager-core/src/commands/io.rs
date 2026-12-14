use super::*;
use sha2::{Digest, Sha256};
use std::path::Component;

pub fn sha(input: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(input))
}
pub fn short(value: &Value) -> String {
    sha(value.to_string())[..12].to_owned()
}
pub fn read(path: &Path) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
pub fn save(path: &Path, value: &Value) -> Result<()> {
    atomic_write(path, &serde_json::to_vec(value)?)?;
    Ok(())
}
pub fn resources() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    for parent in exe.ancestors().skip(1).take(4) {
        if parent.join("registry/core/shared").is_dir()
            && parent.join("packages/target-vue3/package.json").is_file()
        {
            return Ok(parent.to_path_buf());
        }
    }
    Err(CommandError::new(
        "RESOURCE_MISSING",
        "Expected registry/core/shared and packages/target-vue3 alongside this workspace build",
    ))
}
pub fn assets(store: &Store, brief: &Value) -> Result<Vec<Value>> {
    Ok(crate::overrides::merge(store, brief, core_assets(store)?)?)
}
pub fn core_assets(store: &Store) -> Result<Vec<Value>> {
    let path = crate::update::registry(&store.root)?
        .map(|(path, _)| path)
        .unwrap_or(resources()?.join("registry/core/shared"));
    let core = crate::registry::load(&path).map_err(|e| CommandError::new("REGISTRY", e))?;
    Ok(core)
}

pub fn under(root: &Path, relative: &str) -> Result<PathBuf> {
    if relative
        .split('/')
        .any(|part| part.is_empty() || part.ends_with(['.', ' ']))
        || relative.contains([':', '\\', '\0'])
        || relative.is_empty()
        || relative.starts_with('/')
    {
        return Err(invalid("Invalid workspace path"));
    }
    let mut dest = root.to_path_buf();
    for part in Path::new(relative).components() {
        let Component::Normal(name) = part else {
            return Err(invalid("Path outside workspace"));
        };
        dest.push(name);
        if let Ok(info) = fs::symlink_metadata(&dest) {
            if info.is_symlink() {
                return Err(invalid(format!("Linked path: {relative}")));
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if info.file_attributes() & 0x400 != 0 {
                    return Err(invalid("Linked path"));
                }
            }
        }
    }
    Ok(dest)
}
pub fn collect(root: &Path, dir: &str, paths: &mut Vec<String>) -> Result<()> {
    let folder = under(root, dir)?;
    if !folder.try_exists()? {
        return Ok(());
    }
    if dir.len() > 1024 || paths.len() > 20000 {
        return Err(invalid("Workspace too large"));
    }
    for e in fs::read_dir(folder)? {
        let e = e?;
        let name = format!(
            "{dir}/{}",
            e.file_name()
                .to_str()
                .ok_or_else(|| invalid("Non-UTF8 path"))?
        );
        if name.starts_with("src/")
            && name != "src/ui-gen"
            && workspace::blocked(name.rsplit('/').next().unwrap_or_default())
        {
            continue;
        }
        if name.ends_with(".bak") || name.ends_with(".tmp") {
            continue;
        }
        let path = under(root, &name)?;
        if path.is_dir() {
            collect(root, &name, paths)?
        } else if path.is_file() {
            paths.push(name)
        }
    }
    Ok(())
}
pub fn brief(root: &Path) -> Result<Value> {
    let path = under(root, ".ui-manager.json")?;
    if !path.is_file() {
        return Err(CommandError::new("NOT_PROJECT", "Missing .ui-manager.json"));
    }
    let value = read(&path)?;
    if value["schemaVersion"] != 1
        || !matches!(value["target"].as_str(), Some("vue3" | "html"))
        || array(&value["pages"]).is_empty()
    {
        return Err(invalid("Unsupported schemaVersion, target or pages"));
    }
    for p in array(&value["pages"]) {
        let view = required(p, "view")?;
        let valid = if value["target"] == "vue3" {
            workspace::vue_view(view)
        } else {
            view.starts_with("src/")
        };
        if !slug(required(p, "id")?) || !valid {
            return Err(invalid("Bad page id or view"));
        }
        under(root, required(p, "view")?)?;
    }
    workspace::outside_views(root, &value, &mut Vec::new())?;
    Ok(value)
}
