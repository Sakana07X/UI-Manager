use super::*;
use std::io::{Read, Write};

fn open(path: &Path, lock: bool) -> Result<fs::File> {
    no_links(path)?;
    let mut options = fs::File::options();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0);
    }
    let file = options
        .create(lock)
        .read(true)
        .write(lock)
        .open(path)
        .map_err(|_| FAILED)?;
    no_links(path)?;
    if !file.metadata().map_err(|_| FAILED)?.is_file() {
        return Err(FAILED);
    }
    Ok(file)
}
pub(super) fn read(path: &Path) -> Result<History> {
    no_links(path)?;
    if !path.try_exists().map_err(|_| FAILED)? {
        return Ok(History::default());
    }
    let file = open(path, false)?;
    let mut bytes = Vec::new();
    file.take(MAX + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| FAILED)?;
    if bytes.len() as u64 > MAX {
        return Err(FAILED);
    }
    let data: History = serde_json::from_slice(&bytes).map_err(|_| FAILED)?;
    if data.recent.len() > 8
        || data
            .recent
            .iter()
            .any(|r| !label(&r.entry.name) || opaque(&r.entry.root).as_ref() != Ok(&r.entry.key))
    {
        return Err(FAILED);
    }
    Ok(data)
}

fn save(home: &Path, data: &History) -> Result<()> {
    let path = home.join(FILE);
    let bytes = serde_json::to_vec(data).map_err(|_| FAILED)?;
    if bytes.len() as u64 > MAX {
        return Err(FAILED);
    }
    let mut temp = tempfile::NamedTempFile::new_in(home).map_err(|_| FAILED)?;
    temp.write_all(&bytes).map_err(|_| FAILED)?;
    temp.as_file().sync_all().map_err(|_| FAILED)?;
    no_links(&path)?;
    temp.persist(path).map_err(|_| FAILED)?;
    Ok(())
}

pub(super) fn locked<T>(home: &Path, call: impl FnOnce(&mut History) -> Result<T>) -> Result<T> {
    let home = local(home)?;
    separate(&home, &local(&base()?)?)?;
    fs::create_dir_all(&home).map_err(|_| FAILED)?;
    let _pin = skill::pin(&home)?;
    let lock = home.join("desktop-projects.lock");
    let guard = open(&lock, true)?;
    guard.try_lock().map_err(|_| FAILED)?;
    let mut data = read(&home.join(FILE))?;
    let before = serde_json::to_vec(&data).map_err(|_| FAILED)?;
    let result = call(&mut data)?;
    if before != serde_json::to_vec(&data).map_err(|_| FAILED)? {
        save(&home, &data)?
    }
    Ok(result)
}
