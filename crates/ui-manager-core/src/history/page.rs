//! Single-page Studio publish. Only the validated companion's scratch output
//! enters this writer. No user path, registry object or lock is a destination.
use super::*;
use std::collections::BTreeSet;
use tempfile::NamedTempFile;

#[cfg(test)]
#[path = "page_tests.rs"]
mod tests;

type Images = [Option<Vec<u8>>; 4];
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PageJournal {
    version: u8,
    owner: String,
    page: String,
    lock: String,
    entries: [Backup; 4],
    staged: [String; 4],
}

fn ensure(ok: bool) -> io::Result<()> {
    if ok {
        Ok(())
    } else {
        Err(invalid("Page transaction conflict or invalid baseline"))
    }
}

fn safe_id(id: &str) -> io::Result<()> {
    let reserved = matches!(id, "app-shell" | "con" | "nul" | "aux" | "prn")
        || (id.len() == 4
            && (id.starts_with("com") || id.starts_with("lpt"))
            && (b'1'..=b'9').contains(&id.as_bytes()[3]));
    ensure(
        !reserved
            && id.len() <= 120
            && id.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
            && id
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'),
    )
}

fn safe_ancestors(path: &Path) -> io::Result<()> {
    for p in path
        .ancestors()
        .skip(1)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
    {
        let meta = fs::symlink_metadata(p)?;
        ensure(meta.is_dir() && !crate::storage::linked(&meta))?;
    }
    check_path(path)
}

fn image(path: &Path) -> io::Result<Option<Vec<u8>>> {
    safe_ancestors(path)?;
    let mut options = fs::File::options();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = match options.open(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        result => result?,
    };
    let meta = file.metadata()?;
    ensure(meta.is_file() && !crate::storage::linked(&meta))?;
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT, GetFileInformationByHandle,
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: the borrowed file keeps this handle alive. The stack record
        // is writable for the call. Read bytes from that same checked handle.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
            return Err(io::Error::last_os_error());
        }
        ensure(
            info.nNumberOfLinks == 1 && info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0,
        )?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        ensure(meta.nlink() == 1)?;
    }
    let mut bytes = Vec::new();
    const LIMIT: u64 = 64 * 1024 * 1024;
    ensure(meta.len() <= LIMIT)?;
    file.take(LIMIT + 1).read_to_end(&mut bytes)?;
    ensure(bytes.len() as u64 == meta.len())?;
    Ok(Some(bytes))
}

fn required(path: &Path) -> io::Result<Vec<u8>> {
    image(path)?.ok_or_else(|| invalid("Missing page transaction input"))
}

fn destinations(s: &Store, id: &str) -> io::Result<[PathBuf; 4]> {
    safe_id(id)?;
    let [brief, _, history] = s.paths();
    Ok([
        s.root.join("src/ui-gen").join(format!("{id}.layout.vue")),
        s.root.join(".ui-manager/generated.json"),
        history,
        brief,
    ])
}

fn images(paths: &[PathBuf; 4]) -> io::Result<Images> {
    let [a, b, c, d] = paths;
    Ok([image(a)?, image(b)?, image(c)?, image(d)?])
}

fn canonical(value: &Value, basis: &[u8]) -> io::Result<Vec<u8>> {
    let mut out = serde_json::to_vec_pretty(value)?;
    if basis.ends_with(b"\n") {
        out.push(b'\n')
    }
    Ok(out)
}

fn scoped_brief(id: &str, old: &[u8], next: &Value) -> io::Result<Vec<u8>> {
    let mut baseline: Value = serde_json::from_slice(old)?;
    ensure(
        canonical(&baseline, old)? == old
            && baseline["target"] == "vue3"
            && baseline["schemaVersion"] == 1,
    )?;
    let pages = baseline["pages"]
        .as_array_mut()
        .ok_or_else(|| invalid("Missing pages"))?;
    let i = pages
        .iter()
        .position(|p| p["id"] == id)
        .ok_or_else(|| invalid("Not an existing page"))?;
    let after = &next["pages"][i];
    ensure(pages[i]["bindingPending"] == true && after["regions"].is_object())?;
    pages[i]["regions"] = after["regions"].clone();
    let result = canonical(&baseline, old)?;
    ensure(result != old && canonical(next, old)? == result)?;
    Ok(result)
}

