use super::bind::output;
use super::*;

pub(super) struct Change {
    pub(super) path: PathBuf,
    old: Option<Vec<u8>>,
    new: Option<Vec<u8>>,
}

fn conflict(dest: &Path, name: &str, before: Option<&[u8]>, backup: bool) -> Result<CommandError> {
    let mut note = format!("Modified or unmanaged: {name}");
    if backup && let Some(content) = before {
        use std::io::Write;
        let mut backup = tempfile::Builder::new()
            .prefix(&(name.to_owned() + "."))
            .suffix(".bak")
            .tempfile_in(dest.parent().unwrap())?;
        backup.write_all(content)?;
        backup.as_file().sync_all()?;
        note += &format!(
            "; backup: {}",
            backup.path().file_name().unwrap().to_string_lossy()
        );
        let _ = backup.keep().map_err(|e| e.error)?;
    }
    Ok(CommandError::new("CONFLICT", note))
}

fn plan_change(
    root: &Path,
    name: &str,
    files: &Files,
    old: &Files,
    next: &Files,
    strict: bool,
) -> Result<Option<Change>> {
    let dest = output(root, name)?;
    let before = crate::storage::optional(&dest)?;
    let actual = before.as_deref().map(sha);
    if before.is_some() && actual.as_ref() != old.get(name) {
        let backup = !strict && old.contains_key(name);
        return Err(conflict(&dest, name, before.as_deref(), backup)?);
    }
    if actual.as_ref() == next.get(name) {
        return Ok(None);
    }
    Ok(Some(Change {
        path: dest,
        old: before,
        new: files.get(name).map(|body| body.as_bytes().to_vec()),
    }))
}

pub(super) fn compare(root: &Path, files: Files, strict: bool) -> Result<Vec<Change>> {
    let path = under(root, MANIFEST)?;
    let manifest = crate::storage::optional(&path)?;
    let old: Files = match &manifest {
        Some(bytes) => serde_json::from_slice(bytes)?,
        None => Files::new(),
    };
    let next: Files = files.iter().map(|(k, v)| (k.clone(), sha(v))).collect();
    let mut plan = vec![];
    for name in old
        .keys()
        .chain(next.keys().filter(|k| !old.contains_key(*k)))
    {
        if let Some(change) = plan_change(root, name, &files, &old, &next, strict)? {
            plan.push(change);
        }
    }
    let json = serde_json::to_vec_pretty(&next)?;
    if manifest.as_ref() != Some(&json) {
        plan.push(Change {
            path,
            old: manifest,
            new: Some(json),
        })
    }
    Ok(plan)
}

fn rollback(plan: &[Change]) -> Result<()> {
    for done in plan.iter().rev() {
        if crate::storage::optional(&done.path)? != done.new {
            return Err(invalid("Rollback conflict"));
        }
        if let Some(bytes) = &done.old {
            atomic_write(&done.path, bytes)?
        } else {
            fs::remove_file(&done.path)?
        }
    }
    Ok(())
}

fn commit(file: &Change, temp: Option<tempfile::NamedTempFile>) -> std::io::Result<()> {
    if crate::storage::optional(&file.path).as_ref().ok() != Some(&file.old) {
        return Err(crate::storage::invalid("Concurrent output change"));
    }
    if let Some(temp) = temp {
        temp.persist(&file.path).map(|_| ()).map_err(|e| e.error)?;
        return Ok(());
    }
    fs::remove_file(&file.path)
}

pub(super) fn publish(plan: &[Change]) -> Result<()> {
    let mut staged = Vec::new();
    for item in plan {
        staged.push(
            item.new
                .as_deref()
                .map(|b| crate::storage::stage(&item.path, b))
                .transpose()?,
        );
    }
    for (i, (file, tmp)) in plan.iter().zip(staged).enumerate() {
        if let Err(error) = commit(file, tmp) {
            rollback(&plan[..i])?;
            return Err(error.into());
        }
    }
    Ok(())
}
