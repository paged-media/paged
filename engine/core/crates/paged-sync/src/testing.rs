/*
 * This file is part of paged (https://paged.media): paged.server, the optional
 * remote for paged repositories.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! A server in this process: the sync routes of paged.server over
//! repositories in memory, with every exchange recorded. Tests of a client
//! run against it, and what one client exchanged is what the other is held
//! to (`tests/protocol.json`). The Worker itself is tested by
//! `paged-server-tests`.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use paged_repo::{
    missing, pack_of, reachable, read_records, Ctx, Error, Hash, MemoryStore, Policy, Repo, Store,
};
use serde_json::{json, Value};

/// Who [`TOKEN`] signs in.
pub const OWNER: &str = "user:dev";
/// The one token the server knows.
pub const TOKEN: &str = "dev-token";

/// A body as it travelled.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Body {
    None,
    Json(Value),
    Bytes(Vec<u8>),
}

/// One request and its answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Exchange {
    pub method: String,
    pub path: String,
    pub request: Body,
    pub status: u16,
    pub answer: Body,
}

#[derive(Default)]
struct State {
    repos: BTreeMap<String, Repo<MemoryStore>>,
    exchanges: Vec<Exchange>,
}

pub struct TestServer {
    pub url: String,
    state: Arc<Mutex<State>>,
    ended: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl TestServer {
    pub fn start() -> std::io::Result<TestServer> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let url = format!("http://{}", listener.local_addr()?);
        let state = Arc::new(Mutex::new(State::default()));
        let ended = Arc::new(AtomicBool::new(false));
        let thread = std::thread::spawn({
            let (state, ended) = (state.clone(), ended.clone());
            move || {
                for stream in listener.incoming() {
                    if ended.load(Ordering::SeqCst) {
                        return;
                    }
                    if let Ok(stream) = stream {
                        // A client that went away has nothing to be told.
                        let _ = serve(stream, &state);
                    }
                }
            }
        });
        Ok(TestServer {
            url,
            state,
            ended,
            thread: Some(thread),
        })
    }

    /// What was exchanged since the last call.
    pub fn exchanges(&self) -> Vec<Exchange> {
        std::mem::take(&mut self.state.lock().expect("the server's state").exchanges)
    }

    /// The head of `ref_name` in the repository `repo` (or `workspace/repo`).
    pub fn head(&self, repo: &str, ref_name: &str) -> Option<Hash> {
        let state = self.state.lock().expect("the server's state");
        state.repos.get(repo)?.head(ref_name)
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        self.ended.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(self.url.trim_start_matches("http://"));
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn serve(stream: TcpStream, state: &Mutex<State>) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut words = line.split_whitespace().map(String::from);
    let (Some(method), Some(path)) = (words.next(), words.next()) else {
        return Ok(());
    };
    let (mut length, mut signed_in) = (0, false);
    loop {
        let mut header = String::new();
        if reader.read_line(&mut header)? == 0 || header.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = header.split_once(':') {
            match name.to_ascii_lowercase().as_str() {
                "content-length" => length = value.trim().parse().unwrap_or(0),
                "authorization" => signed_in = value.trim() == format!("Bearer {TOKEN}"),
                _ => {}
            }
        }
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    let request = match body {
        b if b.is_empty() => Body::None,
        b if path.ends_with("/objects") => Body::Bytes(b),
        b => Body::Json(serde_json::from_slice(&b).unwrap_or_default()),
    };

    let mut state = state.lock().expect("the server's state");
    let (status, answer) = if signed_in {
        route(&mut state.repos, &method, &path, &request).unwrap_or_else(|e| problem(e.problem()))
    } else {
        problem((401, "Sign in", "no such token".into()))
    };
    let (kind, bytes) = match &answer {
        Body::None => ("application/json", Vec::new()),
        Body::Json(v) => ("application/json", v.to_string().into_bytes()),
        Body::Bytes(b) => ("application/octet-stream", b.clone()),
    };
    state.exchanges.push(Exchange {
        method,
        path,
        request,
        status,
        answer,
    });
    let mut stream = reader.into_inner();
    write!(
        stream,
        "HTTP/1.1 {status} -\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
        bytes.len()
    )?;
    stream.write_all(&bytes)
}

fn problem((status, title, detail): (u16, &str, String)) -> (u16, Body) {
    (
        status,
        Body::Json(json!({ "title": title, "detail": detail })),
    )
}

fn hashes(v: &Value) -> Vec<Hash> {
    let list = v.as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter_map(|h| Hash::from_hex(h.as_str()?))
        .collect()
}

fn route(
    repos: &mut BTreeMap<String, Repo<MemoryStore>>,
    method: &str,
    path: &str,
    request: &Body,
) -> Result<(u16, Body), Error> {
    let no_repository = || problem((404, "Not found", "no such repository".into()));
    let parts: Vec<&str> = path.trim_start_matches("/v1/").splitn(5, '/').collect();
    let (name, route) = match parts[..] {
        ["r", repo, ..] => (repo.to_string(), parts[2..].join("/")),
        ["w", ws, "r", repo, route] => (format!("{ws}/{repo}"), route.to_string()),
        _ => return Ok(no_repository()),
    };
    let none = Value::Null;
    let body = match request {
        Body::Json(v) => v,
        _ => &none,
    };
    if method == "GET" || route == "fetch" {
        let Some(repo) = repos.get(&name) else {
            return Ok(no_repository());
        };
        return Ok(match (method, &route[..]) {
            ("GET", "refs") => {
                let refs: BTreeMap<String, String> = repo
                    .store
                    .refs()
                    .into_iter()
                    .map(|(name, at)| (name, at.to_hex()))
                    .collect();
                (200, Body::Json(json!(refs)))
            }
            ("POST", "fetch") => {
                let have = hashes(&body["have"]);
                let want = hashes(&json!([body["want"]]));
                let objects = reachable(&repo.store, &want, |c| {
                    have.contains(c) && repo.store.has(c)
                })?;
                (200, Body::Bytes(pack_of(&repo.store, &objects)?))
            }
            _ => problem((404, "Not found", format!("no route {route}"))),
        });
    }
    let repo = repos
        .entry(name)
        .or_insert_with(|| Repo::new(MemoryStore::default(), Ok(Policy::local(OWNER))));
    let ctx = Ctx::human(OWNER, 1);
    Ok(match (method, &route[..], request) {
        ("POST", "have", _) => {
            let lacks: Vec<String> = missing(&repo.store, &hashes(body))
                .iter()
                .map(Hash::to_hex)
                .collect();
            (200, Body::Json(json!(lacks)))
        }
        ("PUT", "objects", Body::Bytes(pack)) => {
            let mut stored = 0;
            for (kind, hash, bytes) in read_records(pack)? {
                if !repo.store.has(&hash) {
                    repo.store.put(kind, hash, bytes);
                    stored += 1;
                }
            }
            (200, Body::Json(json!({ "stored": stored })))
        }
        ("POST", r, _) if r.starts_with("refs/") => {
            let at = |key: &str| hashes(&json!([body[key]])).first().copied();
            let name = r.trim_start_matches("refs/");
            repo.receive(
                BTreeMap::new(),
                name,
                at("expected"),
                at("new"),
                &ctx,
                false,
            )?;
            (200, Body::Json(json!({ "ref": name, "at": body["new"] })))
        }
        _ => problem((404, "Not found", format!("no route {route}"))),
    })
}
