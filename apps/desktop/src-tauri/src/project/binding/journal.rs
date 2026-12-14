//! Each target remains the same file. Pin its directory chain, reject hard
//! links, and deny concurrent writers and renames on Windows. A private
//! write-ahead record allows explicit recovery; no automatic source recovery.
//! This is guarded rollback, not atomic visibility to external readers.
use super::super::skill::pin;
use super::*;
use std::fs::File;
use std::io::{Read, Seek, Write};

const STATE: &str = "binding-last.json";
const MAX_RECORD: usize = 8 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Record {
    schema: u8,
    root: [u32; 3],
    pub(super) patches: Vec<Patch>,
    // Present only during publication or when explicit recovery is required.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) originals: Option<Vec<String>>,
}

fn state_path(project: &Project) -> Result<PathBuf> {
    let key = ui_manager_core::projects::identity(&project.root).map_err(|_| STALE)?;
    let dir = project.home.join("projects").join(key);
    no_links(&dir).map_err(|_| CONFLICT)?;
    Ok(dir.join(STATE))
}

#[cfg(windows)]
fn identity(handle: &File) -> Result<[u32; 3]> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
            GetFileInformationByHandle,
        },
    };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: handle remains alive and info is an initialized output buffer.
    unsafe { GetFileInformationByHandle(HANDLE(handle.as_raw_handle()), &mut info) }
        .map_err(|_| CONFLICT)?;
    if info.nNumberOfLinks != 1
        || info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT.0 | FILE_ATTRIBUTE_DIRECTORY.0)
            != 0
    {
        return Err(CONFLICT);
    }
    Ok([
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    ])
}

#[cfg(not(windows))]
fn identity(_: &File) -> Result<[u32; 3]> {
    Err(CONFLICT)
}

fn open(path: &Path, writing: bool, protect: bool) -> Result<File> {
    no_links(path).map_err(|_| CONFLICT)?;
    let mut opts = File::options();
    opts.read(true).write(writing);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::{FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ};
        opts.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0);
        if protect {
            opts.share_mode(FILE_SHARE_READ.0);
        }
    }
    #[cfg(not(windows))]
    let _ = protect;
    let handle = opts.open(path).map_err(|_| CONFLICT)?;
    if !handle.metadata().map_err(|_| CONFLICT)?.is_file()
        || identity(&handle)? != directory_key(path)?
    {
        return Err(CONFLICT);
    }
    Ok(handle)
}

fn bytes(file: &mut File, limit: usize) -> Result<Vec<u8>> {
    file.rewind().map_err(|_| CONFLICT)?;
    let mut data = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut data)
        .map_err(|_| CONFLICT)?;
    if data.len() > limit {
        return Err(CONFLICT);
    }
    Ok(data)
}

pub(super) fn read_page(root: &Path, view: &str) -> Result<String> {
    if !commands::is_binding_view(view) {
        return Err(CONFLICT);
    }
    let mut file = open(&root.join(view), false, false)?;
    String::from_utf8(bytes(&mut file, MAX)?).map_err(|_| CONFLICT)
}

pub(super) fn inspect(root: &Path, view: &str, text: &str) -> Result<[u32; 3]> {
    if !commands::is_binding_view(view) {
        return Err(CONFLICT);
    }
    let mut file = open(&root.join(view), false, false)?;
    if file
        .metadata()
        .map_err(|_| CONFLICT)?
        .permissions()
        .readonly()
        || bytes(&mut file, MAX)? != text.as_bytes()
    {
        return Err(CONFLICT);
    }
    identity(&file)
}

pub(super) fn read(project: &Project) -> Result<Option<Record>> {
    let path = state_path(project)?;
    no_links(&path).map_err(|_| CONFLICT)?;
    if !path.try_exists().map_err(|_| CONFLICT)? {
        return Ok(None);
    }
    let raw = bytes(&mut open(&path, false, false)?, MAX_RECORD)?;
    let record: Record = serde_json::from_slice(&raw).map_err(|_| CONFLICT)?;
    if record.schema != 1
        || record.root != project.key
        || !(1..=5).contains(&record.patches.len())
        || record
            .originals
            .as_ref()
            .is_some_and(|v| v.len() != record.patches.len())
        || record.patches.iter().any(|p| {
            p.inserts.len() != 3
                || p.inserts.iter().any(|e| e.text.len() > 512)
                || !commands::is_binding_view(&p.view)
        })
    {
        return Err(CONFLICT);
    }
    Ok(Some(record))
}

pub(super) fn digest(value: Option<&Record>) -> Result<String> {
    Ok(hash(&serde_json::to_vec(&value).map_err(|_| FAILED)?))
}

fn persist(path: &Path, record: Option<&Record>) -> Result<()> {
    no_links(path).map_err(|_| CONFLICT)?;
    if let Some(value) = record {
        let raw = serde_json::to_vec(value).map_err(|_| FAILED)?;
        if raw.len() > MAX_RECORD {
            return Err(CONFLICT);
        }
        storage::atomic_write(path, &raw).map_err(|_| FAILED)?;
    } else if path.try_exists().map_err(|_| CONFLICT)? {
        fs::remove_file(path).map_err(|_| FAILED)?;
    }
    Ok(())
}

pub(super) struct Guard {
    _pins: Vec<File>,
    pages: Vec<File>,
    state: PathBuf,
}

