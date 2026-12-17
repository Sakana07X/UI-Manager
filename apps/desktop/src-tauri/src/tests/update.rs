use super::*;
use crate::update::{info, inspect};
use base64::{Engine, engine::general_purpose::STANDARD as B64};
use std::fs;

#[test]
fn inspection_rejects_renderer_input_and_other_windows() {
    let app = mock_builder()
        .invoke_handler(tauri::generate_handler![
            crate::update::desktop_update_inspect_offline
        ])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    for (label, data) in [("main", json!({"path":"private"})), ("second", json!({}))] {
        let window = tauri::WebviewWindowBuilder::new(&app, label, Default::default())
            .build()
            .unwrap();
        let response = get_ipc_response(
            &window,
            InvokeRequest {
                cmd: "desktop_update_inspect_offline".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "http://tauri.localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::Json(data),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            },
        );
        assert!(matches!(response,Err(e) if e=="invalid request"));
    }
}

#[test]
fn cancelled_and_rejected_packages_do_not_expose_paths() {
    assert_eq!(inspect(None).unwrap(), json!({"cancelled":true}));
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let check = || {
        assert_eq!(
            inspect(Some(dir.into())).unwrap_err(),
            "INVALID_OFFLINE_RELEASE"
        )
    };
    check();
    fs::write(dir.join("manifest.json.sig"), [0; 64]).unwrap();
    for data in [
        b"{".to_vec(),
        vec![0; 512 * 1024 + 1],
        br#"{"schemaVersion":2}"#.to_vec(),
    ] {
        fs::write(dir.join("manifest.json"), data).unwrap();
        check();
    }
}

#[test]
fn only_a_public_key_and_https_endpoint_enable_the_feed() {
    use sha2::{Digest, Sha256};
    let packet = B64.encode([b"Ed".as_slice(), &[1; 40]].concat());
    let key = B64.encode(format!("untrusted comment: temporary\n{packet}\n"));
    let mut config = json!({"pubkey":key,"requireSignedVersion":true,
        "endpoints":["https://example.invalid/latest.json"]});
    let data = info(&config);
    assert_eq!(data["mode"], "configured");
    assert_eq!(
        data["pubkeyFingerprint"],
        Sha256::digest(&key)[..6]
            .iter()
            .map(|b| format!("{b:02X}"))
            .collect::<String>()
    );
    assert_eq!(data["endpointsCount"], 1);
    assert_eq!(data["requireSignedVersion"], true);
    assert!(!data.to_string().contains("example.invalid"));
    config["pubkey"] = json!("invalid");
    assert_eq!(info(&config)["mode"], "offline-only");
    assert!(info(&config)["pubkeyFingerprint"].is_null());
    config["pubkey"] = json!(key);
    for endpoints in [
        json!([]),
        json!(["https://127.0.0.1/"]),
        json!(["http://example.invalid/"]),
    ] {
        config["endpoints"] = endpoints;
        assert_eq!(info(&config)["mode"], "offline-only");
    }
}
