use super::super::{active, registry_at, rollback, signed};
use super::fixture::*;
use super::inventory::{CURRENT, ENGINE, EXTENDED, NOTICE, PREVIOUS_NOTICES, check_inventory};
use super::{budget, verify, verify_previous, verify_readable};
use serde_json::json;
use std::fs;

#[test]
fn inspection_checks_files_and_separates_trust_from_completeness() {
    use super::super::{inspect_offline, status::inspect};
    let f = Fixture::new();
    let prev = f.install(&current());
    f.upgrade().unwrap();
    let available = || super::super::status(f.home()).unwrap()["rollbackAvailable"] == true;
    assert!(available());
    let (sig, alt) = (prev.join("manifest.sig"), prev.join("manifest.json.sig"));
    fs::rename(&sig, &alt).unwrap();
    assert!(!available());
    fs::rename(alt, sig).unwrap();
    fs::remove_file(prev.join(ENGINE)).unwrap();
    assert!(!available());
    let dir = f.home().join("offline");
    let summary = json!({"version":NEW, "channel":"stable", "artifactCount":4,
        "filesComplete":true, "signatureStatus":"no-trust-root"});
    assert_eq!(inspect_offline(&dir).unwrap(), summary);
    fs::rename(dir.join("manifest.sig"), dir.join("manifest.json.sig")).unwrap();
    assert_eq!(inspect_offline(&dir).unwrap(), summary);
    let checked = |key| inspect(&dir, Some(key)).unwrap()["signatureStatus"].clone();
    assert_eq!(checked(&f.key), "verified");
    assert_eq!(checked(&[0; 32]), "invalid");
    let path = dir.join("manifest.json");
    let raw = fs::read(&path).unwrap();
    let mut data: serde_json::Value = serde_json::from_slice(&raw).unwrap();
    data["artifacts"][0]["file"] = json!("../escape");
    fs::write(&path, data.to_string()).unwrap();
    assert!(inspect_offline(&dir).is_err());
    fs::write(&path, raw).unwrap();
    fs::write(dir.join("ui-manager.exe"), [9]).unwrap();
    assert!(inspect_offline(&dir).is_err());
    fs::remove_file(dir.join("ui-manager.exe")).unwrap();
    assert!(inspect_offline(&dir).is_err());
}

#[test]
fn signed_unmapped_catalog_is_readable_only_with_its_own_inventory() {
    let mut files = unmapped();
    assert_eq!(files.len(), 56);
    let f = Fixture::new();
    let dir = f.install(&files);
    let manifest = signed(&dir, &f.key).unwrap().0;
    assert!(budget(&manifest).is_err());
    assert!(verify(&dir, &manifest).is_err());
    verify_readable(&dir, &manifest).unwrap();
    assert_eq!(f.upgrade().unwrap()["current"], NEW);
    assert_eq!(f.locked().unwrap().unwrap().1, OLD);
    assert_eq!(rollback(f.home(), &f.key).unwrap()["current"], OLD);
    assert_eq!(rollback(f.home(), &f.key).unwrap()["current"], NEW);
    fs::write(dir.join(ENGINE), &current()[ENGINE]).unwrap();
    f.assert_unreadable();
    let path = crate::registry::PREVIOUS_ICONS[0].0;
    files.insert(path, twenty().remove(path).unwrap());
    reject_mixed(&files);
}
#[test]
fn current_release_requires_lf_notices() {
    let mut files = current();
    let lf = std::str::from_utf8(&files[NOTICE]).unwrap();
    assert!(!lf.contains('\r'));
    files.insert(NOTICE, lf.replace('\n', "\r\n").into_bytes());
    let f = Fixture::new();
    let dir = f.install(&files);
    let manifest = signed(&dir, &f.key).unwrap().0;
    assert!(budget(&manifest).is_err());
    assert!(verify(&dir, &manifest).is_err());
    assert!(verify_readable(&dir, &manifest).is_err());
    assert!(f.apply_package(&files).is_err());
}

