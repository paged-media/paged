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

//! The server end to end over real sockets, with a client written byte by
//! byte: keep-alive and connection identity, chunked bodies,
//! `Expect: 100-continue`, HTTP/1.0, the body limit and timeouts, mounts and
//! several listeners, a panicking service, graceful shutdown, the log.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use paged_serve::{
    Config, ConnectionCtx, InstanceInfo, Isolation, Log, Pool, PoolConfig, Rejection, Request,
    RequestLog, Response, Routes, Server, Service, Worker,
};

/// Answers `conn=<id> n=<requests on it> seen=<slot> body=<body>`; panics on
/// a body of `panic`.
struct Echo;

#[derive(Default)]
struct Seen(u32);

impl Service for Echo {
    fn name(&self) -> &str {
        "echo"
    }
    fn call(&self, request: Request, conn: &mut ConnectionCtx) -> Response {
        if request.body == b"panic" {
            panic!("a bug in the service");
        }
        let seen = conn.slot_or_insert_with(Seen::default);
        seen.0 += 1;
        let seen = seen.0;
        Response::text(
            200,
            format!(
                "conn={} n={} seen={seen} mount={} sub={} body={}",
                conn.id().0,
                conn.requests(),
                request.mount,
                request.sub_path(),
                String::from_utf8_lossy(&request.body)
            ),
        )
    }
    fn max_body(&self) -> usize {
        1024
    }
    fn reject(&self, why: &Rejection) -> Response {
        Response::text(why.status(), format!("echo refuses: {why}"))
    }
}

struct Other;

impl Service for Other {
    fn name(&self) -> &str {
        "other"
    }
    fn call(&self, request: Request, _: &mut ConnectionCtx) -> Response {
        Response::text(200, format!("other {}", request.path)).closing()
    }
}

/// A response as read off the socket: status, headers (lower-case names),
/// body by its content-length.
#[derive(Debug)]
struct Answer {
    line: String,
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
}

impl Answer {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }
}

fn read_answer(r: &mut BufReader<TcpStream>) -> Option<Answer> {
    let mut line = String::new();
    if r.read_line(&mut line).ok()? == 0 {
        return None;
    }
    let line = line.trim_end().to_string();
    let status = line.split_whitespace().nth(1)?.parse().ok()?;
    let mut headers = Vec::new();
    loop {
        let mut h = String::new();
        r.read_line(&mut h).ok()?;
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        let (k, v) = h.split_once(':')?;
        headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
    }
    let len: usize = headers
        .iter()
        .find(|(k, _)| k == "content-length")
        .and_then(|(_, v)| v.parse().ok())
        .unwrap_or(0);
    let mut body = vec![0u8; len];
    r.read_exact(&mut body).ok()?;
    Some(Answer {
        line,
        status,
        headers,
        body: String::from_utf8_lossy(&body).into_owned(),
    })
}

struct Client {
    w: TcpStream,
    r: BufReader<TcpStream>,
}

impl Client {
    fn connect(addr: SocketAddr) -> Client {
        let w = TcpStream::connect(addr).unwrap();
        w.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        let r = BufReader::new(w.try_clone().unwrap());
        Client { w, r }
    }
    fn send(&mut self, bytes: &[u8]) {
        self.w.write_all(bytes).unwrap();
    }
    fn post(&mut self, path: &str, body: &str) -> Answer {
        self.send(
            format!(
                "POST {path} HTTP/1.1\r\nhost: x\r\ncontent-length: {}\r\n\r\n{body}",
                body.len()
            )
            .as_bytes(),
        );
        self.answer()
    }
    fn answer(&mut self) -> Answer {
        read_answer(&mut self.r).expect("an answer")
    }
    /// Whether the server closed the connection (EOF before any byte).
    fn closed(&mut self) -> bool {
        let mut b = [0u8; 1];
        matches!(self.r.read(&mut b), Ok(0))
    }
}

