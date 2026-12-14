//! Read-only, explicitly paired Vite preview. The app never launches a project.
//! The only request made by this module is a fixed GET on an approved port.
use super::*;
use serde::Serialize;
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, SocketAddrV4, TcpStream},
    time::{Duration, Instant},
};
mod win;

const OFF: &str = "PREVIEW_UNAVAILABLE";
const STATES: [&str; 5] = ["ideal", "loading", "empty", "error", "stress"];
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    project_id: String,
    op: String,
    payload: Value,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pair {
    port: u16,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Open {
    preview_id: String,
    page_id: String,
    viewport: String,
    state: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Access {
    preview_id: String,
}
#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Page {
    id: String,
    states: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Report {
    client: String,
    page_id: String,
    slot: Option<String>,
    seq: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Adapter {
    version: u8,
    project_hash: String,
    brief_hash: String,
    session: String,
    routing: String,
    pages: Vec<Page>,
    selection: Option<Report>,
}

fn nonce() -> Result<String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|_| FAILED)?;
    Ok(format!("{:032x}", u128::from_le_bytes(b)))
}
fn fixed_nonce(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn bytes(port: u16) -> Result<Vec<u8>> {
    if port < 1024 {
        return Err(INVALID);
    }
    let timeout = Duration::from_secs(2);
    let start = Instant::now();
    let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    let mut stream = TcpStream::connect_timeout(&address.into(), timeout).map_err(|_| OFF)?;
    stream.set_write_timeout(Some(timeout)).map_err(|_| OFF)?;
    write!(stream,"GET /__ui-manager/preview HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n").map_err(|_|OFF)?;
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let left = timeout.checked_sub(start.elapsed()).ok_or(OFF)?;
        stream.set_read_timeout(Some(left)).map_err(|_| OFF)?;
        let n = stream.read(&mut chunk).map_err(|_| OFF)?;
        if n == 0 {
            break;
        }
        if buf.len() + n > 65536 + 8192 {
            return Err(OFF);
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    Ok(buf)
}
fn decode(bytes: &[u8]) -> Result<Adapter> {
    let (headers, body) = std::str::from_utf8(bytes)
        .map_err(|_| OFF)?
        .split_once("\r\n\r\n")
        .ok_or(OFF)?;
    if body.len() > 65536 || headers.len() > 8192 {
        return Err(OFF);
    }
    let mut lines = headers.split("\r\n");
    if lines.next() != Some("HTTP/1.1 200 OK") {
        return Err(OFF);
    }
    let (mut len, mut json) = (false, false);
    for line in lines {
        let (key, val) = line.split_once(':').ok_or(OFF)?;
        match key.trim().to_ascii_lowercase().as_str() {
            "content-length" if !len && val.trim() == body.len().to_string() => len = true,
            "content-type" if !json && val.trim() == "application/json" => json = true,
            "content-length" | "content-type" | "content-encoding" | "transfer-encoding"
            | "location" | "set-cookie" => return Err(OFF),
            _ => {}
        }
    }
    if !json || !len {
        return Err(OFF);
    }
    serde_json::from_str(body).map_err(|_| OFF)
}
fn static_path(s: &str) -> bool {
    s.starts_with('/')
        && !s.contains("//")
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'/' | b'-' | b'_'))
}
fn selected(p: &Project, port: u16) -> Result<(Adapter, Value)> {
    p.check(&p.id)?;
    if p.plan.is_some() {
        return Err(STALE);
    }
    let mut canonical = p
        .root
        .to_str()
        .ok_or(STALE)?
        .trim_start_matches(r"\\?\")
        .replace('\\', "/");
    if let Some(drive) = canonical.get_mut(0..1) {
        drive.make_ascii_lowercase()
    }
    let adapter = decode(&bytes(port)?)?;
    let path = p.root.join(".ui-manager.json");
    no_links(&path)?;
    if fs::metadata(&path).map_err(|_| OFF)?.len() > 2_097_152 {
        return Err(OFF);
    }
    let raw = fs::read(&path).map_err(|_| OFF)?;
    let brief: Value = serde_json::from_slice(&raw).map_err(|_| OFF)?;
    if adapter.version != 1
        || !fixed_nonce(&adapter.session)
        || adapter.project_hash != hash(canonical.trim_end_matches('/').as_bytes())
        || adapter.brief_hash != hash(&raw)
        || !matches!(adapter.routing.as_str(), "history" | "hash")
        || adapter.pages.is_empty()
    {
        return Err(OFF);
    }
    let mut ids = std::collections::BTreeSet::new();
    for page in &adapter.pages {
        let local = page_info(&brief, &page.id)?;
        if !ids.insert(&page.id)
            || local["bindingPending"] == true
            || !static_path(local["route"].as_str().ok_or(OFF)?)
            || (!page.states.is_empty() && brief["dataPreviewMode"] != "dev-fixture")
            || page.states.len() > 5
            || page.states.iter().any(|s| !STATES.contains(&s.as_str()))
        {
            return Err(OFF);
        }
    }
    Ok((adapter, brief))
}
fn page_info<'a>(brief: &'a Value, id: &str) -> Result<&'a Value> {
    brief["pages"]
        .as_array()
        .and_then(|pages| pages.iter().find(|p| p["id"] == id))
        .ok_or(OFF)
}
fn known(page: &Value, slot: &str) -> bool {
    page["regions"]
        .as_object()
        .into_iter()
        .flat_map(|map| map.values())
        .flat_map(|v| v.as_array())
        .flatten()
        .flat_map(|row| row["blocks"].as_array())
        .flatten()
        .chain(page["overlays"].as_array().into_iter().flatten())
        .any(|block| block["id"] == slot)
}
struct Live {
    panel: win::Panel,
    client: String,
    page: String,
}
struct Session {
    project: String,
    id: String,
    port: u16,
    pair: Adapter,
    live: Option<Live>,
}
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

