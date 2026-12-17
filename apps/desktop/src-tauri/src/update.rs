use crate::{
    diagnostics::{no_args, record},
    picker,
};
use serde_json::{Value, json};
use std::{path::PathBuf, time::Instant};
use ui_manager_core::{storage, update};

fn decode(text: &str) -> Option<Vec<u8>> {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let body = text.trim_end_matches('=');
    if !text.len().is_multiple_of(4) || text.len() - body.len() > 2 {
        return None;
    }
    let (mut bits, mut count) = (0u16, 0);
    let mut bytes = Vec::new();
    for byte in body.bytes() {
        bits = (bits << 6) | ALPHABET.iter().position(|b| *b == byte)? as u16;
        count += 6;
        if count >= 8 {
            count -= 8;
            bytes.push((bits >> count) as u8);
        }
    }
    (bits & ((1 << count) - 1) == 0).then_some(bytes)
}

fn fingerprint(config: &Value) -> Option<String> {
    let key = config["pubkey"].as_str()?;
    let text = String::from_utf8(decode(key)?).ok()?;
    let mut lines = text.lines();
    lines.next()?.strip_prefix("untrusted comment: ")?;
    let packet = decode(lines.next()?)?;
    if lines.next().is_some() || packet.len() != 42 || !packet.starts_with(b"Ed") {
        return None;
    }
    Some(storage::hash(key.as_bytes())[..12].to_ascii_uppercase())
}

fn endpoint(value: &Value) -> bool {
    let Ok(url) = tauri::Url::parse(value.as_str().unwrap_or_default()) else {
        return false;
    };
    let Some(host) = url.domain() else {
        return false;
    };
    let domain = host.strip_suffix('.').unwrap_or(host);
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && domain.contains('.')
        && domain.split('.').all(|label| !label.is_empty())
        && domain != "home.arpa"
        && ![
            ".home.arpa",
            ".localhost",
            ".local",
            ".internal",
            ".lan",
            ".home",
        ]
        .iter()
        .any(|suffix| domain.ends_with(suffix))
}

pub(crate) fn info(config: &Value, home: std::io::Result<PathBuf>) -> Value {
    let key = fingerprint(config);
    let count = config["endpoints"]
        .as_array()
        .filter(|urls| urls.iter().all(endpoint))
        .map_or(0, Vec::len);
    let releases = home
        .and_then(|home| update::status(&home))
        .unwrap_or_else(|_| {
            json!({"unavailable":true,"current":null,"previous":null,"staged":[],
            "rollbackAvailable":false,"cliBackupAvailable":false})
        });
    json!({
        "mode": if key.is_some() && count > 0 { "configured" } else { "offline-only" },
        "pubkeyConfigured": key.is_some(),
        "pubkeyFingerprint": key,
        "endpointsCount": count,
        "requireSignedVersion": config["requireSignedVersion"] == true,
        "offlineRelease": releases
    })
}

pub(crate) fn inspect(folder: Option<PathBuf>) -> Result<Value, &'static str> {
    let Some(path) = folder else {
        return Ok(json!({"cancelled":true}));
    };
    update::inspect_offline(&path).map_err(|_| "INVALID_OFFLINE_RELEASE")
}

#[tauri::command]
pub async fn desktop_update_inspect_offline<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value, &'static str> {
    no_args(&window, &request)?;
    let owner = picker::owner(&window)?;
    let started = Instant::now();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let folder =
            std::thread::spawn(move || picker::select(owner, picker::Pick::OfflineRelease))
                .join()
                .map_err(|_| "DIALOG_UNAVAILABLE")??;
        inspect(folder)
    })
    .await
    .map_err(|_| "OPERATION_FAILED")?;
    record("desktop_update_inspect_offline", result.is_ok(), started);
    result
}
