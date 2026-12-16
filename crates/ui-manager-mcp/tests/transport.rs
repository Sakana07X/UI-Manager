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

#[path = "transport/context.rs"]
mod context;
#[path = "transport/http.rs"]
mod http;
fn call(id: i32, name: &str, args: Value) -> Value {
    rpc(id, "tools/call", json!({"name":name,"arguments":args}))
}
fn invalid_calls(f: &Fixture) -> Vec<Value> {
    let one = f.0.join("one");
    vec![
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
    ]
}
#[test]
fn stdio_session_schema_and_workspace_boundaries() {
    let f = Fixture::new();
    let one = f.0.join("one");
    let mut requests = vec![
        rpc(1, "tools/list", json!({})),
        init(VERSION),
        ready(),
        rpc(2, "tools/list", json!({})),
    ];
    requests.extend(invalid_calls(&f));
    requests.extend([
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
    ]);
    let results = batch(&f, &requests);
    check_session(&results);
    assert!(!f.0.join("other/src").exists());
    assert!(!f.0.join("two/src").exists());
    assert!(!one.join("src").exists());
}
fn check_session(results: &[Value]) {
    assert_eq!(results.len(), 19);
    assert_eq!(results[0]["error"]["code"], -32002);
    assert_eq!(results[1]["result"]["protocolVersion"], VERSION);
    schema(&results[2]["result"]);
    for item in &results[3..13] {
        assert_eq!(item["error"]["code"], -32602, "{item}")
    }
    assert_eq!(results[13]["error"]["code"], -32601);
    assert_eq!(results[14]["result"], json!({}));
    for item in &results[15..] {
        assert_eq!(item["error"]["code"], -32602);
    }
}
fn schema(result: &Value) {
    let tools = &result["tools"];
    assert_eq!(tools.as_array().unwrap().len(), 10);
    let find = |name: &str| {
        &tools
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == name)
            .unwrap()["inputSchema"]
    };
    let fields = &find("context")["properties"];
    assert_eq!(fields["query"]["maxLength"], 256);
    assert!(fields.get("assetId").is_some() && fields.get("file").is_none());
    assert_eq!(
        result["_meta"]["ui-manager/registrationBytes"],
        json!({"tools":tools}).to_string().len()
    );
    for item in tools.as_array().unwrap() {
        assert_eq!(item["inputSchema"]["additionalProperties"], false);
        assert_eq!(item["inputSchema"]["required"][0], "workspaceDir");
    }

    assert_eq!(
        find("knowledge_search")["required"],
        json!(["workspaceDir", "query"])
    );
    assert_eq!(
        find("knowledge_search")["properties"]["limit"]["maximum"],
        20
    );
    assert_eq!(
        find("knowledge_get")["required"],
        json!(["workspaceDir", "assetId"])
    );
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

#[test]
fn knowledge_is_scoped_to_registered_projects() {
    let f = Fixture::new();
    let one = f.0.join("one");
    let args = json!({"workspaceDir":one,"query":"reka-ui","source":"reka-ui","kind":"interaction","framework":"vue","limit":1});
    let search = call(1, "knowledge_search", args.clone());
    let first = batch(&f, &[init(VERSION), ready(), search]);
    let hits = &first[1]["result"]["structuredContent"];
    let row = &hits["items"][0];
    assert_eq!(row["frameworks"], json!(["vue"]));
    let mut next = args;
    next["cursor"] = hits["cursor"].clone();
    let mut other = next.clone();
    other["workspaceDir"] = json!(f.0.join("two"));
    let replies = batch(
        &f,
        &[
            init(VERSION),
            ready(),
            call(
                1,
                "knowledge_get",
                json!({"workspaceDir":one,"assetId":row["id"]}),
            ),
            call(2, "knowledge_search", next),
            call(3, "knowledge_search", other),
            call(
                4,
                "knowledge_get",
                json!({"workspaceDir":f.0.join("other"),"assetId":row["id"]}),
            ),
            call(5, "knowledge_search", json!({"query":"web"})),
        ],
    );
    check_knowledge(&replies, row);
}
fn check_knowledge(replies: &[Value], row: &Value) {
    let detail = &replies[1]["result"]["structuredContent"];
    assert_eq!(detail["recommendation"], row["recommendation"]);
    assert!(detail["author"].is_string());
    assert_ne!(
        replies[2]["result"]["structuredContent"]["items"][0]["id"],
        row["id"]
    );
    assert_eq!(
        replies[3]["result"]["structuredContent"]["code"],
        "STALE_CURSOR"
    );
    for reply in &replies[4..] {
        assert_eq!(reply["error"]["code"], -32602);
    }
}
