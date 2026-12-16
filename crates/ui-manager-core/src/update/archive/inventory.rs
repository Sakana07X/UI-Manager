//! Fixed release inventory and legacy catalog verification helpers.
use super::{FileSpec, Manifest};
use crate::storage::{hash, invalid};
use std::collections::{BTreeMap, BTreeSet};
use std::io;
pub(super) const LIMIT: u64 = 16 * 1024 * 1024;
fn segment(s: &str) -> bool {
    let base = s.split('.').next().unwrap_or_default().to_ascii_lowercase();
    !s.is_empty()
        && !s.starts_with('.')
        && !s.ends_with('.')
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        && !matches!(base.as_str(), "aux" | "nul" | "prn" | "con")
        && !((base.starts_with("com") || base.starts_with("lpt"))
            && base.len() == 4
            && base.as_bytes()[3].is_ascii_digit())
}
// Only previously installed releases may use the legacy layout.
fn legacy_allow(path: &str) -> bool {
    if path.len() >= 100 || !path.split('/').all(segment) {
        return false;
    }
    if matches!(path, NOTICE | "gallery/index.html") {
        return true;
    }
    let Some(rest) = path.strip_prefix("registry/core/shared/") else {
        return path.starts_with("packs/pack-calm-motion/") && path.ends_with(".json");
    };
    if rest.starts_with("icons/licenses/") {
        return CURRENT.iter().any(|(name, _)| *name == path);
    }
    if let Some(file) = rest.strip_prefix("motions/recipes/") {
        return !file.contains('/') && file.ends_with(".motion.json");
    }
    let Some((dir, file)) = rest.split_once('/') else {
        return false;
    };
    let dirs =
        "palettes motions transitions tokens icons decisions recipes shells components audits";
    file.ends_with(".json") && !file.contains('/') && dirs.split_whitespace().any(|v| v == dir)
}
macro_rules! asset {
    ($($part:literal),+) => {
        (concat!($($part),+), include_bytes!(concat!("../../../../../", $($part),+)) as &[u8])
    };
}
macro_rules! inputs {
    ($($path:literal),+ ; $($id:literal),+) => {
        &[$(asset!($path),)+ $(
            asset!("packages/design-knowledge/extensions/", $id, "/LICENSE.txt"),
            asset!("packages/design-knowledge/extensions/", $id, "/NOTICE.md"),
        )+]
    };
}
pub(super) const CURRENT: &[(&str, &[u8])] = inputs!(
    "THIRD_PARTY_NOTICES.md", "registry/core/shared/runtime/engine.json",
    "registry/core/shared/icons/lucide.index.json", "registry/core/shared/icons/tabler.index.json",
    "registry/core/shared/icons/ph.index.json", "registry/core/shared/icons/heroicons.index.json",
    "registry/core/shared/icons/licenses/lucide.txt", "registry/core/shared/icons/licenses/tabler.txt",
    "registry/core/shared/icons/licenses/ph.txt", "registry/core/shared/icons/licenses/heroicons.txt",
    "packages/design-knowledge/NOTICE.md", "packages/design-knowledge/extended.json",
    "packages/design-knowledge/licenses/ui-ux-pro-max.txt",
    "packages/design-knowledge/licenses/modern-web-guidance.txt",
    "packages/design-knowledge/extensions/apple-design-skill/UPSTREAM-NOTICE.txt",
    "packages/design-knowledge/extensions/pixelfx/UPSTREAM-NOTICE.txt";
    "ui-ux-pro-max", "modern-web-guidance", "meta-astryx", "stitch-skills", "unslop",
    "ui-polish", "apple-design-skill", "kubai-icons-vue", "reka-ui", "motion-v",
    "uiverse-galaxy", "ui-moments", "animation-handbook", "sakuga-vfx", "pixelfx",
    "bilal-liquid-glass", "glisse", "scrolltide-skill", "lucian-uxui", "emil-design-skills"
);
pub(super) const ENGINE: &str = "registry/core/shared/runtime/engine.json";
pub(super) const ENGINE_030: &str =
    "1c3a9e24b33e79d7040a8fc98c57bd05c4338625e491098af694f86feca48526";
