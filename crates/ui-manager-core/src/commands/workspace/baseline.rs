//! Desktop onboarding never executes a project command. Compile in a private
//! copy, bind its exact outputs to the review, then create (never replace)
//! only the reviewed files under the desktop's selected directory.
use super::*;
use crate::{history::BuildGuard, storage::stage, workspace_checks};

const MANIFEST: &str = ".ui-manager/generated.json";
const OUT: &str = "src/ui-gen";

struct Baseline {
    files: BTreeMap<String, Vec<u8>>,
    pending: Value,
}
impl Baseline {
    fn compile(tmp: &Path, brief: &Value) -> Result<Self> {
        let names = workspace_checks::generated(brief).ok_or_else(conflict)?;
        if names.iter().any(|name| blocked(name)) {
            return Err(conflict());
        }
        let built = bridge::vue(tmp, "build", None)?;
        if !built["pending"].is_array() || !workspace_checks::layouts_healthy(tmp, brief) {
            return Err(conflict());
        }
        let mut files = BTreeMap::new();
        for key in std::iter::once(MANIFEST.to_owned())
            .chain(names.into_iter().map(|name| format!("{OUT}/{name}")))
        {
            let bytes = bounded(tmp, &key, 2_000_000)?;
            files.insert(key, bytes);
        }
        let result = Self {
            files,
            pending: built["pending"].clone(),
        };
        result.verify(tmp)?;
        Ok(result)
    }

    fn paths(&self) -> Vec<&str> {
        self.files.keys().map(String::as_str).collect()
    }
    fn review(&self, inputs: &Value) -> String {
        let hashes: BTreeMap<_, _> = self
            .files
            .iter()
            .map(|(name, bytes)| (name, sha(bytes)))
            .collect();
        sha(json!(["desktop-initial-layout-v1", inputs, hashes, self.pending]).to_string())
    }
    fn verify(&self, root: &Path) -> Result<()> {
        if fs::read_dir(under(root, OUT)?)?.count()
            != self
                .files
                .keys()
                .filter(|k| k.starts_with("src/ui-gen/"))
                .count()
        {
            return Err(conflict());
        }
        for (key, bytes) in &self.files {
            if bounded(root, key, 2_000_000)? != *bytes {
                return Err(conflict());
            }
        }
        Ok(())
    }
}

fn fresh(root: &Path, home: &Path, manual: Option<&str>) -> Result<(Value, Baseline)> {
    let (mut plan, lock, temp) = prepare(root, home, manual)?;
    fs::create_dir(temp.path().join(".ui-manager"))?;
    fs::write(temp.path().join(LOCK), &lock)?;
    let mut generated = Baseline::compile(temp.path(), &plan.brief)?;
    let mut paths = vec![BRIEF, LOCK];
    paths.extend(generated.paths());
    plan.result["setup"]["files"] = json!(paths);
    generated
        .files
        .insert(BRIEF.into(), serde_json::to_vec_pretty(&plan.brief)?);
    generated.files.insert(LOCK.into(), lock);
    plan.result["review"] = generated.review(&plan.result).into();
    Ok((plan.result, generated))
}

pub fn prepare_desktop_entry(workspace: &Path, home: &Path, manual: Option<&str>) -> Result<Value> {
    let root = selected(workspace)?;
    Ok(fresh(&root, home, manual)?.0)
}

fn vacant(root: &Path) -> Result<()> {
    for key in [
        MANIFEST,
        ".ui-manager/transaction.json",
        ".ui-manager/build.lock",
    ] {
        if under(root, key)?.try_exists()? {
            return Err(conflict());
        }
    }
    let out = under(root, OUT)?;
    if out.try_exists()? && (!out.is_dir() || fs::read_dir(out)?.next().is_some()) {
        return Err(conflict());
    }
    Ok(())
}

fn existing(root: &Path, home: &Path) -> Result<(Value, Baseline, String)> {
    vacant(root)?;
    if managed(root)?["readOnly"] == true {
        return Err(removed());
    }
    let source = binding_fingerprint(root)?.0;
    let brief = brief(root)?;
    let mut paths = vec![BRIEF.to_owned(), LOCK.to_owned()];
    if outside_views(root, &brief, &mut paths)? {
        paths.push("package.json".to_owned());
    }
    collect(root, "src", &mut paths)?;
    collect(root, ".ui-manager/overrides", &mut paths)?;
    let temp = scratch(root, home)?;
    let mut remaining = 48 * 1024 * 1024;
    let mut copied = BTreeMap::new();
    for path in paths {
        if path.starts_with("src/") && !path.ends_with(".vue") {
            continue;
        }
        let data = bounded(root, &path, remaining)?;
        remaining -= data.len() as u64;
        let file = under(temp.path(), &path)?;
        fs::create_dir_all(file.parent().unwrap())?;
        fs::write(file, &data)?;
        copied.insert(path, sha(&data));
    }
    let baseline = Baseline::compile(temp.path(), &brief)?;
    let revision = baseline.review(&json!([source, copied]));
    vacant(root)?;
    if binding_fingerprint(root)?.0 != source {
        return Err(stale());
    }
    Ok((
        json!({"revision":revision,"files":baseline.paths()}),
        baseline,
        source,
    ))
}
pub fn preview_initial_layout(workspace: &Path, home: &Path) -> Result<Value> {
    Ok(existing(&selected(workspace)?, home)?.0)
}