#[test]
fn signed_twenty_source_release_with_previous_icons_is_readable_only() {
    let files = twenty();
    let f = Fixture::new();
    let dir = f.install(&files);
    let manifest = signed(&dir, &f.key).unwrap().0;
    assert!(budget(&manifest).is_err());
    f.upgrade().unwrap();
    let (registry, _) = f.locked().unwrap().unwrap();
    let assets = crate::registry::load(&registry).unwrap();
    let mut project = crate::registry::orders();
    project["target"] = json!("html");
    for page in project["pages"].as_array_mut().unwrap() {
        page["view"] = json!(page["view"].as_str().unwrap().replace(".vue", ".html"));
    }
    crate::target_html::compile(&project, &assets).unwrap();
    assert_eq!(rollback(f.home(), &f.key).unwrap()["current"], OLD);
}

#[test]
fn mixed_icon_generations_are_rejected() {
    let mut old = previous();
    let mut new = current();
    let path = crate::registry::PREVIOUS_ICONS[0].0;
    std::mem::swap(old.get_mut(path).unwrap(), new.get_mut(path).unwrap());
    reject_mixed(&old);
    reject_mixed(&new);
}

#[test]
fn signed_catalogs_support_upgrade_lock_and_rollback() {
    for files in [previous(), twenty()] {
        check_upgrade(&files);
    }
}

fn check_upgrade(original: &Files) {
    let [lf, crlf] = notices();
    for (notice, replacement) in [(&lf, &crlf), (&crlf, &lf)] {
        let f = Fixture::new();
        let mut files = original.clone();
        files.insert(NOTICE, notice.clone());
        let dir = f.install(&files);
        let manifest = signed(&dir, &f.key).unwrap().0;
        assert!(budget(&manifest).is_err());
        assert!(verify(&dir, &manifest).is_err());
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
fn signed_catalogs_reject_mixed_release_assets() {
    for files in [previous(), twenty()] {
        for path in [
            NOTICE,
            EXTENDED,
            "packages/design-knowledge/extensions/uiverse-galaxy/NOTICE.md",
        ] {
            let mut old = files.clone();
            let mut new = current();
            std::mem::swap(old.get_mut(path).unwrap(), new.get_mut(path).unwrap());
            reject_mixed(&old);
            reject_mixed(&new);
        }
        let mut old = files;
        let mut new = current();
        for (path, _, _) in crate::registry::PREVIOUS_ICONS {
            std::mem::swap(old.get_mut(path).unwrap(), new.get_mut(path).unwrap());
        }
        reject_mixed(&old);
        reject_mixed(&new);
        std::mem::swap(old.get_mut(NOTICE).unwrap(), new.get_mut(NOTICE).unwrap());
        reject_mixed(&old);
        reject_mixed(&new);
    }
}

#[test]
fn signed_old_packages_are_not_install_targets() {
    for files in [previous(), twenty(), unmapped()] {
        let f = Fixture::new();
        fs::create_dir(f.home().join("releases")).unwrap();
        let error = f.apply_package(&files).unwrap_err();
        assert_eq!(error.to_string(), "Unapproved release asset digest");
        assert!(active(f.home()).unwrap().is_null());
        assert!(!f.home().join("releases").join(NEW).exists());
    }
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
    let [(lf, lf_hash), (crlf, crlf_hash)] = PREVIOUS_NOTICES;
    for (size, digest) in [(crlf, lf_hash), (lf, crlf_hash), (lf + 1, lf_hash)] {
        let files = &mut manifest.files;
        let spec = files.iter_mut().find(|v| v.path == NOTICE).unwrap();
        manifest.expanded_bytes = manifest.expanded_bytes - spec.bytes + size;
        spec.bytes = size;
        spec.sha256 = digest.to_owned();
        let extended = manifest.files.iter().find(|f| f.path == EXTENDED);
        assert!(check_inventory(&manifest, extended).is_err());
    }
}

#[test]
fn signed_mixed_inventories_and_changed_assets_are_rejected() {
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
fn historical_engines_and_catalogs_cannot_be_mixed() {
    reject_mixed(&engine_030());
    for mut old in [previous(), twenty(), unmapped()] {
        old.insert(ENGINE, current().remove(ENGINE).unwrap());
        reject_mixed(&old);
    }
    for path in [
        NOTICE,
        "packages/design-knowledge/extensions/unslop/NOTICE.md",
    ] {
        let mut files = unmapped();
        files.insert(path, twenty().remove(path).unwrap());
        reject_mixed(&files);
    }
}
