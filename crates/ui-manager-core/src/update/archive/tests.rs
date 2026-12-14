use super::super::{active, apply, registry_at, rollback, signed};
use super::*;
use flate2::{Compression, write::GzEncoder};
use ring::{
    rand::SystemRandom,
    signature::{Ed25519KeyPair, KeyPair},
};
use serde_json::{Value, json};
use std::path::PathBuf;

const OLD: &str = "0.1.0";
const NEW: &str = "0.1.1";
const LF: &str = "be6f0f04214f139c4b00121e18367a41d22de490698cd90bc587c5476923a0e9";
const CRLF: &str = "e5afab848665dc0cc58f3821c0e12f950406b82c842c8eb17fa08927e005cc7c";
type Files = BTreeMap<&'static str, Vec<u8>>;

fn current() -> Files {
    CURRENT
        .iter()
        .map(|&(p, data)| (p, data.to_vec()))
        .collect()
}
fn previous() -> Files {
    let mut files = current();
    files.retain(|p, _| !p.contains("/emil-design-skills/"));
    let mut doc: Value = serde_json::from_slice(&files[EXTENDED]).unwrap();
    for (list, field) in [("entries", "sourceId"), ("sources", "id")] {
        doc[list]
            .as_array_mut()
            .unwrap()
            .retain(|v| v[field] != "emil-design-skills");
    }
    let extended = format!("{doc:#}\n").into_bytes();
    assert_eq!(extended.len() as u64, NINETEEN_BYTES);
    assert_eq!(hash(&extended), NINETEEN_SHA256);
    files.insert(EXTENDED, extended);
    assert_eq!(files.len(), 54);
    files
}

fn tar(files: &Files) -> Vec<u8> {
    let mut gzip = GzEncoder::new(Vec::new(), Compression::fast());
    for (path, data) in files {
        let mut header = [0; 512];
        header[..path.len()].copy_from_slice(path.as_bytes());
        header[124..135].copy_from_slice(format!("{:011o}", data.len()).as_bytes());
        header[148..156].fill(b' ');
        header[156] = b'0';
        header[257..265].copy_from_slice(b"ustar\x0000");
        let sum: u64 = header.iter().copied().map(u64::from).sum();
        header[148..155].copy_from_slice(format!("{sum:06o}\0").as_bytes());
        gzip.write_all(&header).unwrap();
        gzip.write_all(data).unwrap();
        gzip.write_all(&[0; 512][..(512 - data.len() % 512) % 512])
            .unwrap();
    }
    gzip.write_all(&[0; 1024]).unwrap();
    gzip.finish().unwrap()
}

