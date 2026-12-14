//! A small reverse delta stream tracks exact input bytes, including key order and
//! formatting. Rollback markers carry no arbitrary destination paths. Legacy
//! saves cover the input pair and history. Scoped saves use a separate four-file
//! transaction. Removing the durable marker is the commit point.
mod page;
use crate::storage::{Store, atomic_write, check_path, directory, hash, invalid, optional, stage};
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

#[derive(Serialize, Deserialize)]
struct Delta {
    after: Option<String>,
    before: Option<String>,
    prefix: usize,
    suffix: usize,
    old: String,
}

fn digest(bytes: &Option<Vec<u8>>) -> Option<String> {
    bytes.as_deref().map(hash)
}
impl Delta {
    fn new(old: &Option<Vec<u8>>, new: &Option<Vec<u8>>) -> io::Result<Self> {
        let decode = |v: &Option<Vec<u8>>| {
            String::from_utf8(v.clone().unwrap_or_default())
                .map_err(|_| invalid("Non-UTF8 project input"))
        };
        let a = decode(old)?;
        let b = decode(new)?;
        let prefix = a
            .chars()
            .zip(b.chars())
            .take_while(|(a, b)| a == b)
            .map(|(c, _)| c.len_utf8())
            .sum::<usize>();
        let suffix = a[prefix..]
            .chars()
            .rev()
            .zip(b[prefix..].chars().rev())
            .take_while(|(a, b)| a == b)
            .map(|(c, _)| c.len_utf8())
            .sum::<usize>();
        Ok(Self {
            after: digest(new),
            before: digest(old),
            prefix,
            suffix,
            old: a[prefix..a.len() - suffix].to_owned(),
        })
    }
    fn restore(&self, current: &Option<Vec<u8>>) -> io::Result<Option<Vec<u8>>> {
        if self.after != digest(current) {
            return Err(invalid(
                "Inputs changed since save; refusing to overwrite edits",
            ));
        }
        let Some(before) = &self.before else {
            return Ok(None);
        };
        let bytes = current.as_deref().unwrap_or_default();
        if self.prefix.saturating_add(self.suffix) > bytes.len() {
            return Err(invalid("Corrupt history range"));
        }
        let old = [
            &bytes[..self.prefix],
            self.old.as_bytes(),
            &bytes[bytes.len() - self.suffix..],
        ]
        .concat();
        if hash(&old) != *before {
            return Err(invalid("Corrupt history checksum"));
        }
        Ok(Some(old))
    }
}
#[derive(Serialize, Deserialize, Default)]
struct History {
    head: [Option<String>; 2],
    changes: Vec<[Delta; 2]>,
}
impl History {
    fn set_head(&mut self, next: &Files) -> io::Result<()> {
        for (i, slot) in self.head.iter_mut().enumerate() {
            *slot = next[i]
                .clone()
                .map(String::from_utf8)
                .transpose()
                .map_err(|_| invalid("Invalid project encoding"))?;
        }
        Ok(())
    }
    fn append(&mut self, before: &Files, next: &Files) -> io::Result<()> {
        if before[0].is_some() {
            self.changes.push([
                Delta::new(&before[0], &next[0])?,
                Delta::new(&before[1], &next[1])?,
            ]);
            if self.changes.len() > 10 {
                self.changes.remove(0);
            }
        }
        self.set_head(next)
    }
}
type Files = [Option<Vec<u8>>; 3];

fn load(bytes: &Option<Vec<u8>>) -> io::Result<History> {
    match bytes {
        Some(b) => Ok(serde_json::from_reader(
            GzDecoder::new(b.as_slice()).take(64 * 1024 * 1024),
        )?),
        None => Ok(History::default()),
    }
}
fn compress(stack: &History) -> io::Result<Vec<u8>> {
    let mut writer = GzEncoder::new(Vec::new(), Compression::fast());
    serde_json::to_writer(&mut writer, stack)?;
    writer.flush()?;
    writer.finish()
}
fn pretty(v: &Value) -> io::Result<Option<Vec<u8>>> {
    if !v.is_object() {
        return Err(invalid("Brief and lock must be JSON objects"));
    }
    let mut data = serde_json::to_vec_pretty(v)?;
    data.push(b'\n');
    Ok(Some(data))
}

