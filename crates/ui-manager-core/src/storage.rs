//! Shared data, per-worktree state and versioned project inputs have distinct lifetimes.
use crate::projects;
use rusqlite::Connection;

use sha2::{Digest, Sha256};
use std::{
    env,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tempfile::NamedTempFile;

pub const STATE_LIMIT: u64 = 512 * 1024;
pub const HOME_LIMIT: u64 = 25 * 1024 * 1024;
pub const BRIEF_TARGET: u64 = 30 * 1024;

pub struct Store {
    pub root: PathBuf,
    pub home: PathBuf,
    pub state: PathBuf,
    pub id: String,
    _lock: File,
    pub(crate) expected: std::cell::RefCell<[Option<String>; 2]>,
}

pub fn home() -> io::Result<PathBuf> {
    for (key, name) in [
        ("UI_MANAGER_HOME", ""),
        ("LOCALAPPDATA", "UI-Manager-Data"),
        ("XDG_DATA_HOME", "UI-Manager-Data"),
        ("HOME", ".local/share/UI-Manager-Data"),
    ] {
        let Some(dir) = env::var_os(key).filter(|s| !s.is_empty()) else {
            continue;
        };
        let path = PathBuf::from(dir).join(name);
        if !path.is_absolute() {
            return Err(invalid("Data home must be absolute"));
        }
        return Ok(path);
    }
    Err(invalid("Set UI_MANAGER_HOME to an absolute local path"))
}

impl Store {
    pub fn open(root: &Path) -> io::Result<Self> {
        Self::at(root, &home()?)
    }

    pub fn at(root: &Path, home: &Path) -> io::Result<Self> {
        let store = Self::acquire(root, home)?;
        store.recover()?;
        store.track_inputs()?;
        store.maintain()?;
        Ok(store)
    }

    /// A desktop read may register state, but never recover a previous write
    /// into a user project or collect unrelated installations. Check the
    /// journal under the project lock, before opening the input pair.
    pub fn for_desktop(root: &Path, home: &Path) -> io::Result<Option<Self>> {
        let store = Self::acquire(root, home)?;
        let journal = store.state.join("pending.json");
        check_path(&journal)?;
        if journal.try_exists()? {
            return Ok(None);
        }
        store.track_inputs()?;
        Ok(Some(store))
    }

    fn acquire(root: &Path, home: &Path) -> io::Result<Self> {
        let root = projects::canonical(root)?;
        fs::create_dir_all(home)?;
        let home = projects::canonical(home)?;
        if root == home {
            return Err(invalid("Project and data home must be separate"));
        }
        for sub in [
            "projects",
            "releases",
            "cache",
            "user-registry",
            "backups",
            "logs",
            "staging",
        ] {
            directory(&home.join(sub))?;
        }
        let id = projects::identity(&root)?;
        let state = home.join("projects").join(&id);
        directory(&state)?;
        let lock = exclusive(&state.join("project.lock"))?;
        projects::register(&home, &state, &root, &id)?;
        let store = Self {
            root,
            home,
            state,
            id,
            _lock: lock,
            expected: Default::default(),
        };
        check_path(&store.root.join(".ui-manager"))?;
        Ok(store)
    }
}

pub fn wal(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_millis(3000))?;
    let mode: String = conn.query_row("PRAGMA journal_mode=WAL", [], |r| r.get(0))?;
    if !mode.eq_ignore_ascii_case("wal") {
        return Err(rusqlite::Error::InvalidQuery);
    }
    conn.pragma_update(None, "synchronous", "FULL")?;
    Ok(conn)
}

pub fn hash(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}
pub(crate) fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(out, "{byte:02x}").unwrap();
    }
    out
}
pub(crate) fn invalid(msg: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, msg.into())
}

pub(crate) fn linked(meta: &fs::Metadata) -> bool {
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

pub(crate) fn check_path(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(m) if linked(&m) => Err(invalid("Linked paths are not allowed in managed data")),
        Ok(_) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

pub(crate) fn directory(path: &Path) -> io::Result<()> {
    check_path(path)?;
    match fs::create_dir(path) {
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists && path.is_dir() => Ok(()),
        result => result,
    }
}

pub(crate) fn optional(path: &Path) -> io::Result<Option<Vec<u8>>> {
    check_path(path)?;
    match fs::read(path) {
        Ok(data) => Ok(Some(data)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

pub(crate) fn exclusive(path: &Path) -> io::Result<File> {
    check_path(path)?;
    let f = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)?;
    let start = Instant::now();
    loop {
        match f.try_lock() {
            Ok(()) => return Ok(f),
            Err(fs::TryLockError::WouldBlock) if start.elapsed() < Duration::from_secs(3) => {
                std::thread::sleep(Duration::from_millis(15))
            }
            Err(e) => return Err(io::Error::from(e)),
        }
    }
}

pub(crate) fn stage(path: &Path, bytes: &[u8]) -> io::Result<NamedTempFile> {
    check_path(path)?;
    let dir = path.parent().ok_or_else(|| invalid("Missing parent"))?;
    check_path(dir)?;
    let mut file = tempfile::Builder::new()
        .prefix(".uim-")
        .suffix(".tmp")
        .tempfile_in(dir)?;
    #[cfg(test)]
    FAIL_STAGE.with(|fault| {
        let left = fault.get();
        fault.set(left.saturating_sub(1));
        if left == 1 {
            Err(io::Error::from(io::ErrorKind::StorageFull))
        } else {
            Ok(())
        }
    })?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    Ok(file)
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    stage(path, bytes)?.persist(path).map_err(|e| e.error)?;
    #[cfg(unix)]
    File::open(path.parent().unwrap())?.sync_all()?;
    Ok(())
}

#[cfg(test)]
thread_local! {
    static FAIL_STAGE:std::cell::Cell<usize>=const {std::cell::Cell::new(0)};
}

#[cfg(test)]
#[path = "storage_tests.rs"]
mod tests;

#[test]
fn sha256_known_vectors_and_receipt_prefix() {
    assert_eq!(
        hash(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        hash(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(hex(&[0xab, 0x01, 0xff]), "ab01ff");
    let prefix = hex(&Sha256::digest(b"abc")[..6]).to_ascii_uppercase();
    assert_eq!(format!("UIM-PASS-{prefix}"), "UIM-PASS-BA7816BF8F01");
}
