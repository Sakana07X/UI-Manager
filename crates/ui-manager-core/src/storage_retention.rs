//! Budget enforcement only removes disposable, identifiable data. Never discard notes
//! or drafts to reach a target. Missing lock information blocks release collection.
use crate::storage::{
    self, HOME_LIMIT, STATE_LIMIT, Store, atomic_write, check_path, exclusive, hash, invalid,
    linked, optional,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

const LOG_SIZE: u64 = 5 * 1024 * 1024;
const DAY: Duration = Duration::from_secs(86400);
const BASELINES: usize = 20;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub home_bytes: u64,
    pub state_bytes: u64,
    pub brief_bytes: u64,
    pub large_brief: bool,
    pub optional_downloads_paused: bool,
}
impl Usage {
    pub fn allows_update(&self, download: u64, expanded: u64, wal_growth: u64) -> bool {
        !self.optional_downloads_paused
            && self
                .home_bytes
                .saturating_add(download)
                .saturating_add(expanded)
                .saturating_add(wal_growth)
                <= HOME_LIMIT
    }
}

fn files(dir: &Path) -> io::Result<Vec<PathBuf>> {
    check_path(dir)?;
    let mut rows = vec![];
    for item in fs::read_dir(dir)? {
        let p = item?.path();
        match fs::symlink_metadata(&p) {
            Ok(m) if !linked(&m) => rows.push(p),
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
    }
    rows.sort();
    Ok(rows)
}
fn size(path: &Path) -> io::Result<u64> {
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(e),
    };
    if linked(&meta) {
        return Ok(0);
    }
    if !meta.is_dir() {
        return Ok(meta.len());
    }
    let mut total = 0;
    for child in files(path)? {
        total += size(&child)?;
    }
    Ok(total)
}
// Only reclaim a complete, unmodified installation. Unknown files (including
// links, local additions and incomplete unpacking) make this version ineligible.
fn installed_bytes(dir: &Path, stamp: &Path, hashes: &mut Vec<String>) -> io::Result<bool> {
    for entry in fs::read_dir(dir)? {
        let p = entry?.path();
        let meta = fs::symlink_metadata(&p)?;
        if linked(&meta) {
            return Ok(false);
        }
        if meta.is_dir() {
            if !installed_bytes(&p, stamp, hashes)? {
                return Ok(false);
            }
        } else if !meta.is_file() {
            return Ok(false);
        } else if p != stamp {
            hashes.push(hash(&fs::read(&p)?));
        }
    }
    Ok(true)
}
fn remove(p: &Path) -> io::Result<()> {
    match fs::remove_file(p) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}
fn old(path: &Path, age: Duration) -> bool {
    path.metadata()
        .and_then(|m| m.modified())
        .is_ok_and(|t| t.elapsed().is_ok_and(|d| d > age))
}

// Windows can reject an atomic replacement while another reader briefly
// holds the old log without FILE_SHARE_DELETE. Retry only this disposable
// activity log, never a project save or a failed write/flush. Each attempt
// uses the same staged file and preserves the old destination on failure.
#[cfg(windows)]
pub(crate) fn publish_activity(
    path: &Path,
    previous: Option<&[u8]>,
    rows: &[u8],
    mut pause: impl FnMut(Duration),
) -> io::Result<()> {
    let mut file = storage::stage(path, rows)?;
    let mut backoff = [5, 10, 20, 40, 80].into_iter();
    loop {
        match file.persist(path) {
            Ok(_) => return Ok(()),
            Err(failure) => {
                if !matches!(failure.error.raw_os_error(), Some(5 | 32 | 33)) {
                    return Err(failure.error);
                }
                let Some(delay) = backoff.next() else {
                    return Err(failure.error);
                };
                pause(Duration::from_millis(delay));
                if optional(path)?.as_deref() != previous {
                    return Err(invalid("Activity log changed during replacement"));
                }
                file = failure.file;
            }
        }
    }
}

