//! Strict regular-file-only USTAR dialect emitted by tools/packager.
use super::{FileSpec, Manifest, capped};
use crate::storage::{hash, invalid};
use flate2::bufread::GzDecoder;
use std::{
    collections::BTreeSet,
    fs,
    io::{self, Read, Write},
    path::Path,
};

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
// Only installed, previously signed releases may use the old schema. No
// extraction, CLI replacement or activation ever admits these retired paths.
fn legacy_allow(path: &str) -> bool {
    if path.len() >= 100 || !path.split('/').all(segment) {
        return false;
    }
    if matches!(path, "THIRD_PARTY_NOTICES.md" | "gallery/index.html") {
        return true;
    }
    if let Some(path) = path.strip_prefix("registry/core/shared/") {
        if let Some(name) = path.strip_prefix("icons/licenses/") {
            return matches!(
                name,
                "lucide.txt" | "ph.txt" | "tabler.txt" | "heroicons.txt"
            );
        }
        if let Some(file) = path.strip_prefix("motions/recipes/") {
            return !file.contains('/') && file.ends_with(".motion.json");
        }
        return path.ends_with(".json")
            && path.split_once('/').is_some_and(|(dir, file)| {
                !file.contains('/')
                    && matches!(
                        dir,
                        "palettes"
                            | "motions"
                            | "transitions"
                            | "tokens"
                            | "icons"
                            | "decisions"
                            | "recipes"
                            | "shells"
                            | "components"
                            | "audits"
                    )
            });
    }
    path.starts_with("packs/pack-calm-motion/") && path.ends_with(".json")
}

// The runtime consumes exactly this set. A release with different data must
// ship a matching verifier; a signed manifest alone cannot add source files.
macro_rules! inputs {
    ($($path:literal),+ $(,)?) => {
        &[$(($path,include_bytes!(concat!("../../../../",$path)) as &[u8])),+]
    };
}
const CURRENT: &[(&str, &[u8])] = inputs!(
    "THIRD_PARTY_NOTICES.md",
    "registry/core/shared/runtime/engine.json",
    "registry/core/shared/icons/lucide.index.json",
    "registry/core/shared/icons/tabler.index.json",
    "registry/core/shared/icons/ph.index.json",
    "registry/core/shared/icons/heroicons.index.json",
    "registry/core/shared/icons/licenses/lucide.txt",
    "registry/core/shared/icons/licenses/tabler.txt",
    "registry/core/shared/icons/licenses/ph.txt",
    "registry/core/shared/icons/licenses/heroicons.txt",
    "packages/design-knowledge/NOTICE.md",
    "packages/design-knowledge/extended.json",
    "packages/design-knowledge/extensions/ui-ux-pro-max/LICENSE.txt",
    "packages/design-knowledge/extensions/ui-ux-pro-max/NOTICE.md",
    "packages/design-knowledge/extensions/modern-web-guidance/LICENSE.txt",
    "packages/design-knowledge/extensions/modern-web-guidance/NOTICE.md",
    "packages/design-knowledge/extensions/meta-astryx/LICENSE.txt",
    "packages/design-knowledge/extensions/meta-astryx/NOTICE.md",
    "packages/design-knowledge/extensions/stitch-skills/LICENSE.txt",
    "packages/design-knowledge/extensions/stitch-skills/NOTICE.md",
    "packages/design-knowledge/extensions/unslop/LICENSE.txt",
    "packages/design-knowledge/extensions/unslop/NOTICE.md",
    "packages/design-knowledge/extensions/ui-polish/LICENSE.txt",
    "packages/design-knowledge/extensions/ui-polish/NOTICE.md",
    "packages/design-knowledge/extensions/apple-design-skill/LICENSE.txt",
    "packages/design-knowledge/extensions/apple-design-skill/NOTICE.md",
    "packages/design-knowledge/extensions/apple-design-skill/UPSTREAM-NOTICE.txt",
    "packages/design-knowledge/extensions/kubai-icons-vue/LICENSE.txt",
    "packages/design-knowledge/extensions/kubai-icons-vue/NOTICE.md",
    "packages/design-knowledge/extensions/reka-ui/LICENSE.txt",
    "packages/design-knowledge/extensions/reka-ui/NOTICE.md",
    "packages/design-knowledge/extensions/motion-v/LICENSE.txt",
    "packages/design-knowledge/extensions/motion-v/NOTICE.md",
    "packages/design-knowledge/extensions/uiverse-galaxy/LICENSE.txt",
    "packages/design-knowledge/extensions/uiverse-galaxy/NOTICE.md",
    "packages/design-knowledge/extensions/ui-moments/LICENSE.txt",
    "packages/design-knowledge/extensions/ui-moments/NOTICE.md",
    "packages/design-knowledge/extensions/animation-handbook/LICENSE.txt",
    "packages/design-knowledge/extensions/animation-handbook/NOTICE.md",
    "packages/design-knowledge/extensions/sakuga-vfx/LICENSE.txt",
    "packages/design-knowledge/extensions/sakuga-vfx/NOTICE.md",
    "packages/design-knowledge/extensions/pixelfx/LICENSE.txt",
    "packages/design-knowledge/extensions/pixelfx/NOTICE.md",
    "packages/design-knowledge/extensions/pixelfx/UPSTREAM-NOTICE.txt",
    "packages/design-knowledge/extensions/bilal-liquid-glass/LICENSE.txt",
    "packages/design-knowledge/extensions/bilal-liquid-glass/NOTICE.md",
    "packages/design-knowledge/extensions/glisse/LICENSE.txt",
    "packages/design-knowledge/extensions/glisse/NOTICE.md",
    "packages/design-knowledge/extensions/scrolltide-skill/LICENSE.txt",
    "packages/design-knowledge/extensions/scrolltide-skill/NOTICE.md",
    "packages/design-knowledge/extensions/lucian-uxui/LICENSE.txt",
    "packages/design-knowledge/extensions/lucian-uxui/NOTICE.md",
    "packages/design-knowledge/licenses/ui-ux-pro-max.txt",
    "packages/design-knowledge/licenses/modern-web-guidance.txt",
);
fn allow(path: &str) -> bool {
    CURRENT.iter().any(|(p, _)| path == *p)
}