#[derive(Serialize, Deserialize)]
struct Backup {
    name: Option<String>,
    before: Option<String>,
    after: Option<String>,
}
fn backup_path(path: &Path, b: &Backup) -> io::Result<Option<PathBuf>> {
    let Some(name) = &b.name else { return Ok(None) };
    if !name.starts_with(".uim-")
        || !name.ends_with(".tmp")
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b".-_".contains(&c))
    {
        return Err(invalid("Invalid recovery filename"));
    }
    Ok(Some(path.with_file_name(name)))
}
// Match the Vue writer's create-new PID guard. On Windows the kernel
// releases the file on process death, including abnormal termination.
pub(crate) struct BuildGuard {
    file: fs::File,
    #[cfg(not(windows))]
    path: PathBuf,
}
impl BuildGuard {
    pub(crate) fn acquire(root: &Path) -> io::Result<Self> {
        let dir = root.join(".ui-manager");
        directory(&dir)?;
        let path = dir.join("build.lock");
        let mut options = fs::File::options();
        options.write(true).create_new(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(0x04000000); // FILE_FLAG_DELETE_ON_CLOSE
        }
        let mut guard = Self {
            file: options.open(&path)?,
            #[cfg(not(windows))]
            path,
        };
        write!(guard.file, "{}", std::process::id())?;
        if dir.join("transaction.json").try_exists()? {
            return Err(invalid(
                "Complete pending Vue build recovery before editing inputs",
            ));
        }
        Ok(guard)
    }
}
#[cfg(not(windows))]
impl Drop for BuildGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}
impl Store {
    /// Coordinate a confirmed desktop source edit with the standalone Vue
    /// generator as well as the Store's private per-project writer lock.
    /// Never take this create-new guard for an inventory or preview.
    pub fn with_binding_guard<T>(&self, publish: impl FnOnce() -> T) -> io::Result<T> {
        let _guard = BuildGuard::acquire(&self.root)?;
        Ok(publish())
    }

    pub(crate) fn track_inputs(&self) -> io::Result<()> {
        let [brief, lock, _] = self.paths();
        *self.expected.borrow_mut() = [digest(&optional(&brief)?), digest(&optional(&lock)?)];
        Ok(())
    }
    fn ensure_fresh(&self, old: &Files) -> io::Result<()> {
        if *self.expected.borrow() != [digest(&old[0]), digest(&old[1])] {
            return Err(invalid(
                "Project inputs changed; reopen the project before saving",
            ));
        }
        Ok(())
    }

    fn paths(&self) -> [PathBuf; 3] {
        [
            self.root.join(".ui-manager.json"),
            self.root.join(".ui-manager/lock.json"),
            self.state.join("history/changes.json.gz"),
        ]
    }
    fn inputs(&self) -> io::Result<Files> {
        check_path(&self.root.join(".ui-manager"))?;
        check_path(&self.state.join("history"))?;
        let [a, b, c] = self.paths();
        Ok([optional(&a)?, optional(&b)?, optional(&c)?])
    }

    pub fn save(&self, brief: &Value, lock: &Value) -> io::Result<()> {
        self.recover()?;
        let old = self.inputs()?;
        self.ensure_fresh(&old)?;
        let mut next = [pretty(brief)?, pretty(lock)?, None];
        if old[..2] == next[..2] {
            return Ok(());
        }
        let mut stack = load(&old[2])?;
        if stack.changes.last().is_some_and(|change| {
            change[0].after != digest(&old[0]) || change[1].after != digest(&old[1])
        }) {
            stack.changes.clear();
        }
        stack.append(&old, &next)?;
        next[2] = Some(compress(&stack)?);
        self.replace(old, next)
    }

