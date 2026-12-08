/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! A local stand-in for a storage service's presigned URLs, for the tests
//! of the job API and its adapters: a GET answers a file put there, a PUT
//! keeps its body, and a path can redirect, stall or answer an error. It
//! speaks just enough HTTP/1.1 for one request a connection, on the
//! loopback address, with no dependency; it is not a server of paged's
//! (those are `paged-serve`'s) and nothing of the product starts it.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// One request the stub saw.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Seen {
    pub method: String,
    /// The path and query, as sent.
    pub target: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Seen {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

#[derive(Default)]
struct State {
    files: BTreeMap<String, Vec<u8>>,
    redirects: BTreeMap<String, String>,
    stalls: BTreeMap<String, Duration>,
    statuses: BTreeMap<String, u16>,
    seen: Vec<Seen>,
}

/// The stub, serving until dropped.
pub struct Stub {
    addr: SocketAddr,
    state: Arc<Mutex<State>>,
    stop: Arc<AtomicBool>,
}

fn path_of(target: &str) -> &str {
    target.split('?').next().unwrap_or(target)
}

impl Stub {
    /// A stub on a free loopback port.
    pub fn start() -> Stub {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind the stub");
        let addr = listener.local_addr().expect("the stub's address");
        let state = Arc::new(Mutex::new(State::default()));
        let stop = Arc::new(AtomicBool::new(false));
        let (s, st) = (state.clone(), stop.clone());
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                if st.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(conn) = conn else { continue };
                let s = s.clone();
                std::thread::spawn(move || {
                    let _ = answer(conn, &s);
                });
            }
        });
        Stub { addr, state, stop }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// `http://127.0.0.1:<port><path>`.
    pub fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.addr)
    }

    /// `http://localhost:<port><path>`: the same stub under a name.
    pub fn named_url(&self, path: &str) -> String {
        format!("http://localhost:{}{path}", self.addr.port())
    }

    pub fn origin(&self) -> String {
        format!("http://{}", self.addr)
    }

    /// GET `path` answers `bytes`.
    pub fn file(&self, path: &str, bytes: impl Into<Vec<u8>>) {
        self.lock().files.insert(path.to_string(), bytes.into());
    }

    /// GET `path` answers 302 to `location`.
    pub fn redirect(&self, path: &str, location: &str) {
        self.lock()
            .redirects
            .insert(path.to_string(), location.to_string());
    }

    /// `path` answers after `delay`.
    pub fn stall(&self, path: &str, delay: Duration) {
        self.lock().stalls.insert(path.to_string(), delay);
    }

    /// `path` answers `status` (and no body).
    pub fn status(&self, path: &str, status: u16) {
        self.lock().statuses.insert(path.to_string(), status);
    }

    /// What a PUT left at `path`.
    pub fn uploaded(&self, path: &str) -> Option<Vec<u8>> {
        self.lock()
            .seen
            .iter()
            .rev()
            .find(|s| s.method == "PUT" && path_of(&s.target) == path)
            .map(|s| s.body.clone())
    }

    /// Every request, in order.
    pub fn seen(&self) -> Vec<Seen> {
        self.lock().seen.clone()
    }
}

impl Drop for Stub {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        // Wake the accept loop.
        let _ = TcpStream::connect(self.addr);
    }
}

fn answer(conn: TcpStream, state: &Mutex<State>) -> std::io::Result<()> {
    conn.set_read_timeout(Some(Duration::from_secs(30)))?;
    let mut reader = BufReader::new(conn.try_clone()?);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_string();
    let target = parts.next().unwrap_or_default().to_string();
    let mut headers = Vec::new();
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h)? == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if let Some((k, v)) = h.trim_end().split_once(':') {
            headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
    }
    let header = |name: &str| {
        headers
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.clone())
    };
    let mut body = Vec::new();
    if let Some(n) = header("content-length").and_then(|v| v.parse::<usize>().ok()) {
        body.resize(n, 0);
        reader.read_exact(&mut body)?;
    } else if header("transfer-encoding").is_some_and(|v| v.eq_ignore_ascii_case("chunked")) {
        loop {
            let mut size = String::new();
            reader.read_line(&mut size)?;
            let n = usize::from_str_radix(size.trim().split(';').next().unwrap_or("0"), 16)
                .unwrap_or(0);
            let mut chunk = vec![0; n + 2];
            reader.read_exact(&mut chunk)?;
            if n == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..n]);
        }
    }
    let path = path_of(&target).to_string();
    let (stall, redirect, status, file) = {
        let mut s = state.lock().unwrap_or_else(|p| p.into_inner());
        s.seen.push(Seen {
            method: method.clone(),
            target: target.clone(),
            headers: headers.clone(),
            body: body.clone(),
        });
        (
            s.stalls.get(&path).copied(),
            s.redirects.get(&path).cloned(),
            s.statuses.get(&path).copied(),
            s.files.get(&path).cloned(),
        )
    };
    if let Some(d) = stall {
        std::thread::sleep(d);
    }
    let mut out = conn;
    let respond = |out: &mut TcpStream, status: u16, extra: &str, body: &[u8]| {
        let head = format!(
            "HTTP/1.1 {status} X\r\ncontent-length: {}\r\nconnection: close\r\n{extra}\r\n",
            body.len()
        );
        out.write_all(head.as_bytes())?;
        out.write_all(body)?;
        out.flush()
    };
    if let Some(status) = status {
        return respond(&mut out, status, "", b"");
    }
    if let Some(to) = redirect {
        return respond(&mut out, 302, &format!("location: {to}\r\n"), b"");
    }
    match method.as_str() {
        "PUT" => respond(&mut out, 200, "", b""),
        "GET" => match file {
            Some(bytes) => respond(
                &mut out,
                200,
                "content-type: application/octet-stream\r\n",
                &bytes,
            ),
            None => respond(&mut out, 404, "", b"not found"),
        },
        _ => respond(&mut out, 405, "", b""),
    }
}