struct Fixture {
    root: tempfile::TempDir,
    signer: Ed25519KeyPair,
    key: [u8; 32],
}
impl Fixture {
    fn new() -> Self {
        let exe = std::env::current_exe().unwrap();
        let root = tempfile::tempdir_in(exe.parent().unwrap()).unwrap();
        let private = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        let signer = Ed25519KeyPair::from_pkcs8(private.as_ref()).unwrap();
        let key = signer.public_key().as_ref().try_into().unwrap();
        Self { root, signer, key }
    }
    fn home(&self) -> &Path {
        self.root.path()
    }
    fn sign(&self, dir: &Path, version: &str, files: &Files, artifacts: Vec<Value>) {
        let rows: Vec<_> = files
            .iter()
            .map(|(path, data)| json!({"path":path,"bytes":data.len(),"sha256":hash(data)}))
            .collect();
        let total: usize = files.values().map(Vec::len).sum();
        let raw = serde_json::to_vec(&json!({
            "schemaVersion":1,"version":version,"channel":"stable",
            "compatibility":{"minimum":"0.1.0","maximumExclusive":"0.2.0"},
            "artifacts":artifacts,"expandedBytes":total,"files":rows
        }))
        .unwrap();
        fs::write(dir.join("manifest.sig"), self.signer.sign(&raw).as_ref()).unwrap();
        fs::write(dir.join("manifest.json"), raw).unwrap();
    }
    fn install(&self, files: &Files) -> PathBuf {
        let dir = self.home().join("releases").join(OLD);
        for (path, data) in files {
            let dest = dir.join(path);
            fs::create_dir_all(dest.parent().unwrap()).unwrap();
            fs::write(dest, data).unwrap();
        }
        self.sign(&dir, OLD, files, vec![]);
        self.point_to(OLD, Value::Null);
        dir
    }
    fn point_to(&self, id: &str, previous: Value) {
        let state = json!({"current":id,"previous":previous});
        fs::write(self.home().join("current.json"), state.to_string()).unwrap();
    }
    fn upgrade(&self) -> io::Result<Value> {
        let files = current();
        assert_eq!(files.len(), 56);
        self.apply_package(&files)
    }
    fn apply_package(&self, files: &Files) -> io::Result<Value> {
        let dir = self.home().join("offline");
        fs::create_dir(&dir)?;
        let mut artifacts = vec![];
        for (kind, file, data) in [
            ("core", "registry-core-0.1.1.tar.gz", tar(files)),
            ("vue3", "ui-manager-target-vue3-0.1.0.tgz", vec![1]),
            ("components", "ui-manager-components-0.1.0.tgz", vec![2]),
            ("cli", "ui-manager.exe", vec![3]),
        ] {
            fs::write(dir.join(file), &data)?;
            artifacts
                .push(json!({"kind":kind,"file":file,"bytes":data.len(),"sha256":hash(&data)}));
        }
        self.sign(&dir, NEW, files, artifacts);
        apply(self.home(), &self.key, &json!({"offline":dir}))
    }
    fn locked(&self) -> io::Result<Option<(PathBuf, String)>> {
        let project = self.home().join("project");
        fs::create_dir_all(project.join(".ui-manager"))?;
        let lock = json!({"release":OLD});
        fs::write(project.join(".ui-manager/lock.json"), lock.to_string())?;
        registry_at(&project, self.home(), |_| Ok(self.key))
    }
    fn assert_unreadable(&self) {
        let before = active(self.home()).unwrap();
        assert_eq!(before["current"], NEW);
        assert_eq!(before["previous"], OLD);
        assert!(self.locked().is_err());
        assert!(rollback(self.home(), &self.key).is_err());
        assert_eq!(active(self.home()).unwrap(), before);
    }
}

fn notices() -> [Vec<u8>; 2] {
    let text = String::from_utf8(current().remove(NOTICE).unwrap()).unwrap();
    let lf = text.replace("\r\n", "\n");
    let crlf = lf.replace('\n', "\r\n");
    assert_eq!((lf.len(), hash(lf.as_bytes())), (9350, LF.into()));
    assert_eq!((crlf.len(), hash(crlf.as_bytes())), (9515, CRLF.into()));
    [lf.into_bytes(), crlf.into_bytes()]
}

#[test]
fn current_release_requires_lf_notices() {
    let mut files = current();
    let [lf, crlf] = notices();
    assert_eq!(files[NOTICE], lf);
    files.insert(NOTICE, crlf);
    let f = Fixture::new();
    let dir = f.install(&files);
    let manifest = signed(&dir, &f.key).unwrap().0;
    assert!(budget(&manifest).is_err());
    assert!(verify(&dir, &manifest).is_err());
    assert!(verify_readable(&dir, &manifest).is_err());
    assert!(f.apply_package(&files).is_err());
}

#[test]
fn signed_nineteen_source_notices_support_upgrade_lock_and_rollback() {
    let [lf, crlf] = notices();
    for (notice, replacement) in [(&lf, &crlf), (&crlf, &lf)] {
        let f = Fixture::new();
        let mut files = previous();
        files.insert(NOTICE, notice.clone());
        let dir = f.install(&files);
        assert_eq!(f.upgrade().unwrap()["current"], NEW);
        let (registry, version) = f.locked().unwrap().unwrap();
        assert_eq!(version, OLD);
        assert_eq!(registry, dir.join("registry/core/shared"));
        assert!(!crate::registry::load(&registry).unwrap().is_empty());
        fs::write(dir.join(NOTICE), replacement).unwrap();
        f.assert_unreadable();
        fs::write(dir.join(NOTICE), notice).unwrap();
        assert_eq!(rollback(f.home(), &f.key).unwrap()["current"], OLD);
        assert_eq!(active(f.home()).unwrap()["previous"], NEW);
        let unlocked = registry_at(f.home(), f.home(), |_| Ok(f.key))
            .unwrap()
            .unwrap();
        assert_eq!(unlocked, (registry, version));
        assert_eq!(rollback(f.home(), &f.key).unwrap()["current"], NEW);
    }
}