// Pin all parent directories in a relative path before opening the file.
// Preserve each pin through post-write verification and error rollback.
fn seal(pins: &mut Vec<File>, root: &Path, relative: &Path) -> Result<()> {
    let mut dir = root.to_owned();
    if let Some(parent) = relative.parent() {
        for part in parent.components() {
            let std::path::Component::Normal(name) = part else {
                return Err(CONFLICT);
            };
            dir.push(name);
            pins.push(pin(&dir)?);
        }
    }
    Ok(())
}

fn put(file: &mut File, text: &str) -> Result<()> {
    file.rewind().map_err(|_| FAILED)?;
    file.write_all(text.as_bytes()).map_err(|_| FAILED)?;
    file.set_len(text.len() as u64).map_err(|_| FAILED)?;
    file.sync_all().map_err(|_| FAILED)?;
    if bytes(file, MAX)? != text.as_bytes() {
        return Err(FAILED);
    }
    Ok(())
}

impl Guard {
    pub(super) fn acquire(project: &Project, store: &storage::Store, plan: &Plan) -> Result<Self> {
        let root = &project.root;
        let state = state_path(project)?;
        if store.root != *root
            || store.state.join(STATE) != state
            || !state.starts_with(&project.home)
        {
            return Err(CONFLICT);
        }
        let mut pins = vec![pin(root)?, pin(&store.home)?];
        seal(
            &mut pins,
            &store.home,
            state.strip_prefix(&store.home).map_err(|_| CONFLICT)?,
        )?;
        for name in [
            ".ui-manager.json",
            ".ui-manager/lock.json",
            ".ui-manager/generated.json",
            "package.json",
        ] {
            seal(&mut pins, root, Path::new(name))?;
            pins.push(open(&root.join(name), false, true)?);
        }
        let mut pages = Vec::new();
        for change in &plan.changes {
            let layout = format!("src/ui-gen/{}.layout.vue", change.patch.id);
            seal(&mut pins, root, Path::new(&layout))?;
            pins.push(open(&root.join(layout), false, true)?);
            let view = Path::new(&change.patch.view);
            seal(&mut pins, root, view)?;
            let mut file = open(&root.join(view), true, true)?;
            if identity(&file)? != change.patch.file
                || bytes(&mut file, MAX)? != change.pair(plan.inverse).0.as_bytes()
            {
                return Err(CHANGED);
            }
            pages.push(file);
        }
        Ok(Self {
            _pins: pins,
            pages,
            state,
        })
    }

    pub(super) fn commit(&mut self, project: &Project, plan: &Plan) -> Result<()> {
        if self.pages.len() != plan.changes.len() || !(1..=5).contains(&self.pages.len()) {
            return Err(CHANGED);
        }
        let mut pending = Record {
            schema: 1,
            root: project.key,
            patches: plan.changes.iter().map(|c| c.patch.clone()).collect(),
            originals: Some(plan.changes.iter().map(|c| c.original.clone()).collect()),
        };
        if digest(read(project)?.as_ref())? != digest(plan.previous.as_ref())? {
            return Err(CHANGED);
        }
        // Deny other handle reads while the bytes of a single file are
        // being replaced. All target handles stay open until commit/rollback.
        for (file, change) in self.pages.iter_mut().zip(&plan.changes) {
            file.try_lock().map_err(|_| CONFLICT)?;
            if identity(file)? != change.patch.file
                || bytes(file, MAX)? != change.pair(plan.inverse).0.as_bytes()
            {
                return Err(CHANGED);
            }
        }
        persist(&self.state, Some(&pending))?;
        let mut attempted = 0;
        let result = (|| {
            for (i, (file, change)) in self.pages.iter_mut().zip(&plan.changes).enumerate() {
                let (old, new) = change.pair(plan.inverse);
                if old != new {
                    attempted = i + 1;
                    put(file, new)?;
                    #[cfg(test)]
                    TEST_FAULT.with(|f| {
                        if f.get() == attempted {
                            Err(FAILED)
                        } else {
                            Ok(())
                        }
                    })?;
                }
            }
            for (file, change) in self.pages.iter_mut().zip(&plan.changes) {
                if identity(file)? != change.patch.file
                    || bytes(file, MAX)? != change.pair(plan.inverse).1.as_bytes()
                {
                    return Err(CONFLICT);
                }
            }
            if digest(read(project)?.as_ref())? != digest(Some(&pending))? {
                return Err(INTERRUPTED);
            }
            pending.originals = None;
            persist(
                &self.state,
                if plan.inverse { None } else { Some(&pending) },
            )
        })();
        if let Err(error) = result {
            let mut reverted = true;
            for i in (0..attempted).rev() {
                let (old, new) = plan.changes[i].pair(plan.inverse);
                if old != new {
                    reverted &= put(&mut self.pages[i], old).is_ok();
                }
            }
            if !reverted
                || error == INTERRUPTED
                || persist(&self.state, plan.previous.as_ref()).is_err()
            {
                return Err(INTERRUPTED);
            }
            return Err(error);
        }
        Ok(())
    }
}

#[cfg(test)]
thread_local! {
    pub(super) static TEST_FAULT:std::cell::Cell<usize>=const{std::cell::Cell::new(0)};
}

#[cfg(test)]
pub(super) fn simulate_interruption(project: &Project, plan: &Plan) {
    let record = Record {
        schema: 1,
        root: project.key,
        patches: plan.changes.iter().map(|c| c.patch.clone()).collect(),
        originals: Some(plan.changes.iter().map(|c| c.original.clone()).collect()),
    };
    persist(&state_path(project).unwrap(), Some(&record)).unwrap();
    let first = &plan.changes[0];
    fs::write(project.root.join(&first.patch.view), &first.bound).unwrap();
}
