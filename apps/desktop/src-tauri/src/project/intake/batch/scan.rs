use super::*;
use std::collections::HashSet;

const LIMIT: usize = 20;
const MIB: u64 = 1 << 20;

#[derive(Default)]
pub(super) struct Scan {
    pub paths: Vec<PathBuf>,
    pub truncated: bool,
    visited: usize,
}

fn hidden(path: &Path) -> bool {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    if name.starts_with('.') || name.eq_ignore_ascii_case("node_modules") {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if path.parent().is_some() {
            return !fs::symlink_metadata(path).is_ok_and(|m| m.file_attributes() & 2 == 0);
        }
    }
    false
}

fn checked(path: &Path) -> Result<PathBuf> {
    let path = local(path)?;
    if path.ancestors().any(hidden) {
        return Err(INVALID);
    }
    Ok(path)
}

fn supported(path: &Path, scope: Scope) -> bool {
    let Some(name) = path
        .file_name()
        .and_then(|v| v.to_str())
        .filter(|s| safe(s))
    else {
        return false;
    };
    if name.to_ascii_lowercase().ends_with(".license.txt") {
        return false;
    }
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "css" | "hex" | "json" | "txt" | "md" | "html" | "vue"
    ) || (scope == Scope::Project && ext == "svg")
}

impl Scan {
    pub(super) fn walk(&mut self, dir: &Path, scope: Scope, depth: u8) -> Result<()> {
        let dir = checked(dir)?;
        for entry in fs::read_dir(dir).map_err(|_| INVALID)? {
            if (self.paths.len() >= LIMIT && self.truncated) || self.visited >= 4096 {
                self.truncated = true;
                break;
            }
            self.visited += 1;
            let Ok(entry) = entry else {
                self.truncated = true;
                continue;
            };
            let path = entry.path();
            if hidden(&path) || no_links(&path).is_err() {
                continue;
            }
            if depth < 3 && path.is_dir() {
                self.descend(&path, scope, depth + 1);
            } else if path.is_file() && supported(&path, scope) {
                self.push(path);
            }
        }
        Ok(())
    }

    pub(super) fn descend(&mut self, path: &Path, scope: Scope, depth: u8) {
        if self.walk(path, scope, depth).is_err() {
            self.truncated = true;
        }
    }

    fn push(&mut self, path: PathBuf) {
        if self.paths.len() < LIMIT {
            self.paths.push(path)
        } else {
            self.truncated = true
        }
    }

    pub fn pick(owner: isize, scope: Scope, folder: bool) -> Result<Option<Self>> {
        let mut scan = Self::default();
        if folder {
            let Some(dir) = picker::choose_intake_folder(owner)? else {
                return Ok(None);
            };
            scan.walk(&dir, scope, 0)?;
        } else {
            let files = picker::choose_files(owner)?;
            if files.is_empty() {
                return Ok(None);
            }
            for file in files {
                scan.push(file)
            }
        }
        scan.paths.sort();
        Ok(Some(scan))
    }
}

pub(super) fn input(path: &Path, scope: Scope, total: &mut u64) -> Result<PathBuf> {
    let path = checked(path)?;
    let meta = fs::metadata(&path).map_err(|_| INVALID)?;
    if !supported(&path, scope)
        || !meta.is_file()
        || !(1..=MIB).contains(&meta.len())
        || *total + meta.len() > 10 * MIB
    {
        return Err("INVALID_INPUT");
    }
    *total += meta.len();
    Ok(path)
}

pub(super) fn slug(path: &Path, prefix: &str, used: &mut HashSet<String>) -> String {
    let file = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    let stem = file
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let mut base = format!("{prefix}-{stem}").trim_matches('-').to_owned();
    if base.is_empty() {
        base.push_str("asset")
    }
    if !base.starts_with(|c: char| c.is_ascii_lowercase()) {
        base.insert_str(0, "asset-")
    }
    base.truncate(96);
    let mut name = base.clone();
    let mut index = 1;
    while !used.insert(name.clone()) {
        index += 1;
        let suffix = format!("-{index}");
        base.truncate(96 - suffix.len());
        name = format!("{base}{suffix}");
    }
    name
}
