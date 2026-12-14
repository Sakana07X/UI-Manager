//! Offline release admission. Local candidates have an ephemeral embedded trust root;
//! a normal source build has no test key and cannot install these fixtures.
mod archive;
mod cli;
use crate::storage::{self, atomic_write, check_path, directory, hash, invalid};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    time::Instant,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileSpec {
    path: String,
    bytes: u64,
    sha256: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Artifact {
    kind: String,
    file: String,
    bytes: u64,
    sha256: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Manifest {
    schema_version: u8,
    version: String,
    channel: String,
    compatibility: Value,
    artifacts: Vec<Artifact>,
    expanded_bytes: u64,
    files: Vec<FileSpec>,
}
fn required<'a>(v: &'a Value, name: &str) -> io::Result<&'a str> {
    v[name]
        .as_str()
        .ok_or_else(|| invalid(format!("Missing {name}")))
}
fn capped(file: &Path, max: u64) -> io::Result<Vec<u8>> {
    check_path(file)?;
    let file = fs::File::open(file)?;
    if !file.metadata()?.is_file() {
        return Err(invalid("Expected a regular file"));
    }
    let mut bytes = vec![];
    file.take(max + 1).read_to_end(&mut bytes)?;
    if bytes.is_empty() || bytes.len() as u64 > max {
        return Err(invalid("Release file exceeds limit"));
    }
    Ok(bytes)
}
fn version(s: &str) -> io::Result<u32> {
    let patch = s
        .strip_prefix("0.1.")
        .and_then(|s| s.parse::<u32>().ok())
        .ok_or_else(|| invalid("Incompatible release version"))?;
    if s != format!("0.1.{patch}") {
        return Err(invalid("Noncanonical version"));
    }
    Ok(patch)
}
fn trust(home: &Path) -> io::Result<[u8; 32]> {
    let hex = option_env!("UIM_LOCAL_TEST_PUBLIC")
        .ok_or_else(|| invalid("No trusted release key configured"))?;
    if hex.len() != 64
        || !hex.bytes().all(|b| b.is_ascii_hexdigit())
        || capped(&home.join(".local-release-test"), 64)? != hex.as_bytes()
    {
        return Err(invalid(
            "Test release requires a dedicated, matching data directory",
        ));
    }
    let mut key = [0; 32];
    for (i, out) in key.iter_mut().enumerate() {
        *out = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap();
    }
    Ok(key)
}
fn signed(root: &Path, key: &[u8; 32]) -> io::Result<(Manifest, Vec<u8>, Vec<u8>)> {
    check_path(root)?;
    let raw = capped(&root.join("manifest.json"), 512 * 1024)?;
    let sig = capped(&root.join("manifest.sig"), 64)?;
    UnparsedPublicKey::new(&ED25519, key)
        .verify(&raw, &sig)
        .map_err(|_| invalid("Manifest signature rejected"))?;
    let m: Manifest = serde_json::from_slice(&raw)?;
    version(&m.version)?;
    if m.schema_version != 1
        || !matches!(m.channel.as_str(), "stable" | "beta")
        || m.compatibility != json!({"minimum":"0.1.0","maximumExclusive":"0.2.0"})
    {
        return Err(invalid("Unsupported manifest compatibility"));
    }
    Ok((m, raw, sig))
}
fn payloads(root: &Path, m: &Manifest) -> io::Result<(Vec<u8>, Vec<u8>)> {
    let mut core = vec![];
    let mut cli = vec![];
    let mut seen = std::collections::BTreeSet::new();
    for artifact in &m.artifacts {
        let name = match artifact.kind.as_str() {
            "core" => format!("registry-core-{}.tar.gz", m.version),
            "vue3" => "ui-manager-target-vue3-0.1.0.tgz".into(),
            "components" => "ui-manager-components-0.1.0.tgz".into(),
            "cli" => "ui-manager.exe".into(),
            _ => return Err(invalid("Unsupported artifact")),
        };
        if name != artifact.file || !seen.insert(name.clone()) || artifact.bytes > 32 * 1024 * 1024
        {
            return Err(invalid("Invalid artifact metadata"));
        }
        let data = capped(&root.join(name), artifact.bytes)?;
        if data.len() as u64 != artifact.bytes || hash(&data) != artifact.sha256 {
            return Err(invalid("Artifact digest mismatch"));
        }
        match artifact.kind.as_str() {
            "core" => core = data,
            "cli" => cli = data,
            _ => {}
        }
    }
    if seen.len() != 4 {
        return Err(invalid("Incomplete release"));
    }
    Ok((core, cli))
}
type Verifier = fn(&Path, &Manifest) -> io::Result<()>;
fn verify_installed(home: &Path, id: &str, key: &[u8; 32], check: Verifier) -> io::Result<PathBuf> {
    version(id)?;
    let dest = home.join("releases").join(id);
    let (m, _, _) = signed(&dest, key)?;
    if m.version != id {
        return Err(invalid("Release identity mismatch"));
    }
    check(&dest, &m)?;
    Ok(dest)
}
fn active(home: &Path) -> io::Result<Value> {
    let path = home.join("current.json");
    if !path.try_exists()? {
        return Ok(Value::Null);
    }
    Ok(serde_json::from_slice(&capped(&path, 4096)?)?)
}
fn activate(home: &Path, id: &str, key: &[u8; 32], check: Verifier) -> io::Result<Value> {
    verify_installed(home, id, key, check)?;
    let old = active(home)?;
    if old["current"] == id {
        return Ok(old);
    }
    let new = json!({"current":id,"previous":old["current"],"localCandidate":true});
    let file = home.join("current.json");
    atomic_write(&file, &serde_json::to_vec(&new)?)?;
    if let Err(err) = verify_installed(home, id, key, check) {
        if old.is_null() {
            fs::remove_file(&file)?
        } else {
            atomic_write(&file, &serde_json::to_vec(&old)?)?
        }
        return Err(err);
    }
    Ok(new)
}
fn stage(home: &Path, m: &Manifest, raw: &[u8], sig: &[u8], core: &[u8]) -> io::Result<()> {
    let releases = home.join("releases");
    let dest = releases.join(&m.version);
    check_path(&dest)?;
    if dest.try_exists()? {
        if capped(&dest.join("manifest.json"), 512 * 1024)? != raw {
            return Err(invalid("Existing version has different content"));
        }
        return archive::verify(&dest, m);
    }
    let staged = tempfile::Builder::new()
        .prefix("incoming-")
        .tempdir_in(&releases)?;
    archive::extract(core, m, staged.path())?;
    fs::write(staged.path().join("manifest.json"), raw)?;
    fs::write(staged.path().join("manifest.sig"), sig)?;
    archive::verify(staged.path(), m)?;
    fs::rename(staged.path(), dest)?;
    Ok(())
}
fn apply(home: &Path, key: &[u8; 32], args: &Value) -> io::Result<Value> {
    let source = match (args["offline"].as_str(), args["mirror"].as_str()) {
        (Some(s), None) | (None, Some(s)) => Path::new(s),
        _ => return Err(invalid("Select one offline directory or mounted mirror")),
    };
    if !source.is_absolute() {
        return Err(invalid("Absolute package directory required"));
    }
    let (m, raw, sig) = signed(source, key)?;
    archive::budget(&m)?;
    if m.channel != args["channel"].as_str().unwrap_or("stable") {
        return Err(invalid("Release channel mismatch"));
    }
    if let Some(id) = active(home)?["current"].as_str() {
        if version(&m.version)? < version(id)? {
            return Err(invalid("Use explicit rollback"));
        }
        verify_installed(home, id, key, archive::verify_previous)?;
    }
    let (core, exe) = payloads(source, &m)?;
    if args["cli"] == true {
        return cli::replace(home, &exe, &m.version);
    }
    let mut size = 0;
    measure(home, &mut size)?;
    if size + m.expanded_bytes + raw.len() as u64 + core.len() as u64 + 1024 * 1024
        > storage::HOME_LIMIT
    {
        return Err(invalid("Insufficient release storage budget"));
    }
    stage(home, &m, &raw, &sig, &core)?;
    if args["stage"] == true {
        return Ok(json!({"staged":m.version,"activated":false}));
    }
    activate(home, &m.version, key, archive::verify)
}
fn measure(dir: &Path, bytes: &mut u64) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if storage::linked(&fs::symlink_metadata(entry.path())?) {
            continue;
        }
        if entry.file_type()?.is_dir() {
            measure(&entry.path(), bytes)?
        } else {
            *bytes = bytes.saturating_add(entry.metadata()?.len())
        }
    }
    Ok(())
}