fn start(config: Config) -> paged_serve::ServerHandle {
    Server::new(config)
        .listen(
            ("127.0.0.1", 0),
            Routes::new()
                .mount("/echo", Arc::new(Echo))
                .fallback(Arc::new(Other)),
        )
        .unwrap()
        .start()
        .unwrap()
}

fn quiet() -> Config {
    Config {
        log: Log::Off,
        ..Config::default()
    }
}

#[test]
fn keep_alive_keeps_one_identity_and_its_state() {
    let server = start(quiet());
    let addr = server.local_addrs()[0];
    let mut a = Client::connect(addr);
    let first = a.post("/echo", "one");
    assert_eq!(first.status, 200, "{first:?}");
    let second = a.post("/echo/x", "two");
    let id = |b: &str| b.split_whitespace().next().unwrap().to_string();
    assert_eq!(id(&first.body), id(&second.body), "one connection, one id");
    assert!(second.body.contains(" n=2 seen=2 "), "{}", second.body);
    assert!(
        second.body.contains("mount=/echo sub=/x"),
        "{}",
        second.body
    );

    let mut b = Client::connect(addr);
    let other = b.post("/echo", "three");
    assert_ne!(
        id(&other.body),
        id(&first.body),
        "another connection, another id"
    );
    assert!(other.body.contains(" n=1 seen=1 "), "{}", other.body);
}

#[test]
fn chunked_bodies_are_read_whole() {
    let server = start(quiet());
    let mut c = Client::connect(server.local_addrs()[0]);
    c.send(b"POST /echo HTTP/1.1\r\nhost: x\r\ntransfer-encoding: chunked\r\n\r\n4\r\nchun\r\n3\r\nked\r\n0\r\n\r\n");
    let a = c.answer();
    assert_eq!(a.status, 200);
    assert!(a.body.ends_with("body=chunked"), "{}", a.body);
    // The connection carries on after a chunked request.
    assert!(c.post("/echo", "next").body.contains(" n=2 "));
}

#[test]
fn expect_continue_is_answered_before_the_body() {
    let server = start(quiet());
    let mut c = Client::connect(server.local_addrs()[0]);
    c.send(b"POST /echo HTTP/1.1\r\nhost: x\r\ncontent-length: 5\r\nexpect: 100-continue\r\n\r\n");
    let go = c.answer();
    assert_eq!(go.status, 100, "{go:?}");
    c.send(b"hello");
    let a = c.answer();
    assert_eq!(a.status, 200);
    assert!(a.body.ends_with("body=hello"));

    // A body over the limit is refused without the go-ahead.
    let mut c = Client::connect(server.local_addrs()[0]);
    c.send(
        b"POST /echo HTTP/1.1\r\nhost: x\r\ncontent-length: 5000\r\nexpect: 100-continue\r\n\r\n",
    );
    let a = c.answer();
    assert_eq!(a.status, 413, "{a:?}");
    assert!(
        a.body.starts_with("echo refuses:"),
        "the service shapes it: {}",
        a.body
    );
    assert_eq!(a.header("connection"), Some("close"));
}

#[test]
fn http_1_0_is_answered_and_closed() {
    let server = start(quiet());
    let mut c = Client::connect(server.local_addrs()[0]);
    c.send(b"POST /echo HTTP/1.0\r\ncontent-length: 3\r\n\r\nold");
    let a = c.answer();
    assert_eq!(a.status, 200);
    assert!(a.line.starts_with("HTTP/1.0 200"), "{}", a.line);
    assert!(a.body.ends_with("body=old"));
    assert!(c.closed(), "an HTTP/1.0 request without keep-alive closes");

    let mut c = Client::connect(server.local_addrs()[0]);
    c.send(b"GET /echo HTTP/1.0\r\nconnection: keep-alive\r\n\r\n");
    assert_eq!(c.answer().status, 200);
    c.send(b"GET /echo HTTP/1.0\r\nconnection: keep-alive\r\n\r\n");
    assert!(c.answer().body.contains(" n=2 "), "kept alive when asked");
}

