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
pub(super) const CATALOG: &str = "packages/design-knowledge/catalog.json";
pub(super) const EXTENDED: &str = "packages/design-knowledge/extended.json";
pub(super) const NINETEEN_BYTES: u64 = 333771;
pub(super) const NINETEEN_SHA256: &str =
    "9b87f64fe0db65058b7912cebfe75bf7c42178ff8eb142117172106552eaa764";
pub(super) const NOTICE: &str = "THIRD_PARTY_NOTICES.md";
pub(super) const NINETEEN_NOTICES: [(u64, &str); 2] = {
    let lf = "be6f0f04214f139c4b00121e18367a41d22de490698cd90bc587c5476923a0e9";
    let crlf = "e5afab848665dc0cc58f3821c0e12f950406b82c842c8eb17fa08927e005cc7c";
    [(9350, lf), (9515, crlf)]
};
fn nineteen_notice(m: &Manifest) -> io::Result<(u64, String)> {
    let notice = m.files.iter().find(|f| f.path == NOTICE);
    let file = notice.ok_or_else(|| invalid("Missing release notice"))?;
    let pair = NINETEEN_NOTICES.into_iter().find(|p| p.0 == file.bytes);
    let (size, digest) = pair.ok_or_else(|| invalid("Invalid release notice size"))?;
    Ok((size, digest.to_string()))
}
pub(super) fn require(valid: bool, message: &str) -> io::Result<()> {
    valid.then_some(()).ok_or_else(|| invalid(message))
}
// Historical catalog digests only apply to an already signed and installed release.
pub(super) fn check_inventory(m: &Manifest, previous: Option<&FileSpec>) -> io::Result<()> {
    let rows = CURRENT.iter().map(|&(p, b)| (p, (b.len() as u64, hash(b))));
    let mut expected: BTreeMap<_, _> = rows.collect();
    match previous.map(|f| (f.path.as_str(), f.bytes)) {
        Some((CATALOG, size)) => {
            let digest = match size {
                155341 => "55c2507941184387db385ac2248fd521f5bd0e062ef25693c1efbf58f40d9a73",
                152941 => "49190fde2101f26777b3414d312db1aad1d4d385fa0272d8c491efdd42048eef",
                _ => return Err(invalid("Invalid previous catalog size")),
            };
            expected.retain(|p, _| !p.starts_with("packages/design-knowledge/extensions/"));
            expected.remove(EXTENDED);
            expected.insert(CATALOG, (size, digest.into()));
        }
        Some((EXTENDED, NINETEEN_BYTES)) => {
            let prefix = "packages/design-knowledge/extensions/emil-design-skills/";
            expected.retain(|p, _| !p.starts_with(prefix));
            expected.insert(EXTENDED, (NINETEEN_BYTES, NINETEEN_SHA256.into()));
            expected.insert(NOTICE, nineteen_notice(m)?);
        }
        Some(_) => return Err(invalid("Invalid previous catalog")),
        None => {}
    }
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
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_public_release_paths() {
        let allow = |p: &str| CURRENT.iter().any(|(path, _)| *path == p);
        assert!(allow("registry/core/shared/runtime/engine.json"));
        assert!(allow(EXTENDED));
        let ext = "packages/design-knowledge/extensions";
        assert!(allow(&format!("{ext}/pixelfx/UPSTREAM-NOTICE.txt")));
        assert!(allow(&format!("{ext}/emil-design-skills/LICENSE.txt")));
        assert!(allow(&format!("{ext}/emil-design-skills/NOTICE.md")));
        let rejected = "../current.json gallery/index.html registry/core/shared/decisions/retired.decision.json
            registry/core/shared/recipes/landing-page.recipe.json packages/design-knowledge/evidence.json
            packages/design-knowledge/extended-evidence.json packages/design-knowledge/catalog.json
            packages/design-knowledge/extensions/pixelfx/manifest.json gallery/../private Z:/outside
            packages/design-knowledge/extensions/emil-design-skills/manifest.json user-registry/abc.json registry/core/shared/icons/aux.json
            registry/core/shared/icons/secret.key registry/core/shared/tokens/a.json:meta packs/pack-calm-motion/../../payload.json gallery/index.js node_modules/x";
        assert!(!rejected.split_whitespace().any(allow));
    }
}