fn rollback(home: &Path, key: &[u8; 32]) -> io::Result<Value> {
    let state = active(home)?;
    let id = required(&state, "previous")?;
    activate(home, id, key, archive::verify_readable)
}
pub fn run(args: &Value) -> io::Result<Value> {
    let started = Instant::now();
    if std::env::var_os("UI_MANAGER_HOME").is_none() {
        return Err(invalid("Explicit test data home required"));
    }
    let home = storage::home()?;
    check_path(&home)?;
    let key = trust(&home)?;
    let _lock = storage::exclusive(&home.join("update.lock"))?;
    directory(&home.join("releases"))?;
    let mut out = if args["rollback"] == true {
        if args["offline"].is_string() || args["mirror"].is_string() || args["stage"] == true {
            return Err(invalid("Invalid rollback options"));
        }
        if args["cli"] == true {
            cli::rollback(&home)?
        } else {
            rollback(&home, &key)?
        }
    } else {
        apply(&home, &key, args)?
    };
    out["elapsedMs"] = json!(started.elapsed().as_millis());
    Ok(out)
}

pub(crate) fn registry(project: &Path) -> io::Result<Option<(PathBuf, String)>> {
    if option_env!("UIM_LOCAL_TEST_PUBLIC").is_none() {
        return Ok(None);
    }
    let home = storage::home()?;
    registry_at(project, &home, trust)
}
fn registry_at(
    project: &Path,
    home: &Path,
    key: impl FnOnce(&Path) -> io::Result<[u8; 32]>,
) -> io::Result<Option<(PathBuf, String)>> {
    let lock = project.join(".ui-manager/lock.json");
    let id = if lock.try_exists()? {
        let doc: Value = serde_json::from_slice(&capped(&lock, 512 * 1024)?)?;
        doc["release"].as_str().map(str::to_owned)
    } else {
        active(home)?["current"].as_str().map(str::to_owned)
    };
    let Some(id) = id else { return Ok(None) };
    check_path(&home.join("releases"))?;
    let dir = verify_installed(home, &id, &key(home)?, archive::verify_readable)?;
    Ok(Some((dir.join("registry/core/shared"), id)))
}
