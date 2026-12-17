//! Strict regular-file-only USTAR dialect emitted by tools/packager.
#[cfg(test)]
mod fixture;
mod inventory;
#[cfg(test)]
mod tests;
use super::{FileSpec, Manifest, capped};
use crate::storage::{hash, invalid};
use flate2::bufread::GzDecoder;
use inventory::{CATALOG, EXTENDED, NINETEEN_SHA256, check_inventory, legacy_budget, require};
use std::collections::BTreeSet;
use std::io::{self, Read, Write};
use std::{fs, path::Path};
pub fn budget(m: &Manifest) -> io::Result<()> {
    check_inventory(m, None)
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
// Historical catalogs are read-only. New installs still require the current inventory.
pub(super) fn readable_inventory(m: &Manifest) -> io::Result<()> {
    let previous = |f: &&FileSpec| {
        f.path == EXTENDED
            && matches!(
                f.sha256.as_str(),
                NINETEEN_SHA256 | inventory::TWENTY_SHA256 | inventory::UNMAPPED_SHA256
            )
    };
    check_inventory(m, m.files.iter().find(previous))
}
pub(super) fn verify_readable(root: &Path, m: &Manifest) -> io::Result<()> {
    readable_inventory(m)?;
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