// Only a read-only nested preview may observe the writer's reserved staging
// names. Both writer preflights and the commit check require the exact set.
fn inventory(s: &Store, expected: &Value, temporary: Option<&[&str]>) -> io::Result<()> {
    let dir = s.root.join("src/ui-gen");
    safe_ancestors(&dir.join("tokens.css"))?;
    let output = expected
        .as_object()
        .ok_or_else(|| invalid("Missing generated files"))?;
    let mut seen = 0;
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        let file = entry.file_name();
        let name = file
            .to_str()
            .ok_or_else(|| invalid("Invalid output name"))?;
        if !output.contains_key(name) {
            let own = match temporary {
                Some(names) => names.contains(&name),
                None => {
                    sibling(&entry.path(), name).is_ok()
                        && s.root.join(".ui-manager/build.lock").try_exists()?
                }
            };
            ensure(own)?;
            continue;
        }
        let bytes = required(&entry.path())?;
        ensure(!bytes.is_empty() && expected[name] == hash(&bytes))?;
        seen += 1;
    }
    ensure(seen == output.len())
}

fn scoped_manifest(
    s: &Store,
    id: &str,
    brief: &Value,
    layout: &[u8],
    next: &[u8],
    temporary: Option<&[&str]>,
) -> io::Result<Value> {
    let layout_name = format!("{id}.layout.vue");
    let [_, manifest, _, _] = destinations(s, id)?;
    let old = required(&manifest)?;
    let mut expected: Value = serde_json::from_slice(&old)?;
    ensure(canonical(&expected, &old)? == old && old != next && !layout.is_empty())?;
    let mut names = BTreeSet::from(
        [
            "app-shell.layout.vue",
            "layout.css",
            "tokens.css",
            "transitions.css",
            "motion.d.ts",
            "icons.d.ts",
            "icons-sprite.svg",
        ]
        .map(str::to_owned),
    );
    let pages = brief["pages"]
        .as_array()
        .ok_or_else(|| invalid("Missing pages"))?;
    ensure((1..=100).contains(&pages.len()))?;
    for page in pages {
        let slug = page["id"]
            .as_str()
            .ok_or_else(|| invalid("Missing page id"))?;
        safe_id(slug)?;
        ensure(names.insert(format!("{slug}.layout.vue")))?;
    }
    ensure(
        expected.as_object().is_some_and(|m| m.len() == names.len())
            && names.contains(&layout_name),
    )?;
    ensure(names.iter().all(|name| expected[name].is_string()))?;
    inventory(s, &expected, temporary)?;
    let (mark, body) = layout
        .split_at_checked(
            layout
                .iter()
                .position(|&c| c == b'\n')
                .ok_or_else(|| invalid("Unstamped layout"))?
                + 1,
        )
        .ok_or_else(|| invalid("Missing layout"))?;
    ensure(
        !body.is_empty()
            && mark == format!("<!-- ui-manager sha256:{} -->\n", hash(body)).as_bytes(),
    )?;
    expected[&layout_name] = hash(layout).into();
    ensure(canonical(&expected, &old)? == next)?;
    Ok(expected)
}

fn filename(temp: &NamedTempFile) -> io::Result<String> {
    temp.path()
        .file_name()
        .and_then(|s| s.to_str())
        .map(str::to_owned)
        .ok_or_else(|| invalid("Invalid temporary name"))
}

fn sibling(path: &Path, name: &str) -> io::Result<PathBuf> {
    let token = name
        .strip_prefix(".uim-")
        .and_then(|s| s.strip_suffix(".tmp"))
        .ok_or_else(|| invalid("Invalid temporary file"))?;
    ensure(
        (6..=64).contains(&token.len())
            && token
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-'),
    )?;
    Ok(path.with_file_name(name))
}

fn valid_digest(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|c| c.is_ascii_hexdigit())
}

impl PageJournal {
    fn validate(&self, s: &Store, paths: &[PathBuf; 4]) -> io::Result<()> {
        ensure(self.version == 2 && self.owner == s.id && valid_digest(&self.lock))?;
        let mut seen = BTreeSet::new();
        for (i, b) in self.entries.iter().enumerate() {
            ensure(
                (i == 2 || b.before.is_some())
                    && b.before != b.after
                    && b.before.is_some() == b.name.is_some()
                    && b.before.as_deref().is_none_or(valid_digest)
                    && b.after.as_deref().is_some_and(valid_digest),
            )?;
            for name in b.name.iter().chain([&self.staged[i]]) {
                ensure(seen.insert(sibling(&paths[i], name)?))?;
            }
        }
        Ok(())
    }
    fn clean(&self, paths: &[PathBuf; 4]) {
        for (i, b) in self.entries.iter().enumerate() {
            let temp = Some(self.staged[i].clone());
            for (name, expected) in [(&b.name, &b.before), (&temp, &b.after)] {
                if let Some(name) = name
                    && let Ok(p) = sibling(&paths[i], name)
                    && let Ok(Some(bytes)) = image(&p)
                    && Some(hash(&bytes)) == *expected
                {
                    let _ = fs::remove_file(p);
                }
            }
        }
    }
}

