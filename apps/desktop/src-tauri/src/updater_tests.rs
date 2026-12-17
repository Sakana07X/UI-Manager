//! Exercise the real Tauri updater against a synthetic, ephemeral Ed25519
//! signature. No server, installation, private key file or production trust root.
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use ring::{
    rand::SystemRandom,
    signature::{Ed25519KeyPair, KeyPair},
};
use serde_json::json;
use tauri_plugin_updater::UpdaterExt;

fn previous_version(version: &str) -> Option<String> {
    let parts: Vec<&str> = version.split('.').collect();
    let invalid = |part: &&str| {
        part.is_empty()
            || !part.bytes().all(|b| b.is_ascii_digit())
            || (part.len() > 1 && part.starts_with('0'))
    };
    if parts.len() != 3 || parts.iter().any(invalid) {
        return None;
    }
    let mut numbers = [0u32; 3];
    for (slot, part) in numbers.iter_mut().zip(&parts) {
        *slot = part.parse().ok()?;
    }
    let [major, minor, patch] = numbers;
    if patch > 0 {
        Some(format!("{major}.{minor}.{}", patch - 1))
    } else if minor > 0 {
        Some(format!("{major}.{}.9", minor - 1))
    } else if major > 0 {
        Some(format!("{}.9.9", major - 1))
    } else {
        None
    }
}

fn version_key(version: &str) -> Option<(u32, u32, u32)> {
    if version.split('.').count() != 3
        || version
            .split('.')
            .any(|part| part.len() > 1 && part.starts_with('0'))
    {
        return None;
    }
    let mut numbers = [0u32; 3];
    for (slot, part) in numbers.iter_mut().zip(version.split('.')) {
        *slot = part.parse().ok()?;
    }
    Some((numbers[0], numbers[1], numbers[2]))
}

#[test]
fn previous_version_is_derived_from_the_release_version() {
    let cases = [
        ("0.1.0", "0.0.9"),
        ("0.1.1", "0.1.0"),
        ("1.0.0", "0.9.9"),
        ("0.2.0", "0.1.9"),
        ("10.20.30", "10.20.29"),
        ("0.0.1", "0.0.0"),
        ("0.1.10", "0.1.9"),
        ("4294967295.0.0", "4294967294.9.9"),
    ];
    for (version, expected) in cases {
        let previous = previous_version(version).unwrap();
        assert_eq!(previous, expected);
        assert!(version_key(&previous).unwrap() < version_key(version).unwrap());
    }
    let invalid = [
        "0.0.0",
        "1.0",
        "v1.0.0",
        "1.0.0.0",
        "",
        "a.b.c",
        "1..0",
        "01.0.0",
        "00.1.0",
        "0.01.0",
        "4294967296.0.0",
        "0.0.9007199254740996",
    ];
    for version in invalid {
        assert_eq!(previous_version(version), None, "{version}");
    }
    let release = env!("CARGO_PKG_VERSION");
    let previous = previous_version(release).unwrap();
    assert!(version_key(&previous).unwrap() < version_key(release).unwrap());
}

#[test]
fn cargo_and_tauri_versions_match() {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    assert_eq!(
        config["version"].as_str().unwrap(),
        env!("CARGO_PKG_VERSION")
    );
    assert_eq!(
        previous_version(config["version"].as_str().unwrap()),
        previous_version(env!("CARGO_PKG_VERSION"))
    );
}

#[test]
fn signed_payload_and_version_are_both_required() {
    let bytes = b"offline update fixture";
    let seed = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
    let key = Ed25519KeyPair::from_pkcs8(seed.as_ref()).unwrap();
    let header = b"Ed12345678";
    let public = B64.encode(format!(
        "untrusted comment: temporary\n{}\n",
        B64.encode([header.as_slice(), key.public_key().as_ref()].concat())
    ));
    let signature = key.sign(bytes);
    let trusted = "timestamp:1\tversion:9.0.0";
    let global = key.sign(&[signature.as_ref(), trusted.as_bytes()].concat());
    let signed = B64.encode(format!(
        "untrusted comment: fixture\n{}\ntrusted comment: {trusted}\n{}\n",
        B64.encode([header.as_slice(), signature.as_ref()].concat()),
        B64.encode(global.as_ref())
    ));
    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({"pubkey":"","requireSignedVersion":true}),
    );
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().pubkey(public).build())
        .build(context)
        .unwrap();
    let updater = app
        .updater_builder()
        .target("windows-x86_64")
        .endpoints(vec!["https://example.invalid/update".parse().unwrap()])
        .unwrap()
        .build()
        .unwrap();
    let candidate = |version: &str| {
        updater
            .restore_update(json!({"version":version,"platforms":{
        "windows-x86_64":{"url":"https://example.invalid/fixture","signature":signed}}}))
            .unwrap()
            .unwrap()
    };
    candidate("9.0.0").verify(bytes).unwrap();
    assert!(candidate("9.0.0").verify(b"changed").is_err());
    assert!(candidate("9.1.0").verify(bytes).is_err());
}

#[test]
#[ignore = "sign the extracted and verified NSIS artifact via tools/windows/build.mjs"]
fn installer_signature() {
    let root = crate::diagnostics::base().unwrap();
    assert!(
        root.file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("windows-stage-")
    );
    let public = std::fs::read_to_string(root.join("update-fixture/key.pub")).unwrap();
    let metadata: serde_json::Value =
        serde_json::from_slice(&std::fs::read(root.join("update-fixture/release.json")).unwrap())
            .unwrap();
    let version = metadata["version"].as_str().unwrap();
    let release = env!("CARGO_PKG_VERSION");
    let previous = previous_version(release).expect("release version has no previous version");
    assert!(version == release || version == previous.as_str());
    assert_ne!(
        version, "0.0.0",
        "fixture version 0.0.0 has no lower package version to upgrade from"
    );
    let mut bytes =
        std::fs::read(root.join(format!("UI-Manager_{version}_x64-setup.exe"))).unwrap();
    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    context.package_info_mut().version = previous_version(version)
        .expect("fixture version has no lower package version")
        .parse()
        .unwrap();
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({"pubkey":"","requireSignedVersion":true}),
    );
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().pubkey(public).build())
        .build(context)
        .unwrap();
    let updater = app
        .updater_builder()
        .target("windows-x86_64")
        .endpoints(vec!["https://example.invalid/update".parse().unwrap()])
        .unwrap()
        .build()
        .unwrap();
    let update = updater.restore_update(metadata.clone()).unwrap().unwrap();
    update.verify(&bytes).unwrap();
    bytes[0] ^= 1;
    assert!(update.verify(&bytes).is_err());
    bytes[0] ^= 1;
    let mut tampered = metadata;
    tampered["version"] = "9.1.0".into();
    assert!(
        updater
            .restore_update(tampered)
            .unwrap()
            .unwrap()
            .verify(&bytes)
            .is_err()
    );
}