impl Store {
    pub fn usage(&self) -> io::Result<Usage> {
        let home_bytes = size(&self.home)?;
        let state_bytes = size(&self.state)?;
        let brief_bytes = size(&self.root.join(".ui-manager.json"))?;
        Ok(Usage {
            home_bytes,
            state_bytes,
            brief_bytes,
            large_brief: brief_bytes >= storage::BRIEF_TARGET,
            optional_downloads_paused: home_bytes > HOME_LIMIT || state_bytes > STATE_LIMIT,
        })
    }
    pub fn activity(&self, event: &Value) -> io::Result<()> {
        let path = self.state.join("activity.jsonl");
        let bytes = optional(&path)?;
        let mut lines = bytes
            .as_deref()
            .unwrap_or_default()
            .split(|c| *c == b'\n')
            .filter(|s| !s.is_empty())
            .rev()
            .take(99)
            .collect::<Vec<_>>();
        lines.reverse();
        let mut rows = Vec::new();
        for line in lines {
            rows.extend_from_slice(line);
            rows.push(b'\n');
        }
        serde_json::to_writer(&mut rows, event)?;
        rows.push(b'\n');
        #[cfg(windows)]
        publish_activity(&path, bytes.as_deref(), &rows, std::thread::sleep)?;
        #[cfg(not(windows))]
        atomic_write(&path, &rows)?;
        self.trim_baselines()?;
        // Whitelist only event kind and duration. Per-project identifiers,
        // file paths, page names and review text never enter shared logs.
        let kind = match event["command"].as_str() {
            Some("build") => Event::Build,
            Some("check") => Event::Check,
            Some("history undo") => Event::Undo,
            _ => return Ok(()),
        };
        let _ = self.log(kind, event["durationMs"].as_u64().unwrap_or_default());
        Ok(())
    }