#[test]
fn a_chunked_body_over_the_limit_is_refused() {
    let server = start(quiet());
    let mut c = Client::connect(server.local_addrs()[0]);
    let chunk = "x".repeat(800);
    c.send(
        format!(
            "POST /echo HTTP/1.1\r\nhost: x\r\ntransfer-encoding: chunked\r\n\r\n{:x}\r\n{chunk}\r\n{:x}\r\n{chunk}\r\n0\r\n\r\n",
            chunk.len(),
            chunk.len()
        )
        .as_bytes(),
    );
    let a = c.answer();
    assert_eq!(a.status, 413, "{a:?}");
    assert!(c.closed());
}

#[test]
fn a_body_that_stops_arriving_times_out() {
    let server = start(Config {
        body_timeout: Duration::from_millis(300),
        ..quiet()
    });
    let mut c = Client::connect(server.local_addrs()[0]);
    c.send(b"POST /echo HTTP/1.1\r\nhost: x\r\ncontent-length: 10\r\n\r\nabc");
    let a = c.answer();
    assert_eq!(a.status, 408, "{a:?}");
    assert!(c.closed());
}

#[test]
fn a_silent_connection_is_closed_after_the_header_timeout() {
    let server = start(Config {
        header_timeout: Duration::from_millis(300),
        ..quiet()
    });
    let mut c = Client::connect(server.local_addrs()[0]);
    assert_eq!(c.post("/echo", "a").status, 200);
    // Idle on a kept-alive connection longer than the header timeout.
    std::thread::sleep(Duration::from_millis(800));
    assert!(c.closed(), "an idle keep-alive connection is closed");
}

#[test]
fn the_fallback_answers_and_may_close() {
    let server = start(quiet());
    let mut c = Client::connect(server.local_addrs()[0]);
    let a = c.post("/elsewhere?x=1", "");
    assert_eq!(a.status, 200);
    assert_eq!(a.body, "other /elsewhere");
    assert_eq!(a.header("connection"), Some("close"));
    assert!(c.closed(), "the service asked to close");
}

#[test]
fn no_route_is_404() {
    let server = Server::new(quiet())
        .listen(
            ("127.0.0.1", 0),
            Routes::new().mount("/echo", Arc::new(Echo)),
        )
        .unwrap()
        .start()
        .unwrap();
    let mut c = Client::connect(server.local_addrs()[0]);
    assert_eq!(c.post("/nothing", "").status, 404);
    assert_eq!(c.post("/echo", "still here").status, 200);
}

#[test]
fn a_panicking_service_answers_500_and_the_server_goes_on() {
    let server = start(quiet());
    let addr = server.local_addrs()[0];
    let mut c = Client::connect(addr);
    let a = c.post("/echo", "panic");
    assert_eq!(a.status, 500);
    assert!(!a.body.contains("a bug"), "the panic stays in the log");
    let mut c = Client::connect(addr);
    assert_eq!(c.post("/echo", "fine").status, 200);
}

#[test]
fn several_listeners_route_on_their_own() {
    let server = Server::new(quiet())
        .listen(("127.0.0.1", 0), Routes::new().fallback(Arc::new(Echo)))
        .unwrap()
        .listen(("127.0.0.1", 0), Routes::new().fallback(Arc::new(Other)))
        .unwrap()
        .start()
        .unwrap();
    let [a, b] = server.local_addrs() else {
        panic!("two listeners")
    };
    assert_ne!(a.port(), b.port());
    assert!(Client::connect(*a)
        .post("/p", "x")
        .body
        .starts_with("conn="));
    assert_eq!(Client::connect(*b).post("/p", "x").body, "other /p");
}

#[test]
fn an_address_in_use_fails_at_listen() {
    let held = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = held.local_addr().unwrap().port();
    let err = Server::new(quiet())
        .listen(("127.0.0.1", port), Routes::new())
        .err()
        .expect("the port is held");
    assert_eq!(err.kind(), std::io::ErrorKind::AddrInUse);
}