pub fn budget(m: &Manifest) -> io::Result<()> {
    let mut seen = BTreeSet::new();
    let mut total = 0;
    for file in &m.files {
        if !allow(&file.path) || !seen.insert(&file.path) {
            return Err(invalid("Invalid release path or duplicate"));
        }
        let (_, expected) = CURRENT
            .iter()
            .find(|(path, _)| *path == file.path)
            .ok_or_else(|| invalid("Invalid release path"))?;
        if file.bytes == 0 || file.bytes != expected.len() as u64 || file.sha256 != hash(expected) {
            return Err(invalid("Unapproved release asset digest"));
        }
        total += file.bytes;
    }
    if seen.len() != CURRENT.len() {
        return Err(invalid("Missing required release asset or notice"));
    }
    if total != m.expanded_bytes || total > LIMIT {
        return Err(invalid("Expanded asset budget exceeded"));
    }
    Ok(())
}
// Never embed the retired two-source catalog. Its approved hashes are only
// eligible as the *previous* already-installed release, never as new inputs.
fn previous_catalog_budget(m: &Manifest) -> io::Result<()> {
    let mut expected: BTreeSet<_> = CURRENT
        .iter()
        .map(|(name, _)| *name)
        .filter(|name| {
            !name.starts_with("packages/design-knowledge/extensions/")
                && *name != "packages/design-knowledge/extended.json"
        })
        .collect();
    let catalog = "packages/design-knowledge/catalog.json";
    expected.insert(catalog);
    let mut total = 0;
    for file in &m.files {
        if !expected.remove(file.path.as_str()) {
            return Err(invalid("Unexpected previous asset"));
        }
        let valid = if file.path == catalog {
            matches!(
                (file.bytes, file.sha256.as_str()),
                (
                    155341,
                    "55c2507941184387db385ac2248fd521f5bd0e062ef25693c1efbf58f40d9a73"
                ) | (
                    152941,
                    "49190fde2101f26777b3414d312db1aad1d4d385fa0272d8c491efdd42048eef"
                )
            )
        } else {
            CURRENT.iter().any(|(path, bytes)| {
                *path == file.path && file.bytes == bytes.len() as u64 && file.sha256 == hash(bytes)
            })
        };
        if !valid {
            return Err(invalid("Unexpected previous asset digest"));
        }
        total += file.bytes;
    }
    if !expected.is_empty() || total != m.expanded_bytes || total > LIMIT {
        return Err(invalid("Invalid previous asset inventory"));
    }
    Ok(())
}
fn legacy_budget(m: &Manifest) -> io::Result<()> {
    let mut seen = BTreeSet::new();
    let (mut total, mut core, mut packs) = (0, 0, 0);
    if m.files.is_empty() || m.files.len() > 2048 {
        return Err(invalid("Invalid inventory length"));
    }
    for file in &m.files {
        if !legacy_allow(&file.path) || !seen.insert(file.path.to_ascii_lowercase()) {
            return Err(invalid("Invalid release path or duplicate"));
        }
        if file.bytes == 0
            || file.bytes > LIMIT
            || (file.path.ends_with(".json") && file.bytes > 30 * 1024)
        {
            return Err(invalid("Individual asset limit"));
        }
        total += file.bytes;
        if file.path.starts_with("packs/") {
            packs += file.bytes
        }
        if file.path.starts_with("registry/core/shared/") && !file.path.contains("/icons/") {
            core += file.bytes
        }
    }
    if total != m.expanded_bytes || total > LIMIT || core >= 1_500_000 || packs > 1_500_000 {
        return Err(invalid("Expanded asset budget exceeded"));
    }
    for file in [
        "THIRD_PARTY_NOTICES.md",
        "registry/core/shared/tokens/typography.json",
        "registry/core/shared/icons/licenses/heroicons.txt",
        "registry/core/shared/icons/licenses/tabler.txt",
        "registry/core/shared/icons/licenses/ph.txt",
        "registry/core/shared/icons/licenses/lucide.txt",
    ] {
        if !seen.contains(&file.to_ascii_lowercase()) {
            return Err(invalid("Missing required release asset or notice"));
        }
    }
    Ok(())
}
fn octal(bytes: &[u8]) -> io::Result<u64> {
    let bytes = std::str::from_utf8(bytes).map_err(|_| invalid("Invalid archive number"))?;
    u64::from_str_radix(bytes.trim_end_matches(['\0', ' ']), 8)
        .map_err(|_| invalid("Invalid archive number"))
}
fn header(bytes: &[u8; 512], spec: &FileSpec) -> io::Result<()> {
    let checksum = bytes
        .iter()
        .enumerate()
        .map(|(i, &b)| {
            if (148..156).contains(&i) {
                32
            } else {
                u64::from(b)
            }
        })
        .sum::<u64>();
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
        if hash(&data) != spec.sha256 {
            return Err(invalid("Asset digest mismatch"));
        }
        let pad = (512 - data.len() % 512) % 512;
        decoder.read_exact(&mut block[..pad])?;
        if block[..pad].iter().any(|&n| n != 0) {
            return Err(invalid("Non-zero archive padding"));
        }
        let file = root.join(&spec.path);
        fs::create_dir_all(file.parent().unwrap())?;
        let mut output = fs::File::create_new(file)?;
        output.write_all(&data)?;
        output.sync_all()?;
    }
    let mut end = [0u8; 1024];
    decoder.read_exact(&mut end)?;
    if end.iter().any(|&n| n != 0)
        || decoder.read(&mut block)? != 0
        || !decoder.into_inner().is_empty()
    {
        return Err(invalid("Unexpected trailing archive data"));
    }
    Ok(())
}
fn scan(root: &Path, dir: &Path, files: &mut BTreeSet<String>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        crate::storage::check_path(&path)?;
        if path.is_dir() {
            scan(root, &path, files)?
        } else {
            files.insert(
                path.strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/"),
            );
        }
    }
    Ok(())
}
fn verify_files(root: &Path, m: &Manifest) -> io::Result<()> {
    let mut actual = BTreeSet::new();
    scan(root, root, &mut actual)?;
    for spec in &m.files {
        if !actual.remove(&spec.path)
            || hash(&capped(&root.join(&spec.path), spec.bytes)?) != spec.sha256
        {
            return Err(invalid("Installed asset mismatch"));
        }
    }
    for meta in ["manifest.sig", "manifest.json"] {
        actual.remove(meta);
    }
    if !actual.is_empty() {
        return Err(invalid("Unlisted release file"));
    }
    Ok(())
}
pub(super) fn verify_previous(root: &Path, m: &Manifest) -> io::Result<()> {
    if m.files.iter().any(|spec| spec.path == "gallery/index.html") {
        legacy_budget(m)?;
        return verify_files(root, m);
    }
    if m.files
        .iter()
        .any(|spec| spec.path == "packages/design-knowledge/catalog.json")
    {
        previous_catalog_budget(m)?;
        return verify_files(root, m);
    }
    verify(root, m)
}
pub fn verify(root: &Path, m: &Manifest) -> io::Result<()> {
    budget(m)?;
    verify_files(root, m)?;
    let assets = crate::registry::load(&root.join("registry/core/shared")).map_err(invalid)?;
    let mut index = crate::search::SearchIndex::memory(&assets).map_err(invalid)?;
    index.refresh(&assets).map_err(invalid)?;
    if index
        .query("搜索", Some("icon"), 1)
        .map_err(invalid)?
        .is_empty()
    {
        return Err(invalid("Index preflight failed"));
    }
    for asset in &assets {
        let origins = asset["provenance"]
            .as_array()
            .filter(|items| !items.is_empty())
            .ok_or_else(|| invalid("Missing attribution"))?;
        for origin in origins {
            if origin["sourceId"] != "original"
                && (!origin["license"].is_string() || !origin["author"].is_string())
            {
                return Err(invalid("Missing source license"));
            }
        }
        if asset["kind"] == "icon" && asset["prefix"] != "demo" {
            let license = asset["source"]["licensePath"]
                .as_str()
                .ok_or_else(|| invalid("Missing icon notice"))?;
            if !m
                .files
                .iter()
                .any(|f| f.path == license && f.sha256 == asset["source"]["licenseSha256"])
            {
                return Err(invalid("License checksum mismatch"));
            }
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_public_release_paths() {
        assert!(allow("registry/core/shared/runtime/engine.json"));
        assert!(allow("packages/design-knowledge/extended.json"));
        assert!(allow(
            "packages/design-knowledge/extensions/pixelfx/UPSTREAM-NOTICE.txt"
        ));
        for p in [
            "../current.json",
            "gallery/index.html",
            "registry/core/shared/decisions/retired.decision.json",
            "registry/core/shared/recipes/landing-page.recipe.json",
            "packages/design-knowledge/evidence.json",
            "packages/design-knowledge/extended-evidence.json",
            "packages/design-knowledge/extensions/pixelfx/manifest.json",
            "packages/design-knowledge/catalog.json",
            "gallery/../private",
            "C:/users/a",
            "registry/core/shared/icons/aux.json",
            "registry/core/shared/icons/secret.key",
            "registry/core/shared/tokens/a.json:meta",
            "user-registry/abc.json",
            "packs/pack-calm-motion/../../payload.json",
            "gallery/index.js",
            "plan-v35/notes.md",
            "node_modules/x",
        ] {
            assert!(!allow(p), "{p}");
        }
    }
}
