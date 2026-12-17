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
    let config: Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    config["plugins"]["updater"].clone()
}

#[test]
fn signed_release_feed_exposes_only_status() {
    let config = feed_config();
    let url = "https://github.com/Sakana07X/UI-Manager/releases/latest/download/latest.json";
    assert_eq!(config["endpoints"], json!([url]));
    let payload = diagnostics::status_payload("0.1.0".into(), None, false, Value::Null, &config);
    assert_eq!(payload["updates"], "unconfigured");
    let data = &payload["updateInfo"];
    assert_eq!(data["mode"], "configured");
    assert_eq!(data["pubkeyConfigured"], true);
    assert_eq!(data["pubkeyInvalid"], false);
    assert_eq!(data["endpointsCount"], 1);
    assert_eq!(data["requireSignedVersion"], true);
    assert_eq!(data.as_object().unwrap().len(), 6);
    assert!(data["offlineRelease"].is_object());
    assert!(data.get("pubkey").is_none());
    assert!(data.get("pubkeyFingerprint").is_none());
    let serialized = data.to_string();
    assert!(!serialized.contains(config["pubkey"].as_str().unwrap()));
    assert!(!serialized.contains(url));
}

#[test]
fn malformed_keys_warn_but_absent_keys_are_offline_only() {
    let mut config = feed_config();
    config.as_object_mut().unwrap().remove("pubkey");
    let data = info(&config, ui_manager_core::storage::home());
    assert_eq!(data["mode"], "offline-only");
    assert_eq!(data["pubkeyConfigured"], false);
    assert_eq!(data["pubkeyInvalid"], false);
    let packet = B64.encode([0; 42]);
    let wrong_algorithm = B64.encode(format!("untrusted comment: test\n{packet}\n"));
    for key in ["", " ", "invalid", &wrong_algorithm] {
        config["pubkey"] = json!(key);
        let data = info(&config, ui_manager_core::storage::home());
        assert_eq!(data["mode"], "offline-only");
        assert_eq!(data["pubkeyConfigured"], false);
        assert_eq!(data["pubkeyInvalid"], !key.is_empty());
    }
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