/// A service that waits on an instance: the pool behind a service.
struct Slow {
    pool: Pool,
}

/// Counts its calls, each taking 300 ms; tells `started` when one starts.
struct Counter {
    n: u32,
    started: std::sync::mpsc::SyncSender<()>,
}

impl Worker for Counter {
    fn call(&mut self, _: &[u8]) -> Vec<u8> {
        let _ = self.started.try_send(());
        std::thread::sleep(Duration::from_millis(300));
        self.n += 1;
        self.n.to_string().into_bytes()
    }
}

impl Service for Slow {
    fn name(&self) -> &str {
        "slow"
    }
    fn call(&self, _: Request, _: &mut ConnectionCtx) -> Response {
        match self.pool.call(Vec::new()) {
            Ok(n) => Response::text(200, String::from_utf8_lossy(&n).into_owned()),
            Err(e) => Response::text(503, e.to_string()),
        }
    }
}

#[test]
fn shutdown_lets_the_call_in_flight_finish_then_stops() {
    let (started, call_started) = std::sync::mpsc::sync_channel(1);
    let pool = Pool::start(
        PoolConfig::default(),
        Isolation::Thread(Arc::new(move |_: &InstanceInfo| {
            Ok(Box::new(Counter {
                n: 0,
                started: started.clone(),
            }) as Box<dyn Worker>)
        })),
    )
    .unwrap();
    let server = Server::new(quiet())
        .listen(
            ("127.0.0.1", 0),
            Routes::new().fallback(Arc::new(Slow { pool })),
        )
        .unwrap()
        .start()
        .unwrap();
    let addr = server.local_addrs()[0];
    let mut idle = Client::connect(addr);
    let mut busy = Client::connect(addr);
    busy.send(b"GET / HTTP/1.1\r\nhost: x\r\n\r\n");
    call_started
        .recv_timeout(Duration::from_secs(30))
        .expect("the call starts on the instance");
    let stopping = std::thread::spawn(move || {
        server.shutdown();
        server.join();
    });
    let a = busy.answer();
    assert_eq!(
        (a.status, a.body.as_str()),
        (200, "1"),
        "the call in flight is answered"
    );
    assert!(idle.closed(), "an idle connection is closed");
    stopping.join().unwrap();
    assert!(
        TcpStream::connect(addr).is_err(),
        "nothing listens after the shutdown"
    );
}

#[test]
fn every_request_is_logged() {
    let lines: Arc<Mutex<Vec<RequestLog>>> = Arc::default();
    let sink = lines.clone();
    let server = start(Config {
        log: Log::With(Arc::new(move |l: &RequestLog| {
            sink.lock().unwrap().push(l.clone())
        })),
        ..Config::default()
    });
    let mut c = Client::connect(server.local_addrs()[0]);
    c.post("/echo", "abc");
    c.post("/zzz", "");
    drop(server);
    let lines = lines.lock().unwrap();
    assert_eq!(lines.len(), 2);
    assert_eq!(
        (
            lines[0].service.as_str(),
            lines[0].status,
            lines[0].bytes_in
        ),
        ("echo", 200, 3)
    );
    assert_eq!(lines[0].conn, lines[1].conn);
    assert_eq!(
        (lines[1].service.as_str(), lines[1].path.as_str()),
        ("other", "/zzz")
    );
    assert!(lines[0].to_json().starts_with("{\"event\":\"request\""));
}

