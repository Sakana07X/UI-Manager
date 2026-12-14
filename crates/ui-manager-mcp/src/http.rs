//! Opt-in Streamable HTTP subset: JSON responses, one POST per connection,
//! authenticated local sessions, no SSE, no remote listeners.
use crate::{MAX_BODY, protocol::Session, workspace::Roots};
use serde_json::Value;
use std::{
    collections::HashMap,
    io::{self, BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;

const HEADER_LIMIT: usize = 16 * 1024;
const IDLE: Duration = Duration::from_secs(30 * 60);
const BAD: &str = "400 Bad Request";
const DENY: &str = "403 Forbidden";
const EXPIRED: &str = "404 Not Found";
const BUSY: &str = "503 Service Unavailable";

struct Local {
    host: String,
    origin: String,
    token: Vec<u8>,
    sessions: HashMap<String, (Session, Instant)>,
}

struct Reply {
    status: &'static str,
    body: Option<Value>,
    session: Option<String>,
}
impl Reply {
    fn empty(status: &'static str) -> Self {
        Self {
            status,
            body: None,
            session: None,
        }
    }
    fn send(self, stream: &mut TcpStream) -> io::Result<()> {
        let data = self.body.map(|v| v.to_string()).unwrap_or_default();
        write!(
            stream,
            "HTTP/1.1 {}\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: {}\r\n",
            self.status,
            data.len()
        )?;
        if !data.is_empty() {
            stream.write_all(b"Content-Type: application/json\r\n")?
        }
        if let Some(id) = self.session {
            write!(stream, "MCP-Session-Id: {id}\r\n")?
        }
        if self.status.starts_with("405") {
            stream.write_all(b"Allow: POST, DELETE\r\n")?
        }
        if self.status.starts_with("401") {
            stream.write_all(b"WWW-Authenticate: Bearer\r\n")?
        }
        stream.write_all(b"\r\n")?;
        stream.write_all(data.as_bytes())
    }
}

fn origin_allowed(origin: &str) -> bool {
    origin
        .strip_prefix("http://127.0.0.1:")
        .is_some_and(|p| p.parse::<u16>().is_ok_and(|n| n != 0 && n.to_string() == p))
}

fn token(input: impl Read) -> Result<Vec<u8>, &'static str> {
    let mut bytes = Vec::new();
    BufReader::new(input.take(67))
        .read_until(b'\n', &mut bytes)
        .map_err(|_| "Expected bearer on stdin")?;
    if bytes.last() == Some(&b'\n') {
        bytes.pop();
    }
    if bytes.last() == Some(&b'\r') {
        bytes.pop();
    }
    if bytes.len() != 64 || !bytes.iter().all(u8::is_ascii_hexdigit) {
        return Err("Expected 32 random bytes as 64 hex digits on stdin");
    }
    Ok(bytes)
}

pub fn serve(roots: Roots, port: u16, origin: &str) -> Result<(), &'static str> {
    if !origin_allowed(origin) {
        return Err("Origin must be an exact http://127.0.0.1:PORT");
    }
    let token = token(io::stdin().lock())?;
    let listener =
        TcpListener::bind((Ipv4Addr::LOCALHOST, port)).map_err(|_| "Loopback bind failed")?;
    let host = listener
        .local_addr()
        .map_err(|_| "Cannot get loopback address")?
        .to_string();
    eprintln!("http://{host}/mcp");
    let mut local = Local {
        host,
        origin: origin.to_owned(),
        token,
        sessions: HashMap::new(),
    };
    for client in listener.incoming() {
        let Ok(mut stream) = client else {
            return Err("Listener closed");
        };
        let timeout = Some(Duration::from_secs(5));
        if stream.set_read_timeout(timeout).is_err() || stream.set_write_timeout(timeout).is_err() {
            continue;
        }
        let response = local.request(&stream, &roots).unwrap_or_else(Reply::empty);
        let _ = response.send(&mut stream);
    }
    Ok(())
}

