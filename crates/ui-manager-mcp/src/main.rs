mod http;
mod protocol;
mod tools;
mod workspace;

use protocol::Session;
use std::{
    env,
    io::{self, BufRead, Write},
    process::ExitCode,
};
use workspace::Roots;

const MAX_BODY: usize = 1024 * 1024;
const USAGE: &str = "ui-manager-mcp --workspace-dir ABS [--workspace-dir ABS ...] [--http PORT --origin http://127.0.0.1:PORT]";

fn stdio(roots: &Roots) -> io::Result<()> {
    let mut rpc = Session::default();
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut line = Vec::new();
    loop {
        line.clear();
        let bytes =
            std::io::Read::take(&mut input, (MAX_BODY + 1) as u64).read_until(b'\n', &mut line)?;
        if bytes == 0 {
            return Ok(());
        }
        if bytes > MAX_BODY {
            return Err(io::ErrorKind::InvalidData.into());
        }
        if let Some(response) = rpc.accept(&line, roots) {
            serde_json::to_writer(&mut output, &response)?;
            output.write_all(b"\n")?;
            output.flush()?;
        }
    }
}

fn run() -> Result<(), &'static str> {
    let mut args = env::args().skip(1);
    let mut roots = Roots::default();
    let mut port = None;
    let mut origin = None;
    while let Some(key) = args.next() {
        match key.as_str() {
            "--workspace-dir" => roots.register(&args.next().ok_or(USAGE)?)?,
            "--http" if port.is_none() => {
                port = Some(
                    args.next()
                        .ok_or(USAGE)?
                        .parse::<u16>()
                        .map_err(|_| USAGE)?,
                )
            }
            "--origin" if origin.is_none() => origin = Some(args.next().ok_or(USAGE)?),
            _ => return Err(USAGE),
        }
    }
    if roots.is_empty() {
        return Err(USAGE);
    }
    match (port, origin) {
        (None, None) => stdio(&roots).map_err(|_| "stdio transport closed"),
        (Some(port), Some(origin)) => http::serve(roots, port, &origin),
        _ => Err(USAGE),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}
