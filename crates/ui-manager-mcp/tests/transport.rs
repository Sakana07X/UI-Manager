use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::PathBuf,
    process::{Child, Command, Stdio},
    time::Duration,
};
const VERSION: &str = "2025-11-25";

fn random_hex() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).unwrap();
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = PathBuf::from(env!("CARGO_BIN_EXE_ui-manager-mcp"))
            .parent()
            .unwrap()
            .canonicalize()
            .unwrap();
        #[cfg(windows)]
        let root = PathBuf::from(
            root.to_str()
                .unwrap()
                .strip_prefix(r"\\?\")
                .unwrap_or(root.to_str().unwrap()),
        );
        let dir = root.join(format!("mcp-test-{}", random_hex()));
        fs::create_dir(&dir).unwrap();
        for name in ["one", "two", "one/child", "other"] {
            let project = dir.join(name);
            fs::create_dir(&project).unwrap();
            fs::write(
                project.join(".ui-manager.json"),
                include_str!("../../../packages/target-vue3/example/.ui-manager.json"),
            )
            .unwrap();
        }
        Self(dir)
    }
    fn command(&self) -> Command {
        let mut cmd = ui_manager_core::captured_command(env!("CARGO_BIN_EXE_ui-manager-mcp"));
        cmd.env("UI_MANAGER_HOME", self.0.join("state"))
            .arg("--workspace-dir")
            .arg(self.0.join("one"))
            .arg("--workspace-dir")
            .arg(self.0.join("two"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        cmd
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

fn init(version: &str) -> Value {
    json!({"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":version,"capabilities":{},"clientInfo":{"name":"fixture","version":"1"}}})
}
fn ready() -> Value {
    json!({"jsonrpc":"2.0","method":"notifications/initialized"})
}
fn rpc(id: i32, method: &str, params: Value) -> Value {
    json!({"jsonrpc":"2.0","id":id,"method":method,"params":params})
}
fn batch(f: &Fixture, values: &[Value]) -> Vec<Value> {
    let mut child = f.command().spawn().unwrap();
    {
        let mut input = child.stdin.take().unwrap();
        for value in values {
            writeln!(input, "{value}").unwrap()
        }
    }
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    assert!(output.stderr.is_empty());
    String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|s| serde_json::from_str(s).unwrap())
        .collect()
}

#[test]
fn stdio_session_schema_and_workspace_boundaries() {
    let f = Fixture::new();
    let one = f.0.join("one");
    let call =
        |id, name: &str, args: Value| rpc(id, "tools/call", json!({"name":name,"arguments":args}));
    let results = batch(
        &f,
        &[
            rpc(1, "tools/list", json!({})),
            init(VERSION),
            ready(),
            rpc(2, "tools/list", json!({})),
            call(3, "build", json!({})),
            call(4, "build", json!({"workspaceDir":f.0.join("other")})),
            call(5, "build", json!({"workspaceDir":one.join("child")})),
            call(6, "build", json!({"workspaceDir":one.join("../two")})),
            call(7, "build", json!({"workspaceDir":one,"entry":"cli"})),
            call(8, "context", json!({"workspaceDir":one})),
            call(
                9,
                "check",
                json!({"workspaceDir":one,"file":"../two/.ui-manager.json","fix":true}),
            ),
            call(
                10,
                "review_resolve",
                json!({"workspaceDir":one,"reviewId":"x"}),
            ),
            call(
                11,
                "context",
                json!({"workspaceDir":"one","pageId":"orders-list"}),
            ),
            call(12, "unlisted", json!({"workspaceDir":one})),
            rpc(13, "unknown", json!({})),
            rpc(14, "ping", json!({})),
            call(15, "compose", json!({"workspaceDir":one,"pageId":"../two"})),
            call(
                16,
                "compose",
                json!({"workspaceDir":one,"pageId":"test","query":"x".repeat(257)}),
            ),
            call(17, "build", json!({"workspaceDir":one,"refresh":"true"})),
            call(
                18,
                "build",
                json!({"workspaceDir":f.0.join("other"),"refresh":true}),
            ),
        ],
    );
    assert_eq!(results.len(), 19);
    assert_eq!(results[0]["error"]["code"], -32002);
    assert_eq!(results[1]["result"]["protocolVersion"], VERSION);
    let tools = &results[2]["result"]["tools"];
    assert_eq!(tools.as_array().unwrap().len(), 8);
    let page = tools
        .as_array()
        .unwrap()
        .iter()
        .find(|tool| tool["name"] == "context")
        .unwrap();
    let fields = &page["inputSchema"]["properties"];
    assert_eq!(fields["query"]["maxLength"], 256);
    assert!(fields.get("assetId").is_some() && fields.get("file").is_none());
    for args in [
        json!({"query":" "}),
        json!({"query":"x".repeat(257)}),
        json!({"query":"design","file":"data.json"}),
        json!({"query":"design","url":"https://example.invalid"}),
    ] {
        let mut args = args;
        args["workspaceDir"] = json!(one);
        args["pageId"] = json!("orders-list");
        let failed = batch(&f, &[init(VERSION), ready(), call(1, "context", args)]);
        assert_eq!(failed[1]["error"]["code"], -32602);
    }
    assert_eq!(
        results[2]["result"]["_meta"]["ui-manager/registrationBytes"],
        json!({"tools":tools}).to_string().len()
    );
    for item in tools.as_array().unwrap() {
        assert_eq!(item["inputSchema"]["additionalProperties"], false);
        assert_eq!(item["inputSchema"]["required"][0], "workspaceDir");
    }
    for item in &results[3..13] {
        assert_eq!(item["error"]["code"], -32602, "{item}")
    }
    assert_eq!(results[13]["error"]["code"], -32601);
    assert_eq!(results[14]["result"], json!({}));
    assert_eq!(results[15]["error"]["code"], -32602);
    assert_eq!(results[16]["error"]["code"], -32602);
    assert_eq!(results[17]["error"]["code"], -32602);
    assert_eq!(results[18]["error"]["code"], -32602);
    assert!(!f.0.join("other/src").exists());
    assert!(!f.0.join("two/src").exists());
    assert!(!one.join("src").exists());
}

fn context(f: &Fixture, version: &str, project: &str, mut args: Value, failed: bool) -> Value {
    args["workspaceDir"] = json!(f.0.join(project));
    args["pageId"] = json!("orders-list");
    let call = rpc(1, "tools/call", json!({"name":"context","arguments":args}));
    let responses = batch(f, &[init(version), ready(), call]);
    let result = &responses[1]["result"];
    assert_eq!(result["isError"], failed, "{responses:?}");
    if version < "2025-06-18" {
        assert!(result.get("structuredContent").is_none());
        serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap()
    } else {
        result["structuredContent"].clone()
    }
}

#[test]
fn stdio_design_search_is_explicit_and_continuations_are_scoped() {
    let f = Fixture::new();
    let project = f.0.join("one");
    let managed = project.join(".ui-manager");
    fs::create_dir(&managed).unwrap();
    let lock = include_bytes!("../../../packages/target-vue3/example/.ui-manager/lock.json");
    fs::write(managed.join("lock.json"), lock).unwrap();
    let read = |args| context(&f, VERSION, "one", args, false);
    let base = read(json!({}));
    assert_eq!(base["mode"], "full");
    assert!(base.get("items").is_none() && base.get("source").is_none());
    let task = &base["task"];
    let proposals = read(json!({"task":task,"brief":"数据分析看板与知识库"}));
    let matches = proposals["candidates"].as_array().unwrap();
    assert_eq!(matches.len(), 2);
    assert!(
        matches
            .iter()
            .all(|m| m["patch"].is_null() && m["page"].is_null())
    );
    let selected = read(
        json!({"task":task,"brief":"数据分析看板与知识库","scenario":matches[0]["scenarioId"]}),
    );
    assert_eq!(selected["upstreamEvidence"], matches[0]["upstreamEvidence"]);
    assert!(selected["patch"].is_null());
    assert_eq!(selected["scenarioId"], "uupm-scenario-7");
    assert!(selected["layoutNote"].is_string() && selected.get("layoutOption").is_none());
    let ordered = read(
        json!({"task":task, "brief":"数据分析看板", "scenario":"uupm-scenario-7",
        "priority":"orders-count"}),
    );
    let rows = ordered["patch"]["rows"].as_array().unwrap();
    assert_eq!(rows[0]["blocks"][0]["id"], "orders-count");
    assert_eq!(rows[1]["blocks"][0]["id"], "toolbar");
    assert_eq!(
        rows[1]["blocks"][0]["interactions"][0]["target"],
        "overlay:create-order"
    );
    assert_eq!(rows[2]["blocks"][0]["mobileFallback"], "card-stack");
    assert!(ordered.get("layoutOption").is_none());
    let mut args = json!({"task":task,"query":"导航","limit":1});
    let hits = read(args.clone());
    assert_eq!(hits["items"].as_array().unwrap().len(), 1);
    let item = &hits["items"][0];
    assert_eq!(item["source"], "ui-ux-pro-max");
    assert!(item["category"].is_string() && item.get("recommendation").is_none());
    let detail = read(json!({"task":task,"assetId":item["id"]}));
    for field in ["id", "title", "when", "category", "source"] {
        assert!(item[field].is_string());
        assert_eq!(item[field], detail[field]);
    }
    assert!(detail["recommendation"].is_string());
    assert!(hits["cursor"].is_string());
    args["cursor"] = hits["cursor"].clone();
    assert_ne!(read(args.clone())["items"][0]["id"], item["id"]);
    assert_eq!(
        context(&f, VERSION, "two", args.clone(), true)["code"],
        "UNKNOWN_TASK"
    );
    args["query"] = json!("skeleton");
    assert_eq!(
        context(&f, VERSION, "one", args, true)["code"],
        "STALE_CURSOR"
    );
    assert_eq!(
        read(json!({"query":"no-match-314159265"}))["items"],
        json!([])
    );
    assert_eq!(
        read(json!({"task":task,"since":base["rev"]}))["mode"],
        "unchanged"
    );
    // A retired built-in name must not erase a user's independently supplied asset.
    let folder = managed.join("overrides/decisions");
    fs::create_dir_all(&folder).unwrap();
    let local = json!({"id":"responsive-table","kind":"decision","pack":"local","private":true,
        "schemaVersion":1,"version":"1.0.0","title":{"zh":"本地约定"},"summary":{"zh":"项目自用"}});
    fs::write(folder.join("local.json"), local.to_string()).unwrap();
    let local = read(json!({"assetId":"responsive-table"}));
    assert_eq!(local["title"], "本地约定");
    assert_ne!(local["source"], "ui-ux-pro-max");
    assert!(
        !read(json!({"query":"本地约定"}))
            .to_string()
            .contains("本地约定")
    );
    assert_eq!(fs::read(managed.join("lock.json")).unwrap(), lock);
    assert!(!project.join("src").exists());
}

#[test]
fn stdio_design_text_clients_and_removed_assets() {
    let f = Fixture::new();
    for version in ["2024-11-05", VERSION] {
        let args = json!({"lang":"en","query":"skeleton","limit":5});
        let hits = context(&f, version, "one", args, false);
        let row = hits["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == "mwg-skeleton")
            .unwrap();
        assert_eq!(row["source"], "modern-web-guidance");
        let detail = context(
            &f,
            version,
            "one",
            json!({"lang":"en","assetId":row["id"]}),
            false,
        );
        assert_eq!(detail["title"], row["title"]);
        assert_eq!(detail["category"], row["category"]);
        let gone = context(
            &f,
            version,
            "one",
            json!({"assetId":"responsive-table"}),
            true,
        );
        assert_eq!(gone["code"], "ASSET_REMOVED");
        assert!(!gone.to_string().contains("recommendation"));
    }
    for invalid in [
        json!({"query":"design","assetId":"ui-button"}),
        json!({"query":"design","since":"rev"}),
        json!({"query":"design","limit":6}),
        json!({"query":"表".repeat(86)}),
    ] {
        assert_eq!(
            context(&f, VERSION, "one", invalid, true)["code"],
            "INVALID_ARGUMENT"
        );
    }
}

#[test]
fn fail_closed_on_ambiguous_setup_and_bad_handshake() {
    let f = Fixture::new();
    for args in [
        vec!["--origin"],
        vec!["--http", "0"],
        vec!["--http", "0", "--origin", "http://localhost:9999"],
        vec!["--workspace-dir", "."],
    ] {
        let out = f.command().args(args).output().unwrap();
        assert!(!out.status.success());
        assert!(out.stdout.is_empty());
    }
    let out = f
        .command()
        .arg("--workspace-dir")
        .arg(f.0.join("one"))
        .output()
        .unwrap();
    assert!(!out.status.success());
    let responses = batch(
        &f,
        &[
            rpc(1, "initialize", json!({})),
            init("unknown"),
            ready(),
            init(VERSION),
        ],
    );
    assert_eq!(responses[0]["error"]["code"], -32602);
    assert_eq!(responses[1]["result"]["protocolVersion"], VERSION);
    assert_eq!(responses[2]["error"]["code"], -32600);
}

// A child cannot leak into the next run even when an assertion fails.
struct Server(Child);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
const ORIGIN: &str = "http://127.0.0.1:43120";
fn post(
    host: &str,
    origin: &str,
    bearer: &str,
    session: Option<&str>,
    rpc: &Value,
) -> (u16, String, String) {
    let mut stream = TcpStream::connect(host).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let body = rpc.to_string();
    let headers = session
        .map(|id| format!("MCP-Session-Id: {id}\r\nMCP-Protocol-Version: {VERSION}\r\n"))
        .unwrap_or_default();
    let request = format!(
        "POST /mcp HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nAuthorization: Bearer {bearer}\r\n{headers}Content-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).unwrap();
    let (head, body) = response.split_once("\r\n\r\n").unwrap();
    let status = head.split_whitespace().nth(1).unwrap().parse().unwrap();
    let id = head
        .lines()
        .find_map(|line| line.strip_prefix("MCP-Session-Id: "))
        .unwrap_or_default();
    (status, id.to_owned(), body.to_owned())
}

#[test]
fn opt_in_loopback_initializes_and_rejects_unregistered_clients() {
    let f = Fixture::new();
    let mut server = Server(
        f.command()
            .args(["--http", "0", "--origin", ORIGIN])
            .spawn()
            .unwrap(),
    );
    let token = random_hex();
    writeln!(server.0.stdin.take().unwrap(), "{token}").unwrap();
    let mut err = BufReader::new(server.0.stderr.take().unwrap());
    let mut url = String::new();
    err.read_line(&mut url).unwrap();
    assert!(url.starts_with("http://127.0.0.1:") && !url.contains(&token));
    let host = url
        .trim()
        .strip_prefix("http://")
        .unwrap()
        .strip_suffix("/mcp")
        .unwrap();
    assert_eq!(post(host, "null", &token, None, &init(VERSION)).0, 403);
    assert_eq!(
        post(host, ORIGIN, &random_hex(), None, &init(VERSION)).0,
        401
    );
    let (status, id, body) = post(host, ORIGIN, &token, None, &init(VERSION));
    assert_eq!(status, 200);
    assert_eq!(id.len(), 64);
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["result"]["protocolVersion"],
        VERSION
    );
    assert_eq!(post(host, ORIGIN, &token, None, &ready()).0, 400);
    assert_eq!(
        post(host, ORIGIN, &token, Some(&random_hex()), &ready()).0,
        404
    );
    let (status, _, body) = post(host, ORIGIN, &token, Some(&id), &ready());
    assert_eq!(status, 202);
    assert!(body.is_empty());
    let (_, _, body) = post(
        host,
        ORIGIN,
        &token,
        Some(&id),
        &rpc(1, "tools/list", json!({})),
    );
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["result"]["tools"]
            .as_array()
            .unwrap()
            .len(),
        8
    );
    let read = rpc(
        2,
        "tools/call",
        json!({"name":"review_pull","arguments":{"workspaceDir":f.0.join("one")}}),
    );
    let (status, _, body) = post(host, ORIGIN, &token, Some(&id), &read);
    assert_eq!(status, 200);
    let result = serde_json::from_str::<Value>(&body).unwrap();
    assert_eq!(result["result"]["isError"], false);
    assert_eq!(result["result"]["structuredContent"]["items"], json!([]));
    let denied = rpc(
        3,
        "tools/call",
        json!({"name":"build","arguments":{"workspaceDir":f.0.join("other")}}),
    );
    let (_, _, body) = post(host, ORIGIN, &token, Some(&id), &denied);
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["error"]["code"],
        -32602
    );
    server.0.kill().unwrap();
    server.0.wait().unwrap();
    let mut out = String::new();
    server
        .0
        .stdout
        .take()
        .unwrap()
        .read_to_string(&mut out)
        .unwrap();
    assert!(out.is_empty());
    err.read_to_string(&mut url).unwrap();
    assert!(!url.contains(&token));
}