impl Local {
    fn request(&mut self, stream: &TcpStream, roots: &Roots) -> Result<Reply, &'static str> {
        let mut input = BufReader::new(stream);
        let mut buf = Vec::new();
        while !buf.ends_with(b"\r\n\r\n") {
            if buf.len() >= HEADER_LIMIT
                || input
                    .by_ref()
                    .take((HEADER_LIMIT - buf.len()) as u64)
                    .read_until(b'\n', &mut buf)
                    .map_err(|_| BAD)?
                    == 0
            {
                return Err(BAD);
            }
        }
        let mut headers = [httparse::EMPTY_HEADER; 40];
        let mut req = httparse::Request::new(&mut headers);
        if !req.parse(&buf).map_err(|_| BAD)?.is_complete() || req.version != Some(1) {
            return Err(BAD);
        }
        let mut fields = HashMap::new();
        for entry in req.headers.iter() {
            let value = std::str::from_utf8(entry.value).map_err(|_| BAD)?;
            if fields
                .insert(entry.name.to_ascii_lowercase(), value)
                .is_some()
            {
                return Err(BAD);
            }
        }
        let get = |key: &str| fields.get(key).copied().unwrap_or_default();
        if req.path != Some("/mcp") {
            return Err(EXPIRED);
        }
        if get("host") != self.host || get("origin") != self.origin {
            return Err(DENY);
        }
        let auth = get("authorization")
            .strip_prefix("Bearer ")
            .unwrap_or_default();
        if !bool::from(self.token.ct_eq(auth.as_bytes())) {
            return Err("401 Unauthorized");
        }
        if fields.contains_key("transfer-encoding") || fields.contains_key("content-encoding") {
            return Err(BAD);
        }
        let id = get("mcp-session-id");
        self.sessions.retain(|_, (_, last)| last.elapsed() < IDLE);
        match req.method {
            Some("DELETE") => {
                let session = self.sessions.get(id).ok_or(EXPIRED)?;
                if session.0.version != Some(get("mcp-protocol-version")) {
                    return Err(BAD);
                }
                self.sessions.remove(id);
                return Ok(Reply::empty("204 No Content"));
            }
            Some("POST") => {}
            _ => return Err("405 Method Not Allowed"),
        }
        if !get("content-type")
            .split(';')
            .next()
            .is_some_and(|t| t.trim().eq_ignore_ascii_case("application/json"))
        {
            return Err("415 Unsupported Media Type");
        }
        for ty in ["application/json", "text/event-stream"] {
            if !get("accept").split(',').any(|mime| {
                mime.split(';')
                    .next()
                    .is_some_and(|t| t.trim().eq_ignore_ascii_case(ty))
            }) {
                return Err("406 Not Acceptable");
            }
        }
        let count = get("content-length").parse::<usize>().map_err(|_| BAD)?;
        if count > MAX_BODY {
            return Err("413 Payload Too Large");
        }
        let mut bytes = vec![0; count];
        input.read_exact(&mut bytes).map_err(|_| BAD)?;
        let message: Value = serde_json::from_slice(&bytes).map_err(|_| BAD)?;
        if message["method"] == "initialize" {
            if !id.is_empty() {
                return Err(BAD);
            }
            if self.sessions.len() >= 32 {
                return Err(BUSY);
            }
            let mut session = Session::default();
            let result = session.handle(message, roots).ok_or(BAD)?;
            if session.version.is_none() || session.version == Some("2024-11-05") {
                return Err(BAD);
            }
            let mut nonce = [0u8; 32];
            getrandom::fill(&mut nonce).map_err(|_| BUSY)?;
            let id: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
            self.sessions.insert(id.clone(), (session, Instant::now()));
            return Ok(Reply {
                status: "200 OK",
                body: Some(result),
                session: Some(id),
            });
        }
        if id.is_empty() {
            return Err(BAD);
        }
        let (session, last) = self.sessions.get_mut(id).ok_or(EXPIRED)?;
        if session.version != Some(get("mcp-protocol-version")) {
            return Err(BAD);
        }
        *last = Instant::now();
        match session.handle(message, roots) {
            Some(body) => Ok(Reply {
                status: "200 OK",
                body: Some(body),
                session: None,
            }),
            None => Ok(Reply::empty("202 Accepted")),
        }
    }
}
