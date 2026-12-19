use super::super::{active, apply, registry_at, rollback};
use super::inventory::{
    CURRENT, EXTENDED, NINETEEN_BYTES, NINETEEN_SHA256, NOTICE, ORIGINAL_NOTICES, PREVIOUS_NOTICES,
    TWENTY_BYTES, TWENTY_SHA256,
};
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
pub(super) const NEW: &str = "0.1.2";
pub(super) type Files = BTreeMap<&'static str, Vec<u8>>;

pub(super) fn current() -> Files {
    CURRENT
        .iter()
        .map(|&(p, data)| (p, data.to_vec()))
        .collect()
}
pub(super) fn engine_030() -> Files {
    use super::inventory::{ENGINE, ENGINE_030};
    let mut files = current();
    let mut text = crate::tokens::ENGINE.replace("0.4.0", "0.3.0");
    for ms in [140, 180, 240] {
        text = text.replace(&format!("\"durationMs\": {ms}"), "\"durationMs\": 0");
    }
    assert_eq!(hash(text.as_bytes()), ENGINE_030);
    files.insert(ENGINE, text.into_bytes());
    files
}
fn previous_icons() -> Files {
    let mut files = engine_030();
    let mut notice = String::from_utf8(files.remove(NOTICE).unwrap()).unwrap();
    let (head, rest) = notice.split_once(" The desktop also includes").unwrap();
    notice = head.to_owned() + rest.split_once("both licenses.").unwrap().1;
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

#[rustfmt::skip]
const ORIGINAL_COVERAGE: &[(&str, &str, &str)] = &[
    ("meta-astryx", "分析看板的六区结构投影，非官方视觉或 React 组件。", "Six-region analytics layout projection, not the original visual design or a React component."),
    ("unslop", "改编自 Damir Sokolovsky（@heydamir）的 unslop，仅作界面文案审查。", "Adapted from unslop by Damir Sokolovsky (@heydamir); interface copy review only."),
    ("ui-polish", "仅收录对齐、空态与本地化检查，不替代项目规则。", "Alignment, empty-state and localization checks, not global project rules."),
    ("reka-ui", "仅收录组合框的焦点、键盘与虚拟化说明，不嵌入组件或外部示例。", "Combobox focus, keyboard and virtualization guidance only; no embedded components or external examples."),
    ("motion-v", "仅收录 Vue 拖动控制语义，不包含运行库、代码示例或虚构的动画参数。", "Vue drag-control semantics only. No runtime, code samples or inferred timing values."),
    ("uiverse-galaxy", "仅选 AbanoubMagdy1 的翻面开关，转述状态与位移。未引入示例标记、样式、图标或字体。", "One flip switch by AbanoubMagdy1. Only the checked state and movement are described. No markup, stylesheets, icons or fonts."),
    ("ui-moments", "只选原作共用交互样式中的焦点与按压反馈。按上游署名表排除 Fluent UI、Astryx 等第三方示例和依赖。", "Only focus and press behavior from the original controls stylesheet. Third-party examples and dependencies, including Fluent UI and Astryx, are excluded per the credits."),
    ("animation-handbook", "仅选按钮按压缩放指南中的时间、取消和减弱动效规则。不含演示、复刻案例、脚本或另行授权的字体。", "Only timing, cancellation and reduced-motion rules from the button press guide. No demos, famous-effect reproductions, scripts or separately licensed fonts."),
    ("scrolltide-skill", "仅采用根说明第 19–21 行的双端滚动验收方法，适用根许可第一部分 MIT。未访问、复制或转换模板目录、成品及其素材。", "Only the cross-device scroll review in README lines 19–21, under section 1 (MIT) of the root license. No template directory, builds or media were accessed, copied or adapted."),
];

fn original_entry(entry: &Value) -> bool {
    let unchanged = [
        "ui-ux-pro-max",
        "modern-web-guidance",
        "lucian-uxui",
        "emil-design-skills",
    ];
    let original = "meta-astryx-dashboard stitch-skills-color-roles stitch-skills-states
        stitch-skills-breakpoints unslop-comparison unslop-claims
        ui-polish-scroll ui-polish-empty ui-polish-localize
        apple-design-skill-evidence apple-design-skill-scope kubai-icons-vue-trigger
        kubai-icons-vue-variants reka-ui-focus reka-ui-virtual
        reka-ui-keyboard motion-v-handle motion-v-cancel
        uiverse-galaxy-face-switch ui-moments-visible-focus ui-moments-press-opacity
        animation-handbook-press-scale animation-handbook-cancel-press sakuga-vfx-switch-origin
        sakuga-vfx-effect-overlay pixelfx-sprite-metadata pixelfx-time-models
        bilal-liquid-glass-fallback bilal-liquid-glass-panel-scope glisse-backdrop
        glisse-preferences scrolltide-skill-scroll-checkpoints";
    unchanged.contains(&entry["sourceId"].as_str().unwrap())
        || original.split_whitespace().any(|id| entry["id"] == id)
}

pub(super) fn unmapped() -> Files {
    let mut files = engine_030();
    let mut doc: Value = serde_json::from_slice(&files[EXTENDED]).unwrap();
    for row in doc["entries"].as_array_mut().unwrap() {
        let source = row["sourceId"].as_str().unwrap();
        let retained =
            "meta-astryx-dashboard uiverse-galaxy-face-switch uiverse-galaxy-white-parrot";
        let sources = "meta-astryx uiverse-galaxy bilal-liquid-glass glisse pixelfx";
        if sources.split_whitespace().any(|s| s == source)
            && !retained.split_whitespace().any(|id| row["id"] == id)
        {
            row["appliesTo"] = json!([]);
        }
    }
    let bytes = format!("{doc:#}\n").into_bytes();
    assert_eq!(hash(&bytes), super::inventory::UNMAPPED_SHA256);
    files.insert(EXTENDED, bytes);
    files
}
fn restore_catalog(doc: &mut Value) {
    let entries = doc["entries"].as_array_mut().unwrap();
    entries.retain(original_entry);
    assert_eq!(entries.len(), 213);
    for entry in entries {
        if matches!(entry["sourceId"].as_str(), Some("motion-v" | "pixelfx")) {
            entry.as_object_mut().unwrap().remove("timing");
        }
    }
    let sources = doc["sources"].as_array_mut().unwrap();
    for &(id, zh, en) in ORIGINAL_COVERAGE {
        let src = sources.iter_mut().find(|v| v["id"] == id).unwrap();
        src["coverage"] = json!({"zh":zh,"en":en});
        if id == "uiverse-galaxy" {
            src["author"] = json!("Uiverse.io · AbanoubMagdy1");
        }
    }
}

pub(super) fn twenty() -> Files {
    let mut files = previous_icons();
    for &(path, size, digest) in ORIGINAL_NOTICES {
        let notice = std::str::from_utf8(&files[path]).unwrap();
        let (title, _) = notice.split_once("\n\n").unwrap();
        let (_, initial) = notice.split_once("## Original selection\n\n").unwrap();
        let original = format!("{title}\n\n{initial}").into_bytes();
        assert_eq!(original.len() as u64, size);
        assert_eq!(hash(&original), digest);
        files.insert(path, original);
    }
    let mut doc: Value = serde_json::from_slice(&unmapped()[EXTENDED]).unwrap();
    restore_catalog(&mut doc);
    let extended = format!("{doc:#}\n").into_bytes();
    assert_eq!(extended.len() as u64, TWENTY_BYTES);
    assert_eq!(hash(&extended), TWENTY_SHA256);
    files.insert(EXTENDED, extended);
    files
}

pub(super) fn previous() -> Files {
    let mut files = twenty();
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
            ("core", "registry-core-0.1.2.tar.gz", tar(files)),
            ("vue3", "ui-manager-target-vue3-0.1.2.tgz", vec![1]),
            ("components", "ui-manager-components-0.1.2.tgz", vec![2]),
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
    for (bytes, (size, digest)) in notices.iter().zip(PREVIOUS_NOTICES) {
        assert_eq!(bytes.len() as u64, size);
        assert_eq!(hash(bytes), digest.to_string());
    }
    notices
}