    /// Record a verified pair after a successful compiler run, including edits
    /// made outside this application. A lock refresh for the same brief finishes
    /// the previous save; it must not take up a separate undo step.
    pub fn checkpoint(&self) -> io::Result<()> {
        self.recover()?;
        let _guard = BuildGuard::acquire(&self.root)?;
        let current = self.inputs()?;
        for part in &current[..2] {
            let bytes = part
                .as_deref()
                .ok_or_else(|| invalid("Missing compiled project input"))?;
            if !serde_json::from_slice::<Value>(bytes)?.is_object() {
                return Err(invalid("Invalid compiled project input"));
            }
        }
        let mut stack = load(&current[2])?;
        let [brief, lock] = stack.head.clone().map(|s| s.map(String::into_bytes));
        let previous = [brief, lock, None];
        if previous[..2] != current[..2] {
            if previous[0] == current[0] {
                if let Some(pair) = stack.changes.last_mut() {
                    let before = pair[1].restore(&previous[1])?;
                    pair[1] = Delta::new(&before, &current[1])?;
                }
                stack.set_head(&current)?;
            } else {
                stack.append(&previous, &current)?;
            }
            if self.inputs()? != current {
                return Err(invalid("Concurrent edit after compilation"));
            }
            atomic_write(&self.paths()[2], &compress(&stack)?)?;
            let _ = self.trim_baselines();
        }
        *self.expected.borrow_mut() = [digest(&current[0]), digest(&current[1])];
        Ok(())
    }

    /// Read the exact preceding pair without creating files, moving the
    /// history cursor, or trying to recover an incomplete write.
    pub fn preview_undo(&self) -> io::Result<Option<(Value, Value, usize)>> {
        if self.journal().try_exists()? {
            return Err(invalid("Finish pending recovery before previewing undo"));
        }
        let current = self.inputs()?;
        self.ensure_fresh(&current)?;
        let stack = load(&current[2])?;
        let Some(change) = stack.changes.last() else {
            return Ok(None);
        };
        let decode = |delta: &Delta, bytes: &Option<Vec<u8>>| -> io::Result<Value> {
            let restored = delta
                .restore(bytes)?
                .ok_or_else(|| invalid("No matching input in this revision"))?;
            let value: Value = serde_json::from_slice(&restored)?;
            if !value.is_object() {
                return Err(invalid("Invalid historical input"));
            }
            Ok(value)
        };
        let pair = (
            decode(&change[0], &current[0])?,
            decode(&change[1], &current[1])?,
            stack.changes.len(),
        );
        if self.inputs()? != current {
            return Err(invalid("Project changed during undo preview"));
        }
        Ok(Some(pair))
    }

    /// Keep the whole input pair and the compressed cursor as a single
    /// savepoint. Reversing a failed save with undo() alone loses the oldest
    /// revision when history was full. Generated output has its own transaction.
    pub fn with_input_rollback<T, E: From<io::Error>>(
        &self,
        apply: impl FnOnce() -> Result<T, E>,
    ) -> Result<T, E> {
        self.recover()?;
        let before = self.inputs()?;
        self.ensure_fresh(&before)?;
        match apply() {
            Ok(value) => Ok(value),
            Err(error) => {
                self.recover()?;
                let after = self.inputs()?;
                if after != before {
                    // Never replace an unrelated edit made during compilation.
                    self.ensure_fresh(&after)?;
                    let history = load(&after[2])?;
                    for (item, head) in after.iter().zip(&history.head) {
                        if item.as_deref() != head.as_deref().map(str::as_bytes) {
                            return Err(invalid(
                                "History changed during compilation; cannot restore inputs",
                            )
                            .into());
                        }
                    }
                    self.replace(after, before)?;
                }
                Err(error)
            }
        }
    }

    pub fn undo(&self) -> io::Result<bool> {
        self.recover()?;
        let old = self.inputs()?;
        self.ensure_fresh(&old)?;
        let mut stack = load(&old[2])?;
        let Some(change) = stack.changes.pop() else {
            return Ok(false);
        };
        let mut next = [
            change[0].restore(&old[0])?,
            change[1].restore(&old[1])?,
            None,
        ];
        stack.set_head(&next)?;
        next[2] = Some(compress(&stack)?);
        self.replace(old, next)?;
        Ok(true)
    }