pub(super) const CATALOG: &str = "packages/design-knowledge/catalog.json";
pub(super) const EXTENDED: &str = "packages/design-knowledge/extended.json";
pub(super) const NINETEEN_BYTES: u64 = 333771;
pub(super) const NINETEEN_SHA256: &str =
    "9b87f64fe0db65058b7912cebfe75bf7c42178ff8eb142117172106552eaa764";
pub(super) const UNMAPPED_SHA256: &str =
    "43c29c399e1cc1e9fccddb3b51aeb6d46c0b2fd8eb8256c4ea824489dd5f8e86";
pub(super) const TWENTY_BYTES: u64 = 364902;
pub(super) const TWENTY_SHA256: &str =
    "ef0256eda4a58d68d39ab5028d2d7bad3adce15ae0a798938950d6ba51a86676";
#[rustfmt::skip]
pub(super) const ORIGINAL_NOTICES: &[(&str, u64, &str)] = &[
    ("packages/design-knowledge/extensions/meta-astryx/NOTICE.md", 1684, "e48d8263d525990c3090d8d24cf5d11954880258a87d89eca5121d4d9d26e75c"),
    ("packages/design-knowledge/extensions/unslop/NOTICE.md", 1790, "67826cc5465605c77b73fb388ee4fdf50cad004384b90ad1cd3328865057ccd6"),
    ("packages/design-knowledge/extensions/ui-polish/NOTICE.md", 1153, "7fd6a9702197ee31788f12d3306b3381027442d0f3ca6a4e2348d7130eba07c1"),
    ("packages/design-knowledge/extensions/apple-design-skill/NOTICE.md", 1478, "677d946fb2bb345c3df795228a98223961e07741455beab079d3be36bbc30f52"),
    ("packages/design-knowledge/extensions/reka-ui/NOTICE.md", 1242, "47bf2533f75a37ea51fb1c8b88a809b348e6bedaa4ea1b22ffd6ecfe1355b0b3"),
    ("packages/design-knowledge/extensions/motion-v/NOTICE.md", 1345, "1f0e80226fbd507f803a5a1433077afa83036a5c88b09bc901f22fc3295caadb"),
    ("packages/design-knowledge/extensions/uiverse-galaxy/NOTICE.md", 1194, "ddb8151ed11b3a82a06a5d8fe3800e08781cd86687885aa8f78b2e492eb3f1b6"),
    ("packages/design-knowledge/extensions/ui-moments/NOTICE.md", 1383, "c8e26a9f5cd2330a4300424a12a375a661539663a8b96ded3e50ddb3bc7c37b1"),
    ("packages/design-knowledge/extensions/animation-handbook/NOTICE.md", 1328, "b01b7af359ccbc2cfe38e3bd7ee70096eadaf2d24eaed14cbce31febd2e8543f"),
    ("packages/design-knowledge/extensions/scrolltide-skill/NOTICE.md", 1274, "708fe68207d849ba5a98b3b4274dcad0d88ce919c3b60bc888b5ad5fd33c56e6"),
];
pub(super) const NOTICE: &str = "THIRD_PARTY_NOTICES.md";
pub(super) const PREVIOUS_NOTICES: [(u64, &str); 2] = {
    let lf = "be6f0f04214f139c4b00121e18367a41d22de490698cd90bc587c5476923a0e9";
    let crlf = "e5afab848665dc0cc58f3821c0e12f950406b82c842c8eb17fa08927e005cc7c";
    [(9350, lf), (9515, crlf)]
};
fn previous_notice(m: &Manifest, catalog: &str) -> (u64, String) {
    let [lf, crlf] = PREVIOUS_NOTICES;
    let notice = m.files.iter().find(|f| f.path == NOTICE);
    let (size, digest) = match notice {
        Some(f) if catalog == EXTENDED && f.bytes == crlf.0 => crlf,
        _ => lf,
    };
    (size, digest.into())
}
pub(super) fn require(valid: bool, message: &str) -> io::Result<()> {
    valid.then_some(()).ok_or_else(|| invalid(message))
}
// Historical catalog digests only apply to an already signed and installed release.
pub(super) fn check_inventory(m: &Manifest, previous: Option<&FileSpec>) -> io::Result<()> {
    let rows = CURRENT.iter().map(|&(p, b)| (p, (b.len() as u64, hash(b))));
    let mut expected: BTreeMap<_, _> = rows.collect();
    let Some(file) = previous else {
        return verify_inventory(m, expected);
    };
    expected.insert(ENGINE, (3373, ENGINE_030.into()));
    if file.path == EXTENDED && file.sha256 == UNMAPPED_SHA256 {
        expected.insert(EXTENDED, (510535, UNMAPPED_SHA256.into()));
        return verify_inventory(m, expected);
    }
    historical_catalog(m, file, expected)
}

