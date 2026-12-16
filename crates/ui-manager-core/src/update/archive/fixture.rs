use super::super::{active, apply, registry_at, rollback, signed};
use super::inventory::{
    CURRENT, EXTENDED, NINETEEN_BYTES, NINETEEN_NOTICES, NINETEEN_SHA256, NOTICE,
};
use super::{budget, verify_previous};
use crate::storage::hash;
use flate2::{Compression, write::GzEncoder};
use ring::{
    rand::SystemRandom,
    signature::{Ed25519KeyPair, KeyPair},
};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

pub(super) const OLD: &str = "0.1.0";
pub(super) const NEW: &str = "0.1.1";
pub(super) type Files = BTreeMap<&'static str, Vec<u8>>;

pub(super) fn current() -> Files {
    CURRENT
        .iter()
        .map(|&(p, data)| (p, data.to_vec()))
        .collect()
}
pub(super) fn previous_icons() -> Files {
    let mut files = current();
    let mut notice = String::from_utf8(files.remove(NOTICE).unwrap()).unwrap();
    for (path, size, digest) in crate::registry::PREVIOUS_ICONS {
        let mut index: Value = serde_json::from_slice(&files[path]).unwrap();
        let icons = index["icons"].as_object_mut().unwrap();
        let names = icons.keys().cloned().collect::<Vec<_>>();
        notice = notice.replace(&names.join(", "), &names[..9].join(", "));
        icons.retain(|key, _| names[..9].contains(key));
        let mut changes = vec![
            "Selected nine icons from icons.json and normalized path styling into set metadata.",
        ];
        if index["prefix"] == "lucide" {
            changes.push("Expanded trash-2 from its trash parent; converted the search circle to equivalent path arcs.");
        }
        let mods = &mut index["provenance"][1]["modifications"];
        let latest = mods
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect::<Vec<_>>();
        notice = notice.replace(&latest.join(" "), &changes.join(" "));
        *mods = json!(changes);
        let bytes = format!("{index:#}\n").into_bytes();
        assert_eq!((bytes.len() as u64, hash(&bytes).as_str()), (size, digest));
        files.insert(path, bytes);
    }
    files.insert(NOTICE, notice.into_bytes());
    files
}
pub(super) fn previous() -> Files {
    let mut files = previous_icons();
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

pub(super) struct Fixture {
    root: tempfile::TempDir,
    signer: Ed25519KeyPair,
    pub(super) key: [u8; 32],
}
impl Fixture {
    pub(super) fn new() -> Self {
        let exe = std::env::current_exe().unwrap();
        let root = tempfile::tempdir_in(exe.parent().unwrap()).unwrap();
        let private = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
        let signer = Ed25519KeyPair::from_pkcs8(private.as_ref()).unwrap();
        let key = signer.public_key().as_ref().try_into().unwrap();
        Self { root, signer, key }
    }
    pub(super) fn home(&self) -> &Path {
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
    pub(super) fn install(&self, files: &Files) -> PathBuf {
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
    pub(super) fn point_to(&self, id: &str, previous: Value) {
        let state = json!({"current":id,"previous":previous});
        fs::write(self.home().join("current.json"), state.to_string()).unwrap();
    }
    pub(super) fn upgrade(&self) -> io::Result<Value> {
        let files = current();
        assert_eq!(files.len(), 56);
        self.apply_package(&files)
    }
    pub(super) fn apply_package(&self, files: &Files) -> io::Result<Value> {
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
    pub(super) fn locked(&self) -> io::Result<Option<(PathBuf, String)>> {
        let project = self.home().join("project");
        fs::create_dir_all(project.join(".ui-manager"))?;
        let lock = json!({"release":OLD});
        fs::write(project.join(".ui-manager/lock.json"), lock.to_string())?;
        registry_at(&project, self.home(), |_| Ok(self.key))
    }
    pub(super) fn assert_unreadable(&self) {
        let before = active(self.home()).unwrap();
        assert_eq!(before["previous"], OLD);
        assert!(self.locked().is_err());
        assert_eq!(active(self.home()).unwrap(), before);
        assert!(rollback(self.home(), &self.key).is_err());
        assert_eq!(active(self.home()).unwrap(), before);
    }
}

pub(super) fn notices() -> [Vec<u8>; 2] {
    let text = String::from_utf8(previous_icons().remove(NOTICE).unwrap()).unwrap();
    let lf = text.replace("\r\n", "\n");
    let crlf = lf.replace('\n', "\r\n");
    let notices = [lf.into_bytes(), crlf.into_bytes()];
    for (bytes, (size, digest)) in notices.iter().zip(NINETEEN_NOTICES) {
        assert_eq!(bytes.len() as u64, size);
        assert_eq!(hash(bytes), digest.to_string());
    }
    notices
}

pub(super) fn reject_mixed(files: &Files) {
    let f = Fixture::new();
    let dir = f.install(files);
    let manifest = signed(&dir, &f.key).unwrap().0;
    assert!(budget(&manifest).is_err());
    assert!(verify_previous(&dir, &manifest).is_err());
    f.point_to(NEW, json!(OLD));
    f.assert_unreadable();
}