#[test]
fn signed_nineteen_source_package_is_not_an_install_target() {
    let f = Fixture::new();
    fs::create_dir(f.home().join("releases")).unwrap();
    let error = f.apply_package(&previous()).unwrap_err();
    assert_eq!(error.to_string(), "Unapproved release asset digest");
    assert!(active(f.home()).unwrap().is_null());
    assert!(!f.home().join("releases").join(NEW).exists());
}

#[test]
fn signed_notice_requires_a_matching_length_and_digest() {
    for mut notice in notices() {
        let mut files = previous();
        notice[0] ^= 1;
        files.insert(NOTICE, notice);
        reject_mixed(&files);
        files.get_mut(NOTICE).unwrap().pop();
        reject_mixed(&files);
    }
    let f = Fixture::new();
    let dir = f.install(&previous());
    let mut manifest = signed(&dir, &f.key).unwrap().0;
    for (size, digest) in [(9515, LF), (9350, CRLF), (9351, LF)] {
        let spec = manifest
            .files
            .iter_mut()
            .find(|v| v.path == NOTICE)
            .unwrap();
        manifest.expanded_bytes = manifest.expanded_bytes - spec.bytes + size;
        spec.bytes = size;
        spec.sha256 = digest.to_owned();
        let extended = manifest.files.iter().find(|f| f.path == EXTENDED);
        assert!(check_inventory(&manifest, extended).is_err());
    }
}

fn reject_mixed(files: &Files) {
    let f = Fixture::new();
    let dir = f.install(files);
    let manifest = signed(&dir, &f.key).unwrap().0;
    assert!(budget(&manifest).is_err());
    assert!(verify_previous(&dir, &manifest).is_err());
    f.point_to(NEW, json!(OLD));
    f.assert_unreadable();
}

#[test]
fn signed_mixed_inventories_and_changed_assets_are_rejected() {
    let mut old = previous();
    let mut new = current();
    std::mem::swap(
        old.get_mut(EXTENDED).unwrap(),
        new.get_mut(EXTENDED).unwrap(),
    );
    reject_mixed(&old);
    reject_mixed(&new);
    let mut files = previous();
    let notice = "packages/design-knowledge/extensions/lucian-uxui/NOTICE.md";
    let data = files.remove(notice).unwrap();
    reject_mixed(&files);
    files.insert(
        "packages/design-knowledge/extensions/emil-design-skills/NOTICE.md",
        data,
    );
    reject_mixed(&files);
    let mut changed = previous();
    changed.get_mut(notice).unwrap()[0] ^= 1;
    reject_mixed(&changed);
}

#[test]
fn signed_gallery_can_only_migrate_forward() {
    let mut files = current();
    files.retain(|p, _| p.contains("/icons/licenses/") || *p == "THIRD_PARTY_NOTICES.md");
    files.insert(
        "registry/core/shared/tokens/typography.json",
        b"{}".to_vec(),
    );
    files.insert("gallery/index.html", b"retired".to_vec());
    let f = Fixture::new();
    let dir = f.install(&files);
    assert!(budget(&signed(&dir, &f.key).unwrap().0).is_err());
    f.upgrade().unwrap();
    f.assert_unreadable();
}

#[test]
fn changed_signature_file_or_extra_path_blocks_reads_and_rollback() {
    for name in ["manifest.sig", EXTENDED, NOTICE, "extra.json"] {
        let f = Fixture::new();
        let dir = f.install(&previous());
        f.point_to(NEW, json!(OLD));
        let path = dir.join(name);
        let mut bytes = if name == "extra.json" {
            vec![0]
        } else {
            fs::read(&path).unwrap()
        };
        bytes[0] ^= 1;
        fs::write(path, bytes).unwrap();
        f.assert_unreadable();
    }
}
