use super::*;

fn local(root: &Path) -> io::Result<()> {
    use std::path::Component;
    if !root.is_absolute() || root.components().any(|c| c == Component::ParentDir) {
        return Err(invalid("Expected a local directory"));
    }
    #[cfg(windows)]
    {
        use std::path::Prefix;
        use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
        let Some(Component::Prefix(p)) = root.components().next() else {
            return Err(invalid("Missing drive"));
        };
        let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = p.kind() else {
            return Err(invalid("Expected a local drive"));
        };
        let drive = [letter as u16, 58, 92, 0];
        // SAFETY: drive is a NUL-terminated drive root. Accept removable and fixed disks.
        if !matches!(unsafe { GetDriveTypeW(drive.as_ptr()) }, 2 | 3) {
            return Err(invalid("Expected a local drive"));
        }
    }
    for path in root.ancestors().collect::<Vec<_>>().into_iter().rev() {
        check_path(path)?;
    }
    Ok(())
}

fn select(root: &Path, first: &str, legacy: &str) -> io::Result<PathBuf> {
    let (a, b) = (root.join(first), root.join(legacy));
    check_path(&a)?;
    check_path(&b)?;
    match (a.try_exists()?, b.try_exists()?) {
        (true, true) => Err(invalid("Ambiguous release metadata")),
        (true, false) => Ok(a),
        _ => Ok(b),
    }
}

#[derive(Deserialize, Default)]
struct Pointer {
    current: Option<String>,
    previous: Option<String>,
}

fn pointer(home: &Path) -> io::Result<Pointer> {
    let path = select(home, "releases/current.json", "current.json")?;
    if !path.try_exists()? {
        return Ok(Pointer::default());
    }
    let state: Pointer = serde_json::from_slice(&capped(&path, 4096)?)?;
    version(state.current.as_deref().unwrap_or_default())?;
    if let Some(previous) = &state.previous {
        version(previous)?;
    }
    Ok(state)
}

fn staged_versions(dir: &Path) -> io::Result<Vec<String>> {
    let mut versions = Vec::new();
    if !dir.try_exists()? {
        return Ok(versions);
    }
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        check_path(&entry.path())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.file_type()?.is_dir() && version(&name).is_ok() {
            versions.push(name);
        }
    }
    versions.sort_unstable();
    Ok(versions)
}

fn rollback_ready(root: &Path, id: &str) -> io::Result<bool> {
    let registry = root.join("registry");
    let file = root.join("manifest.json");
    check_path(&registry)?;
    check_path(&file)?;
    let signature = root.join("manifest.sig");
    check_path(&signature)?;
    if !registry.is_dir() || !file.is_file() || !signature.is_file() {
        return Ok(false);
    }
    let previous = manifest(&capped(&file, 512 * 1024)?)?;
    if previous.version != id
        || capped(&signature, 64)?.len() != 64
        || archive::readable_inventory(&previous).is_err()
    {
        return Ok(false);
    }
    for spec in previous.files {
        let mut asset = root.to_path_buf();
        for part in spec.path.split('/') {
            asset.push(part);
            check_path(&asset)?;
        }
        if !asset.is_file() {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Read the release pointers without creating directories, locking or activating anything.
pub fn status(home: &Path) -> io::Result<Value> {
    local(home)?;
    let dir = home.join("releases");
    check_path(&dir)?;
    let Pointer { current, previous } = pointer(home)?;
    let staged = staged_versions(&dir)?;
    let rollback = match &previous {
        Some(id) if current != previous && staged.contains(id) => {
            rollback_ready(&dir.join(id), id)?
        }
        _ => false,
    };
    check_path(&home.join("cli"))?;
    let backup = home.join("cli/ui-manager.exe.old");
    check_path(&backup)?;
    Ok(
        json!({"current":current, "previous":previous, "staged":staged,
        "rollbackAvailable":rollback, "cliBackupAvailable":backup.is_file()}),
    )
}

pub(super) fn manifest(raw: &[u8]) -> io::Result<Manifest> {
    let m: Manifest = serde_json::from_slice(raw)?;
    version(&m.version)?;
    if m.schema_version != 1
        || !matches!(m.channel.as_str(), "stable" | "beta")
        || m.compatibility != json!({"minimum":"0.1.0","maximumExclusive":"0.2.0"})
    {
        return Err(invalid("Unsupported manifest compatibility"));
    }
    Ok(m)
}

/// Installer signing keys and local test keys are not offline release trust roots.
pub fn inspect_offline(root: &Path) -> io::Result<Value> {
    inspect(root, None)
}

pub(super) fn inspect(root: &Path, key: Option<&[u8; 32]>) -> io::Result<Value> {
    local(root)?;
    let raw = capped(&root.join("manifest.json"), 512 * 1024)?;
    let sig = capped(&select(root, "manifest.json.sig", "manifest.sig")?, 64)?;
    if sig.len() != 64 {
        return Err(invalid("Invalid signature size"));
    }
    let m = manifest(&raw)?;
    archive::budget(&m)?;
    payloads(root, &m)?;
    let signature = match key {
        None => "no-trust-root",
        Some(key)
            if UnparsedPublicKey::new(&ED25519, key)
                .verify(&raw, &sig)
                .is_ok() =>
        {
            "verified"
        }
        Some(_) => "invalid",
    };
    Ok(
        json!({"version":m.version, "channel":m.channel, "artifactCount":m.artifacts.len(),
        "filesComplete":true, "signatureStatus":signature}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_never_creates_data_and_exposes_only_versions() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().join("private");
        assert_eq!(
            status(&home).unwrap(),
            json!({"current":null,"previous":null,"staged":[],
            "rollbackAvailable":false,"cliBackupAvailable":false})
        );
        assert!(!home.exists());
        let releases = home.join("releases");
        fs::create_dir_all(releases.join("0.1.2")).unwrap();
        fs::create_dir(releases.join("private")).unwrap();
        let state = releases.join("current.json");
        fs::write(&state, r#"{"current":"0.1.2","previous":"0.1.1"}"#).unwrap();
        assert_eq!(status(&home).unwrap()["rollbackAvailable"], false);
        fs::create_dir(releases.join("0.1.1")).unwrap();
        fs::create_dir(home.join("cli")).unwrap();
        fs::write(home.join("cli/ui-manager.exe.old"), [1]).unwrap();
        let expected = json!({"current":"0.1.2","previous":"0.1.1","staged":["0.1.1","0.1.2"],
        "rollbackAvailable":false,"cliBackupAvailable":true});
        assert_eq!(status(&home).unwrap(), expected);
        fs::rename(&state, home.join("current.json")).unwrap();
        assert_eq!(status(&home).unwrap(), expected);
    }

    #[test]
    fn rejects_corrupt_pointers_and_links() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path();
        for data in ["{", "{}", r#"{"current":"0.1.1","previous":"../private"}"#] {
            fs::write(home.join("current.json"), data).unwrap();
            assert!(status(home).is_err());
        }
        fs::remove_file(home.join("current.json")).unwrap();
        fs::create_dir(home.join("other")).unwrap();
        #[cfg(windows)]
        assert!(
            std::process::Command::new("cmd")
                .current_dir(home)
                .args(["/D", "/C", "mklink", "/J", "releases", "other"])
                .output()
                .unwrap()
                .status
                .success()
        );
        #[cfg(unix)]
        std::os::unix::fs::symlink(home.join("other"), home.join("releases")).unwrap();
        assert!(status(home).is_err());
        assert!(local(&home.join("releases/child")).is_err());
        let err = inspect_offline(&home.join("releases")).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    }
}