/// Engine ADR 1366: a listener holds at most `max_connections`; one more
/// is answered 503 at once and closed, and a place comes free when one of
/// the held connections closes.
#[test]
fn a_listener_past_its_connections_answers_503_at_once() {
    let server = start(Config {
        max_connections: 2,
        ..quiet()
    });
    let addr = server.local_addrs()[0];
    // Answered, so accepted and counted; kept alive, so still held.
    let mut a = Client::connect(addr);
    assert_eq!(a.post("/echo", "a").status, 200);
    let mut b = Client::connect(addr);
    assert_eq!(b.post("/echo", "b").status, 200);
    let mut c = Client::connect(addr);
    let refused = c.answer();
    assert_eq!(refused.status, 503, "{refused:?}");
    assert_eq!(refused.header("connection"), Some("close"));
    assert!(c.closed());
    // The held ones still answer.
    assert_eq!(a.post("/echo", "again").status, 200);
    drop(b);
    // The server sees the close in its own time: a place comes free.
    let deadline = std::time::Instant::now() + Duration::from_secs(30);
    loop {
        let mut d = Client::connect(addr);
        d.send(b"POST /echo HTTP/1.1\r\nhost: x\r\ncontent-length: 1\r\n\r\nd");
        let answer = d.answer();
        if answer.status == 200 {
            break;
        }
        assert_eq!(answer.status, 503);
        assert!(std::time::Instant::now() < deadline, "no place came free");
        std::thread::yield_now();
    }
}

/// A request head larger than `max_head`, or with more fields than
/// `max_headers`, is answered 431 before any service sees it.
#[test]
fn a_request_head_past_the_limits_is_refused() {
    let server = start(Config {
        max_head: 16 * 1024,
        ..quiet()
    });
    let addr = server.local_addrs()[0];
    let mut c = Client::connect(addr);
    let big = "x".repeat(20 * 1024);
    c.send(
        format!("POST /echo HTTP/1.1\r\nhost: x\r\nx-big: {big}\r\ncontent-length: 0\r\n\r\n")
            .as_bytes(),
    );
    let answer = c.answer();
    assert_eq!(answer.status, 431, "{answer:?}");
    let mut c = Client::connect(addr);
    let small = "x".repeat(8 * 1024);
    c.send(
        format!("POST /echo HTTP/1.1\r\nhost: x\r\nx-small: {small}\r\ncontent-length: 1\r\n\r\nk")
            .as_bytes(),
    );
    assert_eq!(c.answer().status, 200, "a head within the limit");
    let mut c = Client::connect(addr);
    let many: String = (0..150).map(|i| format!("x-h{i}: v\r\n")).collect();
    c.send(format!("POST /echo HTTP/1.1\r\nhost: x\r\n{many}content-length: 0\r\n\r\n").as_bytes());
    let answer = c.answer();
    assert_eq!(answer.status, 431, "more fields than allowed: {answer:?}");
}

/// Asks for a key, and says how many bodies it was given.
struct Keyed(Arc<Mutex<Vec<usize>>>);

impl Service for Keyed {
    fn name(&self) -> &str {
        "keyed"
    }
    fn authorize(&self, head: &Request) -> Option<Response> {
        assert!(head.body.is_empty());
        let key = head.headers.iter().any(|(k, v)| k == "key" && v == "k");
        (!key).then(|| Response::text(401, "no key"))
    }
    fn call(&self, request: Request, _: &mut ConnectionCtx) -> Response {
        self.0.lock().unwrap().push(request.body.len());
        if request.body.starts_with(b"hold") {
            std::thread::sleep(Duration::from_millis(1500));
        }
        Response::text(200, "called")
    }
    fn max_body(&self) -> usize {
        1000
    }
    fn overloaded(&self) -> Response {
        Response::text(503, "full of bodies")
    }
}

fn keyed(config: Config) -> (paged_serve::ServerHandle, Arc<Mutex<Vec<usize>>>) {
    let seen = Arc::default();
    let service = Arc::new(Keyed(Arc::clone(&seen)));
    let server = Server::new(config)
        .listen("127.0.0.1:0", Routes::new().fallback(service))
        .unwrap()
        .start()
        .unwrap();
    (server, seen)
}

fn answer(reader: &mut BufReader<TcpStream>) -> String {
    let mut head = String::new();
    while !head.ends_with("\r\n\r\n") {
        assert!(reader.read_line(&mut head).unwrap() > 0, "closed: {head}");
    }
    let length = head
        .lines()
        .find_map(|l| l.strip_prefix("content-length: "))
        .map_or(0, |n| n.parse().unwrap());
    let mut body = vec![0; length];
    reader.read_exact(&mut body).unwrap();
    head + &String::from_utf8(body).unwrap()
}