pub(crate) fn disconnect() {
    if let Ok(mut current) = SESSION.lock() {
        current.take();
    }
}
impl Session {
    fn refresh(&self, p: &Project, id: &str) -> Result<(Value, Option<Report>)> {
        if self.project != p.id || self.id != id {
            return Err(STALE);
        }
        let (fresh, brief) = selected(p, self.port)?;
        if fresh.session != self.pair.session
            || fresh.brief_hash != self.pair.brief_hash
            || fresh.pages != self.pair.pages
            || fresh.routing != self.pair.routing
        {
            return Err(OFF);
        }
        Ok((brief, fresh.selection))
    }
    fn open(&mut self, p: &Project, args: Open) -> Result<Value> {
        let (brief, _) = self.refresh(p, &args.preview_id)?;
        let page = self
            .pair
            .pages
            .iter()
            .find(|v| v.id == args.page_id)
            .ok_or(INVALID)?;
        let route = page_info(&brief, &page.id)?["route"].as_str().ok_or(OFF)?;
        let (width, height) = match args.viewport.as_str() {
            "phone" => (390, 740),
            "tablet" => (768, 820),
            "desktop" => (1200, 800),
            _ => return Err(INVALID),
        };
        let client = nonce()?;
        let mut query = format!("?ui-preview-client={client}");
        if let Some(state) = args.state {
            if !page.states.contains(&state) {
                return Err(INVALID);
            }
            query.push_str("&ui-preview=");
            query.push_str(&state);
        }
        let origin = format!("http://127.0.0.1:{}", self.port);
        let url = if self.pair.routing == "hash" {
            format!("{origin}/{query}#{route}")
        } else {
            format!("{origin}{route}{query}")
        };
        self.live.take();
        let panel = win::Panel::spawn(&p.home, &url, &origin, width, height)?;
        self.live = Some(Live {
            panel,
            client,
            page: args.page_id.clone(),
        });
        Ok(json!({"status":"opening","pageId":args.page_id,"selection":null}))
    }
    fn read(&self, p: &Project, id: &str) -> Result<Value> {
        let (brief, report) = self.refresh(p, id)?;
        let live = self.live.as_ref().ok_or(STALE)?;
        let status = live.panel.status();
        let mut value = json!({"status":status,"pageId":live.page,"selection":null});
        if status == "loaded"
            && let Some(event) = report
            && event.client == live.client
            && event.page_id == live.page
            && event.seq > 0
            && event.seq <= 9_007_199_254_740_991
        {
            let page = page_info(&brief, &live.page)?;
            if event.slot.as_deref().is_none_or(|s| known(page, s)) {
                value["selection"] = json!({"slot":event.slot,"seq":event.seq});
                value["status"] = json!("mounted");
            }
        }
        Ok(value)
    }
}

fn execute(p: &Project, req: Request, approve: impl FnOnce(&Path, u16) -> bool) -> Result<Value> {
    p.check(&req.project_id)?;
    if req.op != "close" && p.describe()?["readOnly"] == true {
        return Err("ASSET_REMOVED");
    }
    if req.op == "connect" {
        let args: Pair = serde_json::from_value(req.payload).map_err(|_| INVALID)?;
        if args.port < 1024 || p.describe()?["ready"] != true {
            return Err(INVALID);
        }
        if !approve(&p.root, args.port) {
            return Err(CANCELLED);
        }
        let mut active = SESSION.lock().map_err(|_| FAILED)?;
        active.take();
        let (pair, _) = selected(p, args.port)?;
        let id = nonce()?;
        let result =
            json!({"status":"connected","previewId":id,"pages":pair.pages,"port":args.port});
        *active = Some(Session {
            project: p.id.clone(),
            id,
            port: args.port,
            pair,
            live: None,
        });
        return Ok(result);
    }
    let mut active = SESSION.lock().map_err(|_| FAILED)?;
    let session = active.as_mut().ok_or(STALE)?;
    if session.project != p.id {
        return Err(STALE);
    }
    let result = match req.op.as_str() {
        "open" => session.open(p, serde_json::from_value(req.payload).map_err(|_| INVALID)?),
        "read" | "close" => {
            let access: Access = serde_json::from_value(req.payload).map_err(|_| INVALID)?;
            if access.preview_id != session.id {
                return Err(STALE);
            }
            if req.op == "close" {
                active.take();
                Ok(json!({"status":"closed"}))
            } else {
                session.read(p, &access.preview_id)
            }
        }
        _ => Err(INVALID),
    };
    if result == Err(OFF) {
        active.take();
    }
    result
}

