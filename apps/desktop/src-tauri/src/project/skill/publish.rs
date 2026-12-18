use super::*;
use files::{matches_document, reject_shadow};
use std::io::Write;
// Publish the discoverable entry point last. A failed operation removes only
// files we created with matching identity and bytes, then our empty folders.
#[cfg(test)]
pub(crate) fn publish(
    root: &Path,
    client: &str,
    verify: impl Fn() -> Result<()>,
    finish: impl FnOnce() -> Result<Value>,
) -> Result<Value> {
    publish_documents(root, client, &documents(None, client)?, verify, finish)
}

pub(super) fn publish_documents(
    root: &Path,
    client: &str,
    docs: &Documents,
    verify: impl Fn() -> Result<()>,
    finish: impl FnOnce() -> Result<Value>,
) -> Result<Value> {
    let (base, _) = destination(client)?;
    let _root = pin(root)?;
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    let result = (|| {
        verify()?;
        let mut parent = root.to_owned();
        let path = folders(base);
        for (part, shared) in path {
            parent.push(part);
            let created = create(&parent, shared)?;
            let guard = pin(&parent)?;
            dirs.push((parent.clone(), directory_key(&parent)?, created, guard));
        }
        let skills = root.join(base).join("skills");
        let folder = skills.join("ui-manager");
        for &(name, ref text) in docs.iter().rev() {
            verify()?;
            reject_shadow(client, &skills)?;
            let path = folder.join(name);
            let (key, handle) = write(&path, text)?;
            files.push((path, key, text, handle));
            verify()?;
            reject_shadow(client, &skills)?;
        }
        finish()
    })();
    if let Err(error) = result {
        return rollback(error, files, dirs);
    }
    result
}

fn create(path: &Path, shared: bool) -> Result<bool> {
    let created = !exists(path)?;
    if created {
        fs::create_dir(path).map_err(|_| CONFLICT)?
    } else if !shared {
        return Err(CONFLICT);
    }
    Ok(created)
}

fn write(path: &Path, text: &str) -> Result<([u32; 3], fs::File)> {
    if exists(path)? {
        return Err(CONFLICT);
    }
    let mut temp =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(FAILED)?).map_err(|_| CONFLICT)?;
    temp.write_all(text.as_bytes()).map_err(|_| FAILED)?;
    temp.as_file().sync_all().map_err(|_| FAILED)?;
    let key = directory_key(temp.path())?;
    no_links(path).map_err(|_| CONFLICT)?;
    let handle = temp.persist_noclobber(path).map_err(|_| CONFLICT)?;
    Ok((key, handle))
}

fn rollback(
    error: &'static str,
    files: Vec<(PathBuf, [u32; 3], &String, fs::File)>,
    dirs: Vec<(PathBuf, [u32; 3], bool, fs::File)>,
) -> Result<Value> {
    let mut incomplete = false;
    for (path, key, text, handle) in files.into_iter().rev() {
        incomplete |= !(matches_document(&path, text) == Ok(true)
            && directory_key(&path) == Ok(key)
            && fs::remove_file(&path).is_ok());
        drop(handle);
    }
    for (path, key, created, guard) in dirs.into_iter().rev() {
        drop(guard);
        if created && no_links(&path).is_ok() && directory_key(&path) == Ok(key) {
            let _ = fs::remove_dir(path);
        }
    }

    Err(if incomplete { CONFLICT } else { error })
}

fn folders(base: &str) -> [(&str, bool); 4] {
    [
        (base, true),
        ("skills", true),
        ("ui-manager", false),
        ("references", false),
    ]
}
