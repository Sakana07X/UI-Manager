//! This test updater is separate from the process being replaced.
use super::*;
fn test(exe: &Path, expected: &str) -> io::Result<()> {
    let out = crate::captured_command(exe).arg("--version").output()?;
    if !out.status.success()
        || String::from_utf8_lossy(&out.stdout).trim() != format!("ui-manager {expected}")
    {
        return Err(invalid("Candidate failed version self-check"));
    }
    Ok(())
}
pub fn replace(home: &Path, bytes: &[u8], version: &str) -> io::Result<Value> {
    let dir = home.join("cli");
    directory(&dir)?;
    let exe = dir.join("ui-manager.exe");
    let old = dir.join("ui-manager.exe.old");
    check_path(&exe)?;
    check_path(&old)?;
    if old.try_exists()? {
        return Err(invalid("Resolve previous CLI backup first"));
    }
    let tmp = storage::stage(&exe, bytes)?;
    let existed = exe.try_exists()?;
    if existed {
        fs::rename(&exe, &old)?
    }
    let mut installed = false;
    let attempt = (|| {
        let file = tmp.persist_noclobber(&exe).map_err(|e| e.error)?;
        drop(file);
        installed = true;
        if hash(&capped(&exe, 32 * 1024 * 1024)?) != hash(bytes) {
            return Err(invalid("CLI replacement digest mismatch"));
        }
        test(&exe, version)
    })();
    if let Err(e) = attempt {
        if installed {
            fs::remove_file(&exe)?
        }
        if existed {
            fs::rename(old, &exe)?
        }
        return Err(e);
    }
    Ok(json!({"cli":version,"backup":existed}))
}
pub fn rollback(home: &Path) -> io::Result<Value> {
    let dir = home.join("cli");
    check_path(&dir)?;
    let exe = dir.join("ui-manager.exe");
    let old = dir.join("ui-manager.exe.old");
    check_path(&exe)?;
    check_path(&old)?;
    if !old.is_file() {
        return Err(invalid("No CLI backup"));
    }
    let temp = tempfile::Builder::new()
        .prefix("rollback-")
        .tempdir_in(&dir)?;
    let current = temp.path().join("candidate.exe");
    fs::rename(&exe, &current)?;
    if let Err(e) = fs::rename(&old, &exe) {
        fs::rename(current, exe)?;
        return Err(e);
    }
    Ok(json!({"restored":true}))
}