    fn baseline_path(&self, key: &str) -> PathBuf {
        self.state
            .join("baselines")
            .join(format!("{}.json", hash(key.as_bytes())))
    }
    pub fn baseline(&self, key: &str) -> io::Result<Option<Value>> {
        check_path(&self.state.join("baselines"))?;
        let p = self.baseline_path(key);
        if old(&p, DAY) {
            return Ok(None);
        }
        Ok(optional(&p)?.and_then(|v| serde_json::from_slice(&v).ok()))
    }
    pub fn put_baseline(&self, key: &str, data: &Value) -> io::Result<()> {
        if key.is_empty() {
            return Err(invalid("Empty context key"));
        }
        let bytes = serde_json::to_vec(data)?;
        if bytes.len() as u64 <= STATE_LIMIT {
            atomic_write(&self.baseline_path(key), &bytes)?;
        }
        self.trim_baselines()
    }
    pub(crate) fn trim_baselines(&self) -> io::Result<()> {
        let mut entries = files(&self.state.join("baselines"))?;
        entries.retain(|p| {
            p.extension().is_some_and(|x| x == "json")
                && p.file_stem()
                    .and_then(|s| s.to_str())
                    .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        });
        if entries.is_empty() {
            return Ok(());
        }
        entries.sort_by_cached_key(|p| p.metadata().and_then(|m| m.modified()).ok());
        let mut state = size(&self.state)?;
        let mut home = size(&self.home)?;
        let count = entries.len();
        for (i, path) in entries.iter().enumerate() {
            if count - i > BASELINES || state > STATE_LIMIT || home > HOME_LIMIT || old(path, DAY) {
                let n = size(path)?;
                remove(path)?;
                state = state.saturating_sub(n);
                home = home.saturating_sub(n);
            }
        }
        Ok(())
    }
    /// Only predefined diagnostic events and numeric counts enter shared logs.
    pub fn log(&self, event: Event, count: u64) -> io::Result<()> {
        let _guard = exclusive(&self.home.join("maintenance.lock"))?;
        let line = format!(
            "{}\n",
            json!({"event":event,"count":count,"time":SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_secs()})
        );
        let dir = self.home.join("logs");
        check_path(&dir)?;
        let path = dir.join("runtime.jsonl");
        let mut bytes = optional(&path)?.unwrap_or_default();
        if bytes.len() as u64 + line.len() as u64 > LOG_SIZE {
            let previous = dir.join("runtime.1.jsonl");
            let oldest = dir.join("runtime.2.jsonl");
            check_path(&previous)?;
            check_path(&oldest)?;
            if previous.exists() {
                fs::rename(&previous, &oldest)?
            }
            fs::rename(&path, &previous)?;
            bytes.clear();
        }
        if size(&self.home)?.saturating_add(line.len() as u64) <= HOME_LIMIT {
            bytes.extend_from_slice(line.as_bytes());
            atomic_write(&path, &bytes)?;
        }
        Ok(())
    }
    pub fn maintain(&self) -> io::Result<Usage> {
        let _guard = exclusive(&self.home.join("maintenance.lock"))?;
        self.trim_baselines()?;
        for p in files(&self.home.join("staging"))? {
            if p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|s| s.starts_with(".uim-") && s.ends_with(".tmp"))
                && old(&p, DAY)
                && p.is_file()
            {
                remove(&p)?;
            }
        }
        self.collect_releases()?;
        let mut over = size(&self.home)?.saturating_sub(HOME_LIMIT);
        if over > 0 {
            let mut candidates = ["runtime.2.jsonl", "runtime.1.jsonl", "runtime.jsonl"]
                .map(|s| self.home.join("logs").join(s))
                .to_vec();
            candidates.extend(
                files(&self.home.join("cache"))?
                    .into_iter()
                    .filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "rebuildable")),
            );
            for path in candidates {
                if over == 0 {
                    break;
                }
                check_path(&path)?;
                let n = size(&path)?;
                remove(&path)?;
                over = over.saturating_sub(n);
            }
        }
        self.usage()
    }

    // Collection is opt-in for installed releases. Never infer disposable status
    // from a directory name; incomplete inventories fail closed.
    fn collect_releases(&self) -> io::Result<()> {
        let releases = files(&self.home.join("releases"))?;
        if releases.is_empty() {
            return Ok(());
        }
        let read = |path: &Path| {
            optional(path)
                .ok()
                .flatten()
                .and_then(|v| serde_json::from_slice::<Value>(&v).ok())
        };
        let Some(active) = read(&self.home.join("current.json")) else {
            return Ok(());
        };
        let (Some(current), Some(previous)) =
            (active["current"].as_str(), active["previous"].as_str())
        else {
            return Ok(());
        };
        let Some(index) = read(&self.home.join("projects.json")) else {
            return Ok(());
        };
        let Some(rows) = index.as_object() else {
            return Ok(());
        };
        let mut locks = vec![];
        for (id, row) in rows {
            let Some(root) = row["root"].as_str() else {
                return Ok(());
            };
            let root = Path::new(root);
            if !root.is_absolute()
                || crate::projects::identity(root).as_ref().ok() != Some(id)
                || check_path(&root.join(".ui-manager")).is_err()
            {
                return Ok(());
            }
            let Some(lock) = read(&root.join(".ui-manager/lock.json")) else {
                return Ok(());
            };
            if !lock["assets"].is_array() {
                return Ok(());
            }
            locks.push(lock);
        }
        for release in releases {
            let Some(name) = release.file_name().and_then(|x| x.to_str()) else {
                continue;
            };
            if name == current || name == previous || !release.is_dir() {
                continue;
            }
            let stamp = release.join(".uim-installed.json");
            if !old(&stamp, DAY * 30) {
                continue;
            }
            let Some(meta) = read(&stamp) else { continue };
            let Some(hashes) = meta["assetHashes"].as_array() else {
                continue;
            };
            if meta["version"] != name
                || hashes.is_empty()
                || locks.iter().any(|lock| {
                    lock["release"] == name
                        || lock["assets"].as_array().unwrap().iter().any(|a| {
                            a["version"] == name
                                || !a["sha256"].is_string()
                                || hashes.contains(&a["sha256"])
                        })
                })
            {
                continue;
            }
            let mut actual = Vec::new();
            if !installed_bytes(&release, &stamp, &mut actual)? {
                continue;
            }
            let mut expected = hashes.iter().filter_map(Value::as_str).collect::<Vec<_>>();
            expected.sort_unstable();
            actual.sort_unstable();
            if expected.len() != hashes.len() || expected != actual {
                continue;
            }
            fs::remove_dir_all(&release)?;
        }
        Ok(())
    }
}

#[derive(Debug, Serialize)]
pub enum Event {
    Build,
    Check,
    Undo,
    StoragePressure,
}
