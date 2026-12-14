//! Strict regular-file-only USTAR dialect emitted by tools/packager.
use super::{FileSpec, Manifest, capped};
use crate::storage::{hash, invalid};
use flate2::bufread::GzDecoder;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, Read, Write};
use std::{fs, path::Path};
#[cfg(test)]
mod tests;
pub const LIMIT: u64 = 16 * 1024 * 1024;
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
        (concat!($($part),+), include_bytes!(concat!("../../../../", $($part),+)) as &[u8])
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
const CURRENT: &[(&str, &[u8])] = inputs!(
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
const CATALOG: &str = "packages/design-knowledge/catalog.json";
const EXTENDED: &str = "packages/design-knowledge/extended.json";
const NINETEEN_BYTES: u64 = 333771;
const NINETEEN_SHA256: &str = "9b87f64fe0db65058b7912cebfe75bf7c42178ff8eb142117172106552eaa764";
const NOTICE: &str = "THIRD_PARTY_NOTICES.md";
const NINETEEN_NOTICES: [(u64, &str); 2] = {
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
fn require(valid: bool, message: &str) -> io::Result<()> {
    valid.then_some(()).ok_or_else(|| invalid(message))
}
pub fn budget(m: &Manifest) -> io::Result<()> {
    check_inventory(m, None)
}
// Historical catalog digests only apply to an already signed and installed release.
fn check_inventory(m: &Manifest, previous: Option<&FileSpec>) -> io::Result<()> {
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
fn legacy_budget(m: &Manifest) -> io::Result<()> {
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
fn octal(bytes: &[u8]) -> io::Result<u64> {
    let bytes = std::str::from_utf8(bytes).map_err(|_| invalid("Invalid archive number"))?;
    u64::from_str_radix(bytes.trim_end_matches(['\0', ' ']), 8)
        .map_err(|_| invalid("Invalid archive number"))
}
fn header(bytes: &[u8; 512], spec: &FileSpec) -> io::Result<()> {
    let mut block = *bytes;
    block[148..156].fill(b' ');
    let checksum: u64 = block.iter().copied().map(u64::from).sum();
    let len = spec.path.len();
    if bytes[156] != b'0'
        || bytes[157..257].iter().chain(&bytes[345..]).any(|&n| n != 0)
        || &bytes[257..265] != b"ustar\x0000"
        || octal(&bytes[148..156])? != checksum
        || octal(&bytes[124..136])? != spec.bytes
        || bytes[..len] != *spec.path.as_bytes()
        || bytes[len..100].iter().any(|&n| n != 0)
    {
        return Err(invalid("Invalid USTAR header or unexpected member"));
    }
    Ok(())
}
pub fn extract(bytes: &[u8], m: &Manifest, root: &Path) -> io::Result<()> {
    budget(m)?;
    let mut decoder = GzDecoder::new(bytes);
    let mut block = [0u8; 512];
    for spec in &m.files {
        decoder.read_exact(&mut block)?;
        header(&block, spec)?;
        let mut data = vec![0; spec.bytes as usize];
        decoder.read_exact(&mut data)?;
        require(hash(&data) == spec.sha256, "Asset digest mismatch")?;
        let pad = (512 - data.len() % 512) % 512;
        decoder.read_exact(&mut block[..pad])?;
        let zeros = block[..pad].iter().all(|&n| n == 0);
        require(zeros, "Non-zero archive padding")?;
        let file = root.join(&spec.path);
        fs::create_dir_all(file.parent().unwrap())?;
        let mut output = fs::File::create_new(file)?;
        output.write_all(&data)?;
        output.sync_all()?;
    }
    let mut end = [0u8; 1024];
    decoder.read_exact(&mut end)?;
    let eof = end == [0; 1024] && decoder.read(&mut block)? == 0 && decoder.into_inner().is_empty();
    require(eof, "Unexpected trailing archive data")
}
fn scan(root: &Path, dir: &Path, files: &mut BTreeSet<String>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        crate::storage::check_path(&path)?;
        if path.is_dir() {
            scan(root, &path, files)?
        } else {
            let relative = path.strip_prefix(root).unwrap();
            files.insert(relative.to_string_lossy().replace('\\', "/"));
        }
    }
    Ok(())
}
fn verify_files(root: &Path, m: &Manifest) -> io::Result<()> {
    let mut actual = BTreeSet::new();
    scan(root, root, &mut actual)?;
    for spec in &m.files {
        require(actual.remove(&spec.path), "Installed asset mismatch")?;
        let bytes = capped(&root.join(&spec.path), spec.bytes)?;
        let valid = bytes.len() as u64 == spec.bytes && hash(&bytes) == spec.sha256;
        require(valid, "Installed asset mismatch")?;
    }
    actual.remove("manifest.sig");
    actual.remove("manifest.json");
    require(actual.is_empty(), "Unlisted release file")
}
pub(super) fn verify_previous(root: &Path, m: &Manifest) -> io::Result<()> {
    if m.files.iter().any(|spec| spec.path == "gallery/index.html") {
        legacy_budget(m)?;
    } else if let Some(file) = m.files.iter().find(|f| f.path == CATALOG) {
        check_inventory(m, Some(file))?;
    } else {
        return verify_readable(root, m);
    }
    verify_files(root, m)
}
// Both the current 20-source catalog and the signed 19-source catalog support reads and rollback.
pub(super) fn verify_readable(root: &Path, m: &Manifest) -> io::Result<()> {
    let previous = |f: &&FileSpec| f.path == EXTENDED && f.sha256 == NINETEEN_SHA256;
    check_inventory(m, m.files.iter().find(previous))?;
    preflight(root, m)
}
pub fn verify(root: &Path, m: &Manifest) -> io::Result<()> {
    budget(m)?;
    preflight(root, m)
}
fn preflight(root: &Path, m: &Manifest) -> io::Result<()> {
    verify_files(root, m)?;
    let assets = crate::registry::load(&root.join("registry/core/shared")).map_err(invalid)?;
    let mut index = crate::search::SearchIndex::memory(&assets).map_err(invalid)?;
    index.refresh(&assets).map_err(invalid)?;
    let hits = index.query("搜索", Some("icon"), 1).map_err(invalid)?;
    require(!hits.is_empty(), "Index preflight failed")?;
    assets.iter().try_for_each(|asset| verify_source(asset, m))
}
fn verify_source(asset: &serde_json::Value, m: &Manifest) -> io::Result<()> {
    let rows = asset["provenance"].as_array();
    let origins = rows.ok_or_else(|| invalid("Missing attribution"))?;
    require(!origins.is_empty(), "Missing attribution")?;
    for o in origins {
        let licensed = o["license"].is_string() && o["author"].is_string();
        let original = o["sourceId"] == "original";
        require(original || licensed, "Missing source license")?;
    }
    if asset["kind"] == "icon" && asset["prefix"] != "demo" {
        let src = &asset["source"];
        let path = src["licensePath"].as_str();
        let path = path.ok_or_else(|| invalid("Missing icon notice"))?;
        let same_license = |f: &FileSpec| path == f.path && f.sha256 == src["licenseSha256"];
        let approved = m.files.iter().any(same_license);
        require(approved, "License checksum mismatch")?;
    }
    Ok(())
}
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