fn historical_catalog(
    m: &Manifest,
    file: &FileSpec,
    mut expected: BTreeMap<&str, (u64, String)>,
) -> io::Result<()> {
    expected.insert(NOTICE, previous_notice(m, &file.path));
    for &(path, size, digest) in crate::registry::PREVIOUS_ICONS
        .iter()
        .chain(ORIGINAL_NOTICES)
    {
        expected.insert(path, (size, digest.into()));
    }
    match (file.path.as_str(), file.bytes) {
        (CATALOG, size) => {
            let digest = match size {
                155341 => "55c2507941184387db385ac2248fd521f5bd0e062ef25693c1efbf58f40d9a73",
                152941 => "49190fde2101f26777b3414d312db1aad1d4d385fa0272d8c491efdd42048eef",
                _ => return Err(invalid("Invalid previous catalog size")),
            };
            expected.retain(|p, _| !p.starts_with("packages/design-knowledge/extensions/"));
            expected.remove(EXTENDED);
            expected.insert(CATALOG, (size, digest.into()));
        }
        (EXTENDED, NINETEEN_BYTES) => {
            let prefix = "packages/design-knowledge/extensions/emil-design-skills/";
            expected.retain(|p, _| !p.starts_with(prefix));
            expected.insert(EXTENDED, (NINETEEN_BYTES, NINETEEN_SHA256.into()));
        }
        (EXTENDED, TWENTY_BYTES) => {
            expected.insert(EXTENDED, (TWENTY_BYTES, TWENTY_SHA256.into()));
        }
        _ => return Err(invalid("Invalid previous catalog")),
    }
    verify_inventory(m, expected)
}
fn verify_inventory(m: &Manifest, mut expected: BTreeMap<&str, (u64, String)>) -> io::Result<()> {
    let mut total = 0;
    for f in &m.files {
        let item = expected.remove(f.path.as_str());
        let (len, digest) = item.ok_or_else(|| invalid("Invalid release path or duplicate"))?;
        let valid = f.bytes != 0 && f.bytes == len && f.sha256 == digest;
        require(valid, "Unapproved release asset digest")?;
        total += f.bytes;
    }
    require(expected.is_empty(), "Missing release asset or notice")?;
    let valid = total == m.expanded_bytes && total <= LIMIT;
    require(valid, "Expanded asset budget exceeded")
}
pub(super) fn legacy_budget(m: &Manifest) -> io::Result<()> {
    let mut seen = BTreeSet::new();
    let (mut total, mut core, mut packs) = (0, 0, 0);
    let count = m.files.len();
    require((1..=2048).contains(&count), "Invalid inventory length")?;
    for file in &m.files {
        let valid = legacy_allow(&file.path) && seen.insert(file.path.to_ascii_lowercase());
        require(valid, "Invalid release path or duplicate")?;
        let oversized = file.path.ends_with(".json") && file.bytes > 30 * 1024;
        let size_ok = !oversized && (1..=LIMIT).contains(&file.bytes);
        require(size_ok, "Individual asset limit")?;
        total += file.bytes;
        if file.path.starts_with("packs/") {
            packs += file.bytes
        }
        if file.path.starts_with("registry/core/shared/") && !file.path.contains("/icons/") {
            core += file.bytes
        }
    }
    let valid =
        total == m.expanded_bytes && total <= LIMIT && core < 1_500_000 && packs <= 1_500_000;
    require(valid, "Expanded asset budget exceeded")?;
    let required = "third_party_notices.md registry/core/shared/tokens/typography.json
        registry/core/shared/icons/licenses/heroicons.txt registry/core/shared/icons/licenses/tabler.txt
        registry/core/shared/icons/licenses/ph.txt registry/core/shared/icons/licenses/lucide.txt";
    let complete = required.split_whitespace().all(|file| seen.contains(file));
    require(complete, "Missing required release asset or notice")
}