fn connect(server: &paged_serve::ServerHandle) -> BufReader<TcpStream> {
    let stream = TcpStream::connect(server.local_addrs()[0]).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(20)))
        .unwrap();
    BufReader::new(stream)
}

/// The head alone refuses a request without a key: its body never has to
/// arrive, a small one is read past, and the connection goes on.
#[test]
fn a_request_is_refused_before_its_body_is_read() {
    let (server, seen) = keyed(Config {
        log: Log::Off,
        ..Config::default()
    });
    let mut c = connect(&server);
    c.get_mut()
        .write_all(b"POST / HTTP/1.1\r\nhost: x\r\ncontent-length: 5\r\n\r\nhello")
        .unwrap();
    let refused = answer(&mut c);
    assert!(refused.starts_with("HTTP/1.1 401"), "{refused}");
    assert!(!refused.contains("connection: close"), "{refused}");
    c.get_mut()
        .write_all(b"POST / HTTP/1.1\r\nhost: x\r\nkey: k\r\ncontent-length: 5\r\n\r\nhello")
        .unwrap();
    assert!(answer(&mut c).ends_with("called"));
    assert_eq!(*seen.lock().unwrap(), [5]);
    // A body that does not come, and one the client asks about first.
    for expect in ["", "expect: 100-continue\r\n"] {
        let mut c = connect(&server);
        let head = format!("POST / HTTP/1.1\r\nhost: x\r\n{expect}content-length: 900\r\n\r\n");
        c.get_mut().write_all(head.as_bytes()).unwrap();
        let refused = answer(&mut c);
        assert!(refused.starts_with("HTTP/1.1 401"), "{refused}");
        assert!(refused.contains("connection: close"), "{refused}");
    }
    assert_eq!(seen.lock().unwrap().len(), 1);
}

/// The bodies of the requests being answered count against the server's
/// limit, and are given back with the answer.
#[test]
fn the_bodies_held_are_bounded_together() {
    let (server, seen) = keyed(Config {
        max_body_bytes: 1000,
        log: Log::Off,
        ..Config::default()
    });
    let post = |c: &mut BufReader<TcpStream>, body: &[u8], chunked: bool| {
        let length = if chunked {
            "transfer-encoding: chunked".to_string()
        } else {
            format!("content-length: {}", body.len())
        };
        let head = format!("POST / HTTP/1.1\r\nhost: x\r\nkey: k\r\n{length}\r\n\r\n");
        let mut sent = head.into_bytes();
        if chunked {
            sent.extend(format!("{:x}\r\n", body.len()).bytes());
            sent.extend_from_slice(body);
            sent.extend_from_slice(b"\r\n0\r\n\r\n");
        } else {
            sent.extend_from_slice(body);
        }
        c.get_mut().write_all(&sent).unwrap();
    };
    let mut held = b"hold".to_vec();
    held.resize(900, b'x');
    let mut first = connect(&server);
    post(&mut first, &held, false);
    while seen.lock().unwrap().is_empty() {
        std::thread::sleep(Duration::from_millis(5));
    }
    for chunked in [false, true] {
        let mut c = connect(&server);
        post(&mut c, &[b'y'; 200], chunked);
        let refused = answer(&mut c);
        assert!(refused.starts_with("HTTP/1.1 503"), "{refused}");
        assert!(refused.ends_with("full of bodies"), "{refused}");
    }
    let mut small = connect(&server);
    post(&mut small, b"y", false);
    assert!(answer(&mut small).ends_with("called"));
    assert!(answer(&mut first).ends_with("called"));
    let mut after = connect(&server);
    post(&mut after, &[b'y'; 1000], false);
    assert!(answer(&mut after).ends_with("called"));
}