// A legacy pending.json is a three-record array; v2 has no caller-supplied
// destination paths. Preflight every recovery copy before restoring anything.
pub(super) fn recover_page(s: &Store, bytes: &[u8]) -> io::Result<()> {
    ensure(required(&s.journal())? == bytes)?;
    let tx: PageJournal = serde_json::from_slice(bytes)?;
    let paths = destinations(s, &tx.page)?;
    tx.validate(s, &paths)?;
    // This lock is evidence, never a rollback target. Refuse even a matching
    // digest on a link; retain the complete journal on mismatch or absence.
    let lock = &s.paths()[1];
    let approved = || ensure(hash(&required(lock)?) == tx.lock && required(&s.journal())? == bytes);
    approved()?;
    let mut restore = Vec::new();
    for (i, path) in paths.iter().enumerate().rev() {
        let entry = &tx.entries[i];
        let current = digest(&image(path)?);
        if current == entry.before {
            continue;
        }
        ensure(current == entry.after)?;
        let backup = entry
            .name
            .as_ref()
            .map(|name| sibling(path, name))
            .transpose()?;
        if let Some(copy) = &backup {
            ensure(digest(&image(copy)?) == entry.before)?;
        }
        restore.push((i, backup));
    }
    for (i, backup) in restore {
        approved()?;
        let path = &paths[i];
        ensure(digest(&image(path)?) == tx.entries[i].after)?;
        if let Some(copy) = backup {
            ensure(digest(&image(&copy)?) == tx.entries[i].before)?;
            fs::rename(copy, path)?;
        } else {
            // History did not exist before this transaction.
            ensure(i == 2)?;
            fs::remove_file(path)?;
        }
    }
    for (p, b) in paths.iter().zip(&tx.entries) {
        ensure(digest(&image(p)?) == b.before)?;
    }
    approved()?;
    fs::remove_file(s.journal())?;
    tx.clean(&paths);
    Ok(())
}

#[cfg(test)]
type FailureHook = fn(usize, &Store);
#[cfg(test)]
thread_local! {
    static FAILURE: std::cell::Cell<Option<FailureHook>>=const {std::cell::Cell::new(None)};
}
#[cfg(test)]
fn fault(step: usize, s: &Store) {
    FAILURE.with(|hook| {
        if let Some(f) = hook.get() {
            f(step, s)
        }
    });
}

