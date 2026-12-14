use std::{
    collections::BTreeMap,
    fs,
    path::{Component, Path, PathBuf},
};

#[derive(Default)]
pub struct Roots(BTreeMap<PathBuf, PathBuf>);

fn linked(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.is_symlink()
    }
}

// Never walk UNC shares, device names, or a link in any ancestor, even if it
// appears to lead back to a registered directory. Re-evaluate on every call.
fn local_directory(value: &str) -> Option<PathBuf> {
    let path = Path::new(value);
    if !path.is_absolute()
        || value.starts_with("//")
        || value.starts_with(r"\\")
        || value.split(['/', '\\']).any(|p| matches!(p, "." | ".."))
    {
        return None;
    }
    #[cfg(windows)]
    if !matches!(path.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
    {
        return None;
    }
    for ancestor in path
        .ancestors()
        .filter(|p| p.parent().is_some())
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
    {
        let meta = fs::symlink_metadata(ancestor).ok()?;
        if linked(&meta) || !meta.is_dir() {
            return None;
        }
    }
    let canonical = path.canonicalize().ok()?;
    canonical.parent()?;
    Some(canonical)
}

fn project(root: &Path) -> bool {
    fs::symlink_metadata(root.join(".ui-manager.json")).is_ok_and(|m| m.is_file() && !linked(&m))
        && [".ui-manager", "src", "src/ui-gen"].iter().all(|p| {
            match fs::symlink_metadata(root.join(p)) {
                Ok(meta) => meta.is_dir() && !linked(&meta),
                Err(e) => e.kind() == std::io::ErrorKind::NotFound,
            }
        })
}

impl Roots {
    pub fn register(&mut self, value: &str) -> Result<(), &'static str> {
        let root = local_directory(value)
            .filter(|p| project(p))
            .ok_or("Expected an absolute, local UI-Manager workspace")?;
        if self.0.values().any(|known| *known == root) {
            return Err("Duplicate workspace");
        }
        self.0.insert(PathBuf::from(value), root);
        Ok(())
    }
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
    pub fn resolve(&self, value: &str) -> Option<PathBuf> {
        // Do not probe arbitrary unregistered paths, including network paths.
        let granted = self.0.get(Path::new(value))?;
        let path = local_directory(value)?;
        (granted == &path && project(&path)).then_some(path)
    }
}

// The check command accepts a single project-relative source file, not a
// glob or an arbitrary path. Keep its representation stable across platforms.
pub fn source_file(root: &Path, name: &str) -> bool {
    if name.contains(['\\', ':', '\0'])
        || !name.starts_with("src/")
        || name.split('/').any(|p| matches!(p, "" | "." | ".."))
    {
        return false;
    }
    let mut path = root.to_owned();
    for component in Path::new(name).components() {
        let Component::Normal(segment) = component else {
            return false;
        };
        path.push(segment);
        if !fs::symlink_metadata(&path).is_ok_and(|m| !linked(&m)) {
            return false;
        }
    }
    path.is_file() && path.canonicalize().is_ok_and(|p| p.starts_with(root))
}