#[tauri::command]
pub async fn project_preview<R: tauri::Runtime>(
    window: tauri::WebviewWindow<R>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value> {
    let req: Request = parse(&window, &request)?;
    let owner = picker::owner(&window)?;
    scoped("project preview".into(), move |current| {
        let p = current.as_ref().ok_or(STALE)?;
        execute(p, req, |path, port| {
            picker::approve_preview(owner, path, port)
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_protocol() {
        for s in [
            "/../",
            "//bad",
            "http://localhost",
            "/x#fragment",
            "/%2f",
            "/test?x=1",
            "/a\\b",
        ] {
            assert!(!static_path(s));
        }
        assert!(static_path("/users/list"));
        assert!(decode(b"HTTP/1.1 302 Found\r\nLocation: http://example.invalid\r\n\r\n").is_err());
        assert!(serde_json::from_value::<Pair>(json!({"port":8000,"url":"extra"})).is_err());
        assert!(
            serde_json::from_value::<Open>(
                json!({"previewId":"a","pageId":"x","viewport":"phone","html":"x"})
            )
            .is_err()
        );
    }
    #[test]
    #[ignore = "isolated WebView2: node tests/phase4/preview-probe.mjs --cargo"]
    fn live() {
        let root = local(&PathBuf::from(
            std::env::var_os("UI_MANAGER_LIVE_TEST_PATH").unwrap(),
        ))
        .unwrap();
        let state = local(&PathBuf::from(std::env::var_os("UI_MANAGER_HOME").unwrap())).unwrap();
        let parent = root.parent().unwrap();
        let expected = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../target/desktop-native/preview-probe")
            .canonicalize()
            .unwrap();
        assert_eq!(parent.parent(), Some(expected.as_path()));
        assert!(
            parent
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
                .starts_with("probe-")
        );
        assert_eq!(root, parent.join("workspace"));
        assert_eq!(state, parent.join("state"));
        let port: u16 = std::env::var("UI_MANAGER_LIVE_TEST_PORT")
            .unwrap()
            .parse()
            .unwrap();
        struct Reset;
        impl Drop for Reset {
            fn drop(&mut self) {
                disconnect();
            }
        }
        let _reset = Reset;
        let p = Project::open(&root, &state).unwrap();
        let req = |op: &str, payload: Value| Request {
            project_id: p.id.clone(),
            op: op.into(),
            payload,
        };
        let pair = || req("connect", json!({"port":port}));
        assert_eq!(execute(&p, pair(), |_, _| false).unwrap_err(), CANCELLED);
        let accepted = execute(&p, pair(), |path, candidate| {
            path == root && port == candidate
        })
        .unwrap();
        let id = &accepted["previewId"];
        let op = |op: &str, args: Value| execute(&p, req(op, args), |_, _| panic!());
        assert!(
            op(
                "open",
                json!({"previewId":id,"pageId":"inbox","viewport":"phone","state":"unknown"})
            )
            .is_err()
        );
        let opened = op(
            "open",
            json!({"previewId":id,"pageId":"inbox","viewport":"phone","state":"loading"}),
        )
        .unwrap();
        assert_eq!(opened["status"], "opening");
        let read = || op("read", json!({"previewId":id}));
        let start = Instant::now();
        loop {
            let state = read().unwrap();
            let probe = SESSION
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .live
                .as_ref()
                .unwrap()
                .panel
                .isolated
                .load(std::sync::atomic::Ordering::Acquire);
            // 1 = standalone, 2 = inert namespace, 4 = invalid environment,
            // 8 = popup handled, 16 = download cancelled, 32 = off-page nav denied.
            if state["status"] == "mounted" && matches!(probe, 57 | 59) {
                println!("local popup handled; download cancelled; off-page navigation denied");
                println!(
                    "isolated WebView2 mounted: {state}, standard interface stubs: {}",
                    probe == 59
                );
                break;
            }
            assert!(
                state["status"] != "closed" && start.elapsed() < Duration::from_secs(15),
                "WebView2 status {state}, probe={probe}"
            );
            std::thread::sleep(Duration::from_millis(220));
        }
        op("close", json!({"previewId":id})).unwrap();
        assert!(read().is_err());
        let next = execute(&p, pair(), |_, _| true).unwrap();
        assert_ne!(id, &next["previewId"]);
        assert!(read().is_err());
        disconnect();
        for _ in 0..60 {
            if !state
                .read_dir()
                .unwrap()
                .flatten()
                .any(|e| e.file_name().to_string_lossy().starts_with("preview-"))
            {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        panic!("disposable profile still present");
    }
}