#[test]
fn explicit_layout_is_scoped_to_context_and_matched_scenario() {
    let f = Fixture::new();
    let project = f.0.join("one");
    let managed = project.join(".ui-manager");
    fs::create_dir(&managed).unwrap();
    let lock = include_bytes!("../../../packages/target-vue3/example/.ui-manager/lock.json");
    fs::write(managed.join("lock.json"), lock).unwrap();
    let original = fs::read(project.join(".ui-manager.json")).unwrap();
    let read = |args, failed| context(&f, VERSION, "one", args, failed);
    let mut args = json!({"brief":"xqz","scenario":"uupm-scenario-3"});
    let default = read(args.clone(), false);
    let layout = |value: &Value| {
        value["complements"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["kind"] == "layout")
            .unwrap()["id"]
            .clone()
    };
    assert_eq!(layout(&default), "uupm-layout-19");
    args["layoutId"] = "uupm-layout-31".into();
    let chosen = read(args.clone(), false);
    assert_eq!(layout(&chosen), "uupm-layout-31");
    assert!(
        chosen["patch"].is_null()
            && chosen.get("layoutOption").is_none()
            && chosen["layoutNote"].is_string()
    );
    let listed = batch(
        &f,
        &[init(VERSION), ready(), rpc(1, "tools/list", json!({}))],
    );
    for tool in listed[1]["result"]["tools"].as_array().unwrap() {
        assert_eq!(
            tool["inputSchema"]["properties"]["layoutId"]["pattern"].is_string(),
            tool["name"] == "context"
        );
    }
    for invalid in [
        json!({"layoutId":"uupm-layout-31"}),
        json!({"brief":"xqz","layoutId":"uupm-layout-31"}),
        json!({"brief":"xqz","scenario":"uupm-scenario-7","layoutId":"uupm-layout-31"}),
        json!({"brief":"xqz","scenario":"uupm-scenario-3","layoutId":"uupm-ux-36"}),
        json!({"brief":"xqz","scenario":"uupm-scenario-3","layoutId":"../uupm-layout-31"}),
        json!({"brief":"xqz","scenario":"uupm-scenario-3","layoutId":"uupm-layout-31","priority":"orders-count"}),
    ] {
        read(invalid, true);
    }
    assert_eq!(fs::read(managed.join("lock.json")).unwrap(), lock);
    assert_eq!(
        fs::read(project.join(".ui-manager.json")).unwrap(),
        original
    );
    assert!(!project.join("src").exists());
}
