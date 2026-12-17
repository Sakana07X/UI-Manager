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

fn feed_config() -> Value {
    let packet = B64.encode([b"Ed".as_slice(), &[1; 40]].concat());
    let key = B64.encode(format!("untrusted comment: temporary\n{packet}\n"));
    json!({"pubkey":key,"requireSignedVersion":true,
        "endpoints":["https://example.invalid/latest.json"]})
}

#[test]
fn only_a_public_key_and_https_endpoint_enable_the_feed() {
    use sha2::{Digest, Sha256};
    let mut config = feed_config();
    let payload = diagnostics::status_payload("0.1.0".into(), None, false, Value::Null, &config);
    assert_eq!(payload["updates"], "unconfigured");
    let data = &payload["updateInfo"];
    assert_eq!(data["mode"], "configured");
    assert_eq!(
        data["pubkeyFingerprint"],
        Sha256::digest(config["pubkey"].as_str().unwrap())[..6]
            .iter()
            .map(|b| format!("{b:02X}"))
            .collect::<String>()
    );
    assert_eq!(data["endpointsCount"], 1);
    assert_eq!(data["requireSignedVersion"], true);
    assert!(!data.to_string().contains("example.invalid"));
    config["pubkey"] = json!("invalid");
    let data = info(&config, ui_manager_core::storage::home());
    assert_eq!(data["mode"], "offline-only");
    assert!(data["pubkeyFingerprint"].is_null());
}

#[test]
fn unsafe_endpoints_are_rejected_without_creating_data() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path().join("absent");
    let mut config = feed_config();
    config["endpoints"] = json!([]);
    assert_eq!(info(&config, Ok(home.clone()))["mode"], "offline-only");
    for url in [
        "https://127.0.0.1/a",
        "http://example.invalid/a",
        "https://example.invalid:8443/a",
        "https://home.arpa/a",
        "https://x.home.arpa/a",
        "https://x.internal/a",
        "https://x.lan/a",
        "https://x.home/a",
        "https://x.local/a",
        "https://x.localhost/a",
    ] {
        config["endpoints"] = json!([url]);
        let data = info(&config, Ok(home.clone()));
        assert_eq!(data["mode"], "offline-only", "{url}");
        assert_eq!(data["endpointsCount"], 0, "{url}");
        assert!(!home.exists());
    }
}

#[test]
fn corrupted_local_state_is_unavailable_without_path_disclosure() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("current.json");
    fs::write(&path, "{").unwrap();
    let data = info(&Value::Null, Ok(temp.path().into()));
    assert_eq!(data["offlineRelease"]["unavailable"], true);
    assert!(!data.to_string().contains("current.json"));
    assert_eq!(fs::read_to_string(path).unwrap(), "{");
}
