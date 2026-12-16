// Just enough HTTP/1.1 for the browser view: requests with an optional
// Content-Length body, keep-alive, fixed-size responses and chunked streams
// written as they come (a record must not wait in a buffer: latency).
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::TcpStream;

const MAX_HEAD: usize = 64 << 10;
pub const MAX_BODY: usize = 1 << 20;

pub struct Request {
    pub method: String,
    pub target: String,                 // path and query, as sent
    pub headers: Vec<(String, String)>, // names lower case
    pub body: Vec<u8>,
}

impl Request {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }

    // The decoded path and query parameters.
    pub fn url(&self) -> (String, Vec<(String, String)>) {
        let (path, query) = self.target.split_once('?').unwrap_or((&self.target, ""));
        let params = query.split('&').filter(|p| !p.is_empty()).map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (decode(&k.replace('+', " ")), decode(&v.replace('+', " ")))
        });
        (decode(path), params.collect())
    }
}

pub fn decode(s: &str) -> String {
    let (b, mut out, mut i) = (s.as_bytes(), Vec::with_capacity(s.len()), 0);
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        match hex {
            Some(v) => {
                out.push(v);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub enum Next {
    Request(Request),
    TooLarge,
    Invalid,
    Closed,
}

pub fn read_request(r: &mut BufReader<TcpStream>) -> Next {
    let (mut total, mut lines) = (0, vec![]);
    loop {
        let mut line = String::new();
        match r.by_ref().take(MAX_HEAD as u64).read_line(&mut line) {
            Ok(0) | Err(_) => return Next::Closed,
            Ok(n) => total += n,
        }
        if total > MAX_HEAD {
            return Next::Closed;
        }
        let line = line.trim_end_matches(['\r', '\n']).to_string();
        if line.is_empty() {
            if lines.is_empty() {
                continue; // a stray CRLF between requests
            }
            break;
        }
        lines.push(line);
    }
    let mut first = lines[0].split(' ');
    let (method, target) = (first.next().unwrap_or("").to_string(), first.next().unwrap_or("/").to_string());
    let headers: Vec<(String, String)> =
        lines[1..].iter().filter_map(|l| l.split_once(':')).map(|(n, v)| (n.trim().to_ascii_lowercase(), v.trim().to_string())).collect();
    // A body we can't delimit would be read as the next request: refuse it (and close).
    let header = |name: &str| headers.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str());
    let Ok(len) = header("content-length").map_or(Ok(0), str::parse::<usize>) else { return Next::Invalid };
    if header("transfer-encoding").is_some() {
        return Next::Invalid;
    }
    if len > MAX_BODY {
        return Next::TooLarge;
    }
    let mut body = vec![0; len];
    if r.read_exact(&mut body).is_err() {
        return Next::Closed;
    }
    Next::Request(Request { method, target, headers, body })
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        202 => "Accepted",
        302 => "Found",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Payload Too Large",
        503 => "Service Unavailable",
        _ => "Internal Server Error",
    }
}

pub fn respond(w: &mut impl Write, status: u16, headers: &[(&str, &str)], body: &[u8], head_only: bool) -> io::Result<()> {
    let mut out = format!("HTTP/1.1 {status} {}\r\nContent-Length: {}\r\n", reason(status), body.len());
    for (n, v) in headers {
        out += &format!("{n}: {v}\r\n");
    }
    out += "\r\n";
    let mut bytes = out.into_bytes();
    if !head_only {
        bytes.extend_from_slice(body);
    }
    w.write_all(&bytes)
}

pub fn start_chunked(w: &mut impl Write, headers: &[(&str, &str)]) -> io::Result<()> {
    let mut out = String::from("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n");
    for (n, v) in headers {
        out += &format!("{n}: {v}\r\n");
    }
    w.write_all((out + "\r\n").as_bytes())
}

// Err if the client closed the connection (a page stream's client sends nothing while it reads).
pub fn check_open(s: &TcpStream) -> io::Result<()> {
    s.set_nonblocking(true)?;
    let peeked = s.peek(&mut [0; 1]);
    s.set_nonblocking(false)?;
    match peeked {
        Ok(0) => Err(io::ErrorKind::ConnectionAborted.into()),
        Err(e) if e.kind() != io::ErrorKind::WouldBlock => Err(e),
        _ => Ok(()),
    }
}

// One chunk; an empty one ends the response.
pub fn chunk(w: &mut impl Write, data: &[u8]) -> io::Result<()> {
    let mut out = format!("{:x}\r\n", data.len()).into_bytes();
    out.extend_from_slice(data);
    out.extend_from_slice(b"\r\n");
    w.write_all(&out)
}