fn store(root: &Path, home: &Path) -> Result<Store> {
    Store::for_desktop(root, home)?.ok_or_else(|| {
        CommandError::new(
            "PENDING_RECOVERY",
            "Resolve the interrupted save before creating layouts",
        )
    })
}

pub fn apply_desktop_entry(
    workspace: &Path,
    home: &Path,
    manual: Option<&str>,
    review: &str,
    session: impl Fn() -> bool,
) -> Result<()> {
    let root = selected(workspace)?;
    let (preview, plan) = fresh(&root, home, manual)?;
    if preview["review"] != review || !session() {
        return Err(stale());
    }
    let store = store(&root, home)?;
    if proposal(&root, manual)?.result["revision"] != preview["revision"] || !session() {
        return Err(stale());
    }
    publish(&store, &plan, true, || {
        if !session() || discover_proposal(&root, manual)?.result["revision"] != preview["revision"]
        {
            return Err(stale());
        }
        Ok(())
    })
}

pub fn confirm_initial_layout(
    workspace: &Path,
    home: &Path,
    revision: &str,
    session: impl Fn() -> bool,
) -> Result<()> {
    let root = selected(workspace)?;
    let (preview, plan, source) = existing(&root, home)?;
    if preview["revision"] != revision || !session() {
        return Err(stale());
    }
    let store = store(&root, home)?;
    vacant(&root)?;
    publish(&store, &plan, false, || {
        if !session() || binding_fingerprint(&root)?.0 != source {
            return Err(stale());
        }
        Ok(())
    })
}

// Persist with create-new semantics. Retain the original handles through commit
// so rollback cannot mistake a replacement with the same bytes for our file.
fn same_file(original: &fs::File, path: &Path) -> bool {
    let Ok(current) = fs::File::open(path) else {
        return false;
    };
    #[cfg(windows)]
    fn key(file: &fs::File) -> Option<(u32, u32, u32)> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT, GetFileInformationByHandle,
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: file owns the handle for the duration of this call.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
            || info.nNumberOfLinks != 1
            || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
        {
            return None;
        }
        Some((
            info.dwVolumeSerialNumber,
            info.nFileIndexHigh,
            info.nFileIndexLow,
        ))
    }
    #[cfg(unix)]
    fn key(file: &fs::File) -> Option<(u64, u64)> {
        use std::os::unix::fs::MetadataExt;
        let meta = file.metadata().ok()?;
        (meta.nlink() == 1).then_some((meta.dev(), meta.ino()))
    }
    key(original).is_some_and(|id| key(&current) == Some(id))
}