    fn journal(&self) -> PathBuf {
        self.state.join("pending.json")
    }

    fn replace(&self, old: Files, new: Files) -> io::Result<()> {
        let _guard = BuildGuard::acquire(&self.root)?;
        let paths = self.paths();
        // Allocate and fsync every replacement and recovery copy before touching
        // a destination. Recovery itself only needs rename/unlink, not free space.
        let mut backups = vec![];
        let mut copies = vec![];
        let mut staged = vec![];
        for (i, path) in paths.iter().enumerate() {
            let copy = old[i].as_ref().map(|v| stage(path, v)).transpose()?;
            let name = copy
                .as_ref()
                .map(|f| f.path().file_name().unwrap().to_string_lossy().into_owned());
            backups.push(Backup {
                name,
                before: digest(&old[i]),
                after: digest(&new[i]),
            });
            copies.push(copy);
            staged.push(new[i].as_ref().map(|v| stage(path, v)).transpose()?);
        }
        if self.inputs()? != old {
            return Err(invalid("Concurrent edit; retry"));
        }
        for copy in copies.into_iter().flatten() {
            copy.keep().map_err(|e| e.error)?;
        }
        let cleanup = || {
            for (p, b) in paths.iter().zip(&backups) {
                if let Ok(Some(tmp)) = backup_path(p, b) {
                    let _ = fs::remove_file(tmp);
                }
            }
        };
        if let Err(e) = atomic_write(&self.journal(), &serde_json::to_vec(&backups)?) {
            cleanup();
            return Err(e);
        }
        let commit = || -> io::Result<()> {
            for (i, item) in staged.into_iter().enumerate() {
                if old[i] == new[i] {
                    continue;
                }
                if optional(&paths[i])? != old[i] {
                    return Err(invalid("Concurrent edit during save"));
                }
                if let Some(file) = item {
                    file.persist(&paths[i]).map_err(|e| e.error)?;
                } else {
                    fs::remove_file(&paths[i])?
                }
            }
            fs::remove_file(self.journal())
        };
        if let Err(e) = commit() {
            self.recover_locked()?;
            return Err(e);
        }
        cleanup();
        *self.expected.borrow_mut() = [digest(&new[0]), digest(&new[1])];
        // A failed cache eviction must not report a committed save as failed.
        let _ = self.trim_baselines();
        Ok(())
    }

    pub(crate) fn recover(&self) -> io::Result<()> {
        if !self.journal().try_exists()? {
            return Ok(());
        }
        let _guard = BuildGuard::acquire(&self.root)?;
        self.recover_locked()
    }
    fn recover_locked(&self) -> io::Result<()> {
        let Some(bytes) = optional(&self.journal())? else {
            return Ok(());
        };
        if bytes.first() == Some(&b'{') {
            return page::recover_page(self, &bytes);
        }
        let backups: [Backup; 3] = serde_json::from_slice(&bytes)?;
        let paths = self.paths();
        let current = self.inputs()?;
        for (i, b) in backups.iter().enumerate().rev() {
            if digest(&current[i]) == b.before {
                continue;
            }
            if digest(&current[i]) != b.after {
                return Err(invalid("Concurrent edit; manual recovery required"));
            }
            match backup_path(&paths[i], b)? {
                Some(tmp) if b.before.is_some() && digest(&optional(&tmp)?) == b.before => {
                    fs::rename(tmp, &paths[i])?
                }
                None if b.before.is_none() => fs::remove_file(&paths[i])?,
                _ => return Err(invalid("Recovery copy missing or corrupt")),
            }
        }
        fs::remove_file(self.journal())?;
        for (p, b) in paths.iter().zip(&backups) {
            if let Some(tmp) = backup_path(p, b)? {
                let _ = fs::remove_file(tmp);
            }
        }
        Ok(())
    }
}
