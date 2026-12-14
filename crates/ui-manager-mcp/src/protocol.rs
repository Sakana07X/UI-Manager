use crate::{tools, workspace::Roots};
use serde_json::{Value, json};

const VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

#[derive(Default)]
pub struct Session {
    pub version: Option<&'static str>,
    ready: bool,
}

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}

impl Session {
    pub fn accept(&mut self, bytes: &[u8], roots: &Roots) -> Option<Value> {
        match serde_json::from_slice(bytes) {
            Ok(message) => self.handle(message, roots),
            Err(_) => Some(error(&Value::Null, -32700, "Parse error")),
        }
    }

    pub fn handle(&mut self, message: Value, roots: &Roots) -> Option<Value> {
        let id = &message["id"];
        let method = message["method"].as_str();
        let params = &message["params"];
        if message["jsonrpc"] != "2.0"
            || method.is_none()
            || (message.get("id").is_some() && !(id.is_string() || id.is_i64() || id.is_u64()))
        {
            return Some(error(&Value::Null, -32600, "Invalid request"));
        }
        if message.get("id").is_none() {
            if method == Some("notifications/initialized")
                && self.version.is_some()
                && (message.get("params").is_none() || params.is_object())
            {
                self.ready = true
            }
            return None;
        }
        if message.get("params").is_some() && !params.is_object() {
            return Some(error(id, -32602, "Expected parameter object"));
        }
        let result = match method? {
            "ping" => json!({}),
            "initialize" if self.version.is_none() => {
                let Some(requested) = params["protocolVersion"].as_str() else {
                    return Some(error(id, -32602, "Missing protocolVersion"));
                };
                if !params["capabilities"].is_object()
                    || !params["clientInfo"]["name"].is_string()
                    || !params["clientInfo"]["version"].is_string()
                {
                    return Some(error(
                        id,
                        -32602,
                        "Missing client capabilities or identification",
                    ));
                }
                let version = VERSIONS
                    .iter()
                    .copied()
                    .find(|v| *v == requested)
                    .unwrap_or(VERSIONS[0]);
                self.version = Some(version);
                json!({"protocolVersion":version, "serverInfo":{"name":"ui-manager","version":env!("CARGO_PKG_VERSION")}, "capabilities":{"tools":{"listChanged":false}}})
            }
            "initialize" => return Some(error(id, -32600, "Already initialized")),
            _ if !self.ready => return Some(error(id, -32002, "Server not initialized")),
            "tools/list" if params.get("cursor").is_some() => {
                return Some(error(id, -32602, "No additional tool pages"));
            }
            "tools/list" => tools::list(),
            "tools/call" => match tools::call(
                roots,
                params,
                self.version.is_some_and(|v| v >= "2025-06-18"),
            ) {
                Ok(result) => result,
                Err(msg) => return Some(error(id, -32602, msg)),
            },
            _ => return Some(error(id, -32601, "Method not found")),
        };
        Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
    }
}