impl Store {
    /// A read-only preview cannot authorize writes. Check the same projection
    /// against the current inputs; the writer repeats it under both guards.
    pub(crate) fn accepts_page(
        &self,
        id: &str,
        next: &Value,
        layout: &[u8],
        manifest: &[u8],
    ) -> bool {
        let check = || -> io::Result<()> {
            let paths = destinations(self, id)?;
            let input = required(&paths[3])?;
            let lock = required(&self.paths()[1])?;
            let history = image(&paths[2])?;
            ensure(image(&self.journal())?.is_none())?;
            scoped_brief(id, &input, next)?;
            let inputs = [Some(input), Some(lock), history];
            self.ensure_fresh(&inputs)?;
            if inputs[2].is_some() {
                let stack = load(&inputs[2])?;
                for (current, head) in inputs.iter().zip(&stack.head) {
                    ensure(current.as_deref() == head.as_deref().map(str::as_bytes))?;
                }
            }
            scoped_manifest(self, id, next, layout, manifest, None)?;
            Ok(())
        };
        check().is_ok()
    }
    // Caller recomputes the trusted preview after native confirmation. Its
    // final lock-held callback checks the complete input and output snapshot.
    pub(crate) fn save_page(
        &self,
        id: &str,
        next: &Value,
        layout: &[u8],
        manifest: &[u8],
        undo: bool,
        revalidate: impl FnOnce() -> io::Result<()>,
    ) -> io::Result<Vec<u8>> {
        let paths = destinations(self, id)?;
        let lock_path = self.paths()[1].clone();
        safe_ancestors(&lock_path)?;
        let _guard = BuildGuard::acquire(&self.root)?;
        ensure(image(&self.journal())?.is_none())?;
        let old = images(&paths)?;
        let lock = required(&lock_path)?;
        let inputs = [old[3].clone(), Some(lock.clone()), old[2].clone()];
        self.ensure_fresh(&inputs)?;
        let brief = scoped_brief(
            id,
            old[3].as_deref().ok_or_else(|| invalid("Missing brief"))?,
            next,
        )?;
        scoped_manifest(self, id, next, layout, manifest, Some(&[]))?;
        let mut stack = load(&old[2])?;
        let after = [Some(brief.clone()), inputs[1].clone(), None];
        if old[2].is_some() {
            for (current, head) in inputs.iter().zip(&stack.head) {
                ensure(current.as_deref() == head.as_deref().map(str::as_bytes))?;
            }
        }
        if undo {
            let delta = stack
                .changes
                .pop()
                .ok_or_else(|| invalid("No single-page undo"))?;
            for (i, d) in delta.iter().enumerate() {
                ensure(d.restore(&inputs[i])? == after[i])?;
            }
            stack.set_head(&after)?;
        } else {
            stack.append(&inputs, &after)?;
        }
        let history = compress(&stack)?;
        ensure(history.len() as u64 <= crate::storage::STATE_LIMIT)?;
        let new = [
            Some(layout.to_vec()),
            Some(manifest.to_vec()),
            Some(history),
            Some(brief.clone()),
        ];
        let mut copies = Vec::new();
        let mut changes = Vec::new();
        let mut entries = Vec::new();
        let mut names = Vec::new();
        for (i, path) in paths.iter().enumerate() {
            safe_ancestors(path)?;
            let saved = old[i]
                .as_ref()
                .map(|bytes| stage(path, bytes))
                .transpose()?;
            let changed = stage(
                path,
                new[i]
                    .as_deref()
                    .ok_or_else(|| invalid("Missing page update"))?,
            )?;
            names.push(filename(&changed)?);
            entries.push(Backup {
                name: saved.as_ref().map(filename).transpose()?,
                before: digest(&old[i]),
                after: digest(&new[i]),
            });
            copies.push(saved);
            changes.push(changed);
        }
        let tx = PageJournal {
            version: 2,
            owner: self.id.clone(),
            page: id.into(),
            lock: hash(&lock),
            entries: entries
                .try_into()
                .map_err(|_| invalid("Incomplete page backup"))?,
            staged: names
                .try_into()
                .map_err(|_| invalid("Incomplete page update"))?,
        };
        tx.validate(self, &paths)?;
        let log = serde_json::to_vec(&tx)?;
        revalidate()?;
        ensure(
            images(&paths)? == old
                && required(&lock_path)? == lock
                && image(&self.journal())?.is_none(),
        )?;
        let backup = tx.entries[0]
            .name
            .as_deref()
            .ok_or_else(|| invalid("Missing layout backup"))?;
        let approved = scoped_manifest(
            self,
            id,
            next,
            layout,
            manifest,
            Some(&[backup, &tx.staged[0]]),
        )?;
        for (i, b) in tx.entries.iter().enumerate() {
            if let Some(name) = &b.name {
                ensure(digest(&image(&sibling(&paths[i], name)?)?) == b.before)?;
            }
            ensure(digest(&image(changes[i].path())?) == b.after)?;
        }
        let marker = stage(&self.journal(), &log)?;
        let publish = || -> io::Result<()> {
            for copy in copies.into_iter().flatten() {
                copy.keep().map_err(|e| e.error)?;
            }
            marker
                .persist_noclobber(self.journal())
                .map_err(|e| e.error)?;
            Ok(())
        };
        if let Err(error) = publish() {
            tx.clean(&paths);
            return Err(error);
        }
        let commit = || -> io::Result<()> {
            for (i, temp) in changes.into_iter().enumerate() {
                #[cfg(test)]
                fault(i, self);
                ensure(
                    image(&paths[i])? == old[i]
                        && image(temp.path())? == new[i]
                        && required(&lock_path)? == lock,
                )?;
                if old[i].is_none() {
                    temp.persist_noclobber(&paths[i]).map_err(|e| e.error)?;
                } else {
                    temp.persist(&paths[i]).map_err(|e| e.error)?;
                }
            }
            #[cfg(test)]
            fault(4, self);
            inventory(self, &approved, Some(&[backup]))?;
            ensure(
                images(&paths)? == new
                    && required(&lock_path)? == lock
                    && required(&self.journal())? == log,
            )?;
            fs::remove_file(self.journal())
        };
        if let Err(e) = commit() {
            recover_page(self, &log)?;
            return Err(e);
        }
        tx.clean(&paths);
        *self.expected.borrow_mut() = [digest(&after[0]), digest(&after[1])];
        Ok(brief)
    }
}
