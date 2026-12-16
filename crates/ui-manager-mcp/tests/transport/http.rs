use super::*;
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
    let id = handshake(host, &token);
    check_tools(host, &token, &id, &f);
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

fn handshake(host: &str, token: &str) -> String {
    assert_eq!(post(host, "null", token, None, &init(VERSION)).0, 403);
    assert_eq!(
        post(host, ORIGIN, &random_hex(), None, &init(VERSION)).0,
        401
    );
    let (status, id, body) = post(host, ORIGIN, token, None, &init(VERSION));
    assert_eq!(status, 200);
    assert_eq!(id.len(), 64);
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["result"]["protocolVersion"],
        VERSION
    );
    assert_eq!(post(host, ORIGIN, token, None, &ready()).0, 400);
    assert_eq!(
        post(host, ORIGIN, token, Some(&random_hex()), &ready()).0,
        404
    );
    let (status, _, body) = post(host, ORIGIN, token, Some(&id), &ready());
    assert_eq!(status, 202);
    assert!(body.is_empty());
    id
}
fn check_tools(host: &str, token: &str, id: &str, f: &Fixture) {
    let (_, _, body) = post(
        host,
        ORIGIN,
        token,
        Some(id),
        &rpc(1, "tools/list", json!({})),
    );
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["result"]["tools"]
            .as_array()
            .unwrap()
            .len(),
        10
    );
    let read = rpc(
        2,
        "tools/call",
        json!({"name":"review_pull","arguments":{"workspaceDir":f.0.join("one")}}),
    );
    let (status, _, body) = post(host, ORIGIN, token, Some(id), &read);
    assert_eq!(status, 200);
    let result = serde_json::from_str::<Value>(&body).unwrap();
    assert_eq!(result["result"]["isError"], false);
    assert_eq!(result["result"]["structuredContent"]["items"], json!([]));
    let denied = rpc(
        3,
        "tools/call",
        json!({"name":"build","arguments":{"workspaceDir":f.0.join("other")}}),
    );
    let (_, _, body) = post(host, ORIGIN, token, Some(id), &denied);
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["error"]["code"],
        -32602
    );
}