fn publish(
    store: &Store,
    plan: &Baseline,
    fresh: bool,
    check: impl Fn() -> Result<()>,
) -> Result<()> {
    let root = &store.root;
    check()?;
    let mut dirs = Vec::<&str>::new();
    let mut created = Vec::<(&str, fs::File)>::new();
    let mut guard = None;
    let result = (|| -> Result<()> {
        if fresh {
            fs::create_dir(under(root, ".ui-manager")?).map_err(|_| conflict())?;
            dirs.push(".ui-manager");
        }
        guard = Some(BuildGuard::acquire(root).map_err(|_| conflict())?);
        for name in ["src", OUT] {
            let path = under(root, name)?;
            if !path.try_exists()? {
                fs::create_dir(path)?;
                dirs.push(name);
            } else if !path.is_dir()
                || name == OUT && (fresh || fs::read_dir(path)?.next().is_some())
            {
                return Err(conflict());
            }
        }
        let mut staged = Vec::new();
        // Layouts first, manifest last. The new project is discoverable only
        // once every output and the version lock are in place.
        for key in plan
            .files
            .keys()
            .map(String::as_str)
            .filter(|key| key.starts_with("src/ui-gen/"))
            .chain(
                [MANIFEST, LOCK, BRIEF]
                    .into_iter()
                    .filter(|k| plan.files.contains_key(*k)),
            )
        {
            let path = under(root, key)?;
            if path.try_exists()? {
                return Err(conflict());
            }
            staged.push((key, stage(&path, &plan.files[key])?));
        }
        check()?;
        for (key, temp) in staged {
            let path = under(root, key)?;
            let file = temp.persist_noclobber(path).map_err(|_| conflict())?;
            created.push((key, file));
        }
        check()?;
        plan.verify(root)?;
        for (name, handle) in &created {
            if !same_file(handle, &under(root, name)?) {
                return Err(conflict());
            }
        }
        Ok(())
    })();
    if let Err(err) = result {
        let mut incomplete = false;
        for (name, handle) in created.into_iter().rev() {
            let removed = under(root, name).is_ok_and(|path| {
                same_file(&handle, &path)
                    && bounded(root, name, 2_000_000).is_ok_and(|bytes| bytes == plan.files[name])
                    && fs::remove_file(path).is_ok()
            });
            incomplete |= !removed;
        }
        drop(guard);
        for name in dirs.into_iter().rev() {
            if let Ok(path) = under(root, name) {
                let _ = fs::remove_dir(path);
            }
        }
        return Err(if incomplete { conflict() } else { err });
    }
    // Cache only the compiler evidence for these exact final input/output bytes.
    if let Ok(fingerprint) = binding_fingerprint(root)
        && check().is_ok()
        && plan.verify(root).is_ok()
    {
        let _ = cache_bindings(store, &fingerprint, &plan.pending);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn fixture() -> (tempfile::TempDir, Store, Baseline) {
        let exe = std::env::current_exe().unwrap();
        let temp = tempfile::tempdir_in(exe.parent().unwrap()).unwrap();
        let root = temp.path().join("portal");
        fs::create_dir_all(root.join("app/pages")).unwrap();
        fs::write(root.join("app/pages/index.vue"), "Business page").unwrap();
        let store = store(&root, &temp.path().join("state")).unwrap();
        let plan = Baseline {
            files: [
                (BRIEF, "{}"),
                (LOCK, "{}"),
                (MANIFEST, "{}"),
                ("src/ui-gen/a.layout.vue", "a"),
                ("src/ui-gen/tokens.css", "b"),
            ]
            .into_iter()
            .map(|(key, text)| (key.to_owned(), text.as_bytes().to_owned()))
            .collect(),
            pending: json!([]),
        };
        (temp, store, plan)
    }

    #[test]
    fn fresh_publish_rolls_back_changed_selection_and_retries_cleanly() {
        let (_temp, store, plan) = fixture();
        let root = &store.root;
        let fails = || {
            if root.join(BRIEF).is_file() {
                Err(stale())
            } else {
                Ok(())
            }
        };
        assert_eq!(
            publish(&store, &plan, true, fails).unwrap_err().code,
            "STALE_REVISION"
        );
        assert!(
            !root.join("src").exists()
                && !root.join(".ui-manager").exists()
                && !root.join(BRIEF).exists()
        );
        assert_eq!(fs::read_dir(root).unwrap().count(), 1);
        publish(&store, &plan, true, || Ok(())).unwrap();
        plan.verify(root).unwrap();
        assert!(!root.join(".ui-manager/build.lock").exists());
        assert_eq!(
            fs::read_to_string(root.join("app/pages/index.vue")).unwrap(),
            "Business page"
        );
    }

    #[test]
    fn late_output_conflict_never_replaces_an_existing_file_or_inputs() {
        let (_temp, store, mut plan) = fixture();
        let root = &store.root;
        fs::create_dir(root.join(".ui-manager")).unwrap();
        for key in [BRIEF, LOCK] {
            plan.files.remove(key);
            fs::write(root.join(key), "old").unwrap();
        }
        let checks = Cell::new(0);
        let foreign = root.join("src/ui-gen/tokens.css");
        let outcome = publish(&store, &plan, false, || {
            checks.set(checks.get() + 1);
            if checks.get() == 2 {
                fs::write(&foreign, "concurrent edit")?;
            }
            Ok(())
        });
        assert_eq!(outcome.unwrap_err().code, "CONFLICT");
        for key in [BRIEF, LOCK] {
            assert_eq!(fs::read_to_string(root.join(key)).unwrap(), "old");
        }
        assert_eq!(fs::read_to_string(foreign).unwrap(), "concurrent edit");
        assert_eq!(fs::read_dir(root.join(OUT)).unwrap().count(), 1);
        assert!(!root.join(MANIFEST).exists() && !root.join(".ui-manager/build.lock").exists());
        assert_eq!(vacant(root).unwrap_err().code, "CONFLICT");
    }
}
