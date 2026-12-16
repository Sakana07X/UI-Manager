use super::*;

const INDEX: &str = include_str!(concat!(env!("OUT_DIR"), "/runtime.json"));

type Files = BTreeMap<String, String>;
pub fn manifest() -> Result<&'static Files> {
    static FILES: OnceLock<Files> = OnceLock::new();
    let files = FILES.get_or_init(|| serde_json::from_str(INDEX).unwrap_or_default());
    if files.is_empty() {
        return Err(MISSING);
    }
    Ok(files)
}

fn linked(info: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if info.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    info.is_symlink()
}

pub(super) fn no_links(path: &Path) -> Result<()> {
    if !path.is_absolute() {
        return Err(MISSING);
    }
    for part in path.ancestors() {
        match fs::symlink_metadata(part) {
            Ok(info) if linked(&info) => return Err(MISSING),
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(MISSING),
        }
    }
    Ok(())
}

pub fn verified(root: &Path, name: &str) -> Result<Vec<u8>> {
    let expected = manifest()?.get(name).ok_or(MISSING)?;
    let path = root.join(name);
    no_links(&path)?;
    let meta = fs::metadata(&path).map_err(|_| MISSING)?;
    if !meta.is_file() || meta.len() > 128 * 1024 * 1024 {
        return Err(MISSING);
    }
    let bytes = fs::read(path).map_err(|_| MISSING)?;
    if &hash(&bytes) != expected {
        return Err(MISSING);
    }
    Ok(bytes)
}

// Always check the executable-adjacent runtime, never a project's dependencies.
pub(super) fn trusted(base: &Path) -> Result<()> {
    let index = manifest()?;
    if !index.contains_key("bin/node.exe")
        || !index.contains_key("node_modules/@ui-manager/target-vue3/dist/cli.js")
        || base
            .join("packages/target-vue3/dist")
            .try_exists()
            .map_err(|_| MISSING)?
    {
        return Err(MISSING);
    }
    for name in index.keys().filter(|name| {
        name.starts_with("bin/")
            || name.starts_with("node_modules/")
            || name.starts_with("registry/core/shared/")
    }) {
        verified(base, name)?;
    }
    Ok(())
}

#[cfg(windows)]
fn drive(path: &Path) -> Result<()> {
    use std::path::{Component, Prefix};
    use windows::{Win32::Storage::FileSystem::GetDriveTypeW, core::HSTRING};
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return Err(STALE);
    };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else {
        return Err(STALE);
    };
    let root = HSTRING::from(format!("{}:\\", letter as char));
    // SAFETY: root is an owned NUL-terminated drive root. DRIVE_FIXED only.
    if unsafe { GetDriveTypeW(&root) } != 3 {
        return Err(STALE);
    }
    Ok(())
}

pub(super) fn local(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute()
        || path.parent().is_none()
        || path
            .components()
            .any(|x| matches!(x, std::path::Component::ParentDir))
    {
        return Err(STALE);
    }
    #[cfg(windows)]
    drive(path)?;
    no_links(path).map_err(|_| STALE)?;
    // The data home may not yet exist. Resolve the closest existing ancestor
    // first so a short-name alias cannot defeat the disjoint-root check.
    let mut at = path;
    let mut missing = Vec::new();
    while !at.try_exists().map_err(|_| STALE)? {
        missing.push(at.file_name().ok_or(STALE)?);
        at = at.parent().ok_or(STALE)?;
    }
    let mut resolved = at.canonicalize().map_err(|_| STALE)?;
    for part in missing.into_iter().rev() {
        resolved.push(part)
    }
    let name = resolved.to_str().ok_or(STALE)?;
    if name
        .chars()
        .any(|ch| ch.is_control() || matches!(ch,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
    {
        return Err(STALE);
    }
    Ok(resolved)
}

pub(super) fn separate(a: &Path, b: &Path) -> Result<()> {
    let a = PathBuf::from(a.to_str().ok_or(STALE)?.to_lowercase());
    let b = PathBuf::from(b.to_str().ok_or(STALE)?.to_lowercase());
    if a.starts_with(&b) || b.starts_with(&a) {
        return Err(STALE);
    }
    Ok(())
}

#[cfg(windows)]
pub(super) fn directory_key(path: &Path) -> Result<[u32; 3]> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS, GetFileInformationByHandle,
        },
    };
    let folder = fs::File::options()
        .access_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
        .open(path)
        .map_err(|_| STALE)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: folder owns this handle for the duration of the call.
    unsafe { GetFileInformationByHandle(HANDLE(folder.as_raw_handle()), &mut info) }
        .map_err(|_| STALE)?;
    Ok([
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    ])
}
#[cfg(not(windows))]
pub(super) fn directory_key(_: &Path) -> Result<[u32; 3]> {
    Err(STALE)
}
