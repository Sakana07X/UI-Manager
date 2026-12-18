use super::*;
use std::io::Read;
// Pin each existing directory while inspecting or publishing. Deny deletion /
// renaming of the parent; never follow a reparse point, including a junction.
pub(in crate::project) fn pin(path: &Path) -> Result<fs::File> {
    no_links(path).map_err(|_| CONFLICT)?;
    let mut options = fs::File::options();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::{
            FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
            FILE_SHARE_WRITE,
        };
        options
            .access_mode(0)
            .share_mode(FILE_SHARE_READ.0 | FILE_SHARE_WRITE.0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0);
    }
    #[cfg(not(windows))]
    options.read(true);
    let file = options.open(path).map_err(|_| CONFLICT)?;
    let meta = file.metadata().map_err(|_| CONFLICT)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(CONFLICT);
        }
    }
    if !meta.is_dir() || local(path).map_err(|_| CONFLICT)? != path {
        return Err(CONFLICT);
    }
    Ok(file)
}

pub(super) fn exists(path: &Path) -> Result<bool> {
    no_links(path).map_err(|_| CONFLICT)?;
    path.try_exists().map_err(|_| CONFLICT)
}

pub(super) fn matches_document(path: &Path, content: &str) -> Result<bool> {
    if !exists(path)? {
        return Ok(false);
    }
    let meta = fs::symlink_metadata(path).map_err(|_| CONFLICT)?;
    if !meta.is_file() || meta.len() != content.len() as u64 {
        return Ok(false);
    }
    let mut options = fs::File::options();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0);
    }
    let file = options.read(true).open(path).map_err(|_| CONFLICT)?;
    let mut bytes = Vec::new();
    file.take(content.len() as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| CONFLICT)?;
    Ok(bytes == content.as_bytes())
}

fn only(path: &Path, expected: &[&str]) -> Result<bool> {
    let mut count = 0;
    for entry in fs::read_dir(path).map_err(|_| CONFLICT)? {
        let name = entry.map_err(|_| CONFLICT)?.file_name();
        count += 1;
        if count > expected.len() || !expected.iter().any(|item| name == *item) {
            return Ok(false);
        }
    }
    Ok(count == expected.len())
}

pub(super) struct Inspection {
    pub parents: Vec<[u32; 3]>,
    pub states: [&'static str; 2],
    pub state: &'static str,
}

pub(super) fn reject_shadow(client: &str, skills: &Path) -> Result<()> {
    if client == "dsh" && exists(&skills.join("ui-manager.md"))? {
        return Err(CONFLICT);
    }
    Ok(())
}

pub(super) fn inspect(root: &Path, client: &str, docs: &Documents) -> Result<Inspection> {
    let mut pins = vec![pin(root)?];
    if client == "manual" {
        return Ok(Inspection {
            parents: vec![],
            states: ["manual"; 2],
            state: "manual",
        });
    }
    let (base, _) = destination(client)?;
    reject_home(directory_key(root)?)?;
    let mut folder = root.to_owned();
    let mut parents = Vec::new();
    for part in [base, "skills", "ui-manager"] {
        folder.push(part);
        if !exists(&folder)? {
            return Ok(Inspection {
                parents,
                states: ["new"; 2],
                state: "new",
            });
        }
        pins.push(pin(&folder)?);
        parents.push(directory_key(&folder)?);
        if part == "skills" {
            reject_shadow(client, &folder)?;
        }
    }
    compare(&folder, docs, parents)
}

fn compare(folder: &Path, docs: &Documents, parents: Vec<[u32; 3]>) -> Result<Inspection> {
    let refs = folder.join("references");
    let guard = exists(&refs)?.then(|| pin(&refs)).transpose()?;
    let complete = guard.is_some()
        && only(&refs, &["browser-verification.md"])?
        && only(folder, &["SKILL.md", "references"])?;
    let mut states = ["conflict"; 2];
    for (i, (name, text)) in docs.iter().enumerate() {
        if (i == 0 || guard.is_some()) && matches_document(&folder.join(name), text)? {
            states[i] = "exact";
        }
    }
    let state = if complete && states == ["exact"; 2] {
        "exact"
    } else {
        "conflict"
    };
    Ok(Inspection {
        parents,
        states,
        state,
    })
}

pub(crate) fn status(root: &Path, client: &str) -> &'static str {
    documents(None, client)
        .and_then(|docs| inspect(root, client, &docs))
        .map_or("conflict", |result| result.state)
}
