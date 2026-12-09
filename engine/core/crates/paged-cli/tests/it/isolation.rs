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

//! The process model end to end through the `paged` binary (engine ADRs
//! 1328, 1329): `paged serve` and `paged ids serve` run their instances as
//! child processes; a call that crashes its instance (a panic, an abort,
//! a stack overflow), or does not answer within `--script-timeout`, is
//! answered with an error, the instance starts again, and the next call
//! runs. The crashes are injected (`PAGED_SERVE_FAULTS=1`, a marker in the
//! call). Sessions stay on their instance across processes; the admin
//! endpoint answers `ping` and `kill`.
//!
//! No assertion here races a clock (engine ADRs 228, 1365): a crash is the
//! end of the child's connection, so the crash servers run without a
//! deadline, and the one that has one (the hang) is read back from the
//! admin endpoint, its fresh instance polled for, not timed by a call
//! that would race the deadline on a loaded machine.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::process::{Child, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};

use crate::golden::Fx;

/// A server started by the `paged` binary, killed when dropped.
struct Running {
    child: Child,
    lines: Receiver<String>,
    seen: Vec<String>,
}

impl Running {
    fn start(fx: &Fx, args: &[&str]) -> Running {
        let mut child = fx
            .command(env!("CARGO_BIN_EXE_paged"), args)
            .env("PAGED_SERVE_FAULTS", "1")
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn the server");
        let stderr = child.stderr.take().unwrap();
        let (tx, lines) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines() {
                let Ok(line) = line else { return };
                if tx.send(line).is_err() {
                    return;
                }
            }
        });
        Running {
            child,
            lines,
            seen: Vec::new(),
        }
    }

    /// The first line on standard error that holds `marker`.
    fn line(&mut self, marker: &str) -> String {
        if let Some(l) = self.seen.iter().find(|l| l.contains(marker)) {
            return l.clone();
        }
        let deadline = Instant::now() + Duration::from_secs(120);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match self.lines.recv_timeout(left) {
                Ok(l) => {
                    self.seen.push(l.clone());
                    if l.contains(marker) {
                        return l;
                    }
                }
                Err(_) => panic!("no line with {marker:?}; saw {:?}", self.seen),
            }
        }
    }

    /// The address after `marker ` in a line of standard error.
    fn addr(&mut self, marker: &str) -> SocketAddr {
        let line = self.line(marker);
        let rest = &line[line.find(marker).unwrap() + marker.len()..];
        let addr = rest.split_whitespace().next().unwrap_or_default();
        addr.trim_end_matches(':')
            .parse()
            .unwrap_or_else(|e| panic!("{line}: {e}"))
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// One HTTP exchange on a connection of its own: status and body.
fn http(addr: SocketAddr, method: &str, path: &str, ctype: &str, body: &str) -> (u16, String) {
    let mut s = TcpStream::connect(addr).expect("connect");
    s.set_read_timeout(Some(Duration::from_secs(120))).unwrap();
    write!(
        s,
        "{method} {path} HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\ncontent-type: {ctype}\r\ncontent-length: {}\r\n\r\n{body}",
        body.len()
    )
    .unwrap();
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    let status = out
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let body = out
        .split_once("\r\n\r\n")
        .map(|(_, b)| b.to_string())
        .unwrap_or_default();
    (status, body)
}

// ── paged serve ─────────────────────────────────────────────────────

fn run_call(addr: SocketAddr, doc: &str, script: &str) -> (u16, Value) {
    let call = json!({ "file": doc, "script": script });
    let (status, body) = http(addr, "POST", "/run", "application/json", &call.to_string());
    (
        status,
        serde_json::from_str(&body).unwrap_or(Value::String(body)),
    )
}

/// The instances of the admin endpoint at `admin` once `ready` holds of
/// them, polled (the supervisor restarts on its own thread); a panic after
/// two minutes.
fn instances_when(admin: SocketAddr, ready: impl Fn(&[Value]) -> bool) -> Vec<Value> {
    let deadline = Instant::now() + Duration::from_secs(120);
    loop {
        let (status, body) = http(admin, "GET", "/instances", "text/plain", "");
        assert_eq!(status, 200, "{body}");
        let pools: Value = serde_json::from_str(&body).unwrap();
        let instances = pools[0]["instances"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        if ready(&instances) {
            return instances;
        }
        assert!(
            Instant::now() < deadline,
            "the instances never got there: {body}"
        );
        std::thread::sleep(Duration::from_millis(25));
    }
}

/// The `ms` of the instance events `what` a server has logged so far.
fn event_ms(server: &mut Running, what: &str) -> Vec<f64> {
    while let Ok(l) = server.lines.try_recv() {
        server.seen.push(l);
    }
    server
        .seen
        .iter()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|e| e["what"] == what)
        .filter_map(|e| e["ms"].as_f64())
        .collect()
}

#[test]
fn paged_serve_restarts_a_crashed_instance_and_answers_the_next_call() {
    let fx = Fx::new("isolation-serve");
    fx.blank("blank.paged");
    let doc = base64::engine::general_purpose::STANDARD.encode(fx.read("blank.paged"));
    // No `--script-timeout`: nothing here has a deadline to race.
    let mut server = Running::start(&fx, &["serve", "--port", "0", "--instances", "1"]);
    let addr = server.addr("paged engine on ");
    assert!(server.line("instance(s)").contains("(process)"));
    let ok = "console.log('pages', JSON.parse(paged.pages()).length)";
    assert_eq!(run_call(addr, &doc, ok).0, 200);
    for fault in ["panic", "abort", "overflow"] {
        let (status, body) = run_call(addr, &doc, &format!("// paged-fault:{fault}\n1"));
        assert_eq!(status, 500, "{fault}: {body}");
        assert!(
            body["error"]
                .as_str()
                .unwrap()
                .contains("the engine failed on this call"),
            "{body}"
        );
        let (status, body) = run_call(addr, &doc, ok);
        assert_eq!(status, 200, "after {fault}: {body}");
        assert_eq!(body["output"], json!(["[log] pages 1"]), "{body}");
    }
    // A script past the limit is stopped by its own budget (the engine's
    // default, with no supervisor deadline behind it): an error of the
    // call's script, the instance untouched. Which of the budget's limits
    // comes first (the wall clock on a debug build, the loop count on a
    // release one) is the build's speed, not the test's to say.
    let (status, body) = run_call(addr, &doc, "while (true) {}");
    assert_eq!(status, 200, "{body}");
    assert!(
        body["error"]
            .as_str()
            .is_some_and(|e| e.starts_with("runtime budget exceeded")),
        "{body}"
    );
    // Each crash restarted the instance, and the restart is measured.
    let restarts = event_ms(&mut server, "restarted");
    assert_eq!(restarts.len(), 3, "{:?}", server.seen);
    eprintln!("paged serve restarts (ms): {restarts:?}");
}

/// An instance that does not answer at all is killed at its deadline: 504,
/// and a fresh instance takes its place.
#[test]
fn paged_serve_kills_an_instance_past_its_deadline() {
    let fx = Fx::new("isolation-serve-hang");
    fx.blank("blank.paged");
    let doc = base64::engine::general_purpose::STANDARD.encode(fx.read("blank.paged"));
    let mut server = Running::start(
        &fx,
        &[
            "serve",
            "--port",
            "0",
            "--instances",
            "1",
            "--script-timeout",
            "1",
            "--admin-port",
            "0",
        ],
    );
    let addr = server.addr("paged engine on ");
    let admin = server.addr("admin endpoint on ");
    let t0 = Instant::now();
    let (status, body) = run_call(addr, &doc, "// paged-fault:hang\n1");
    assert_eq!(status, 504, "{body}");
    assert!(t0.elapsed() < Duration::from_secs(60));
    let instances = instances_when(admin, |i| {
        i[0]["generation"] == 2 && i[0]["state"] == "idle"
    });
    assert_eq!(instances[0]["timeouts"], 1, "{instances:?}");
    assert_eq!(instances[0]["crashes"], 0, "{instances:?}");
}

// ── paged ids serve ─────────────────────────────────────────────────

fn soap(addr: SocketAddr, session: Option<u32>, body: &str) -> (u16, String) {
    let header = session
        .map(|s| format!("<SOAP-ENV:Header><IDSP:sessionID>{s}</IDSP:sessionID></SOAP-ENV:Header>"))
        .unwrap_or_default();
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:IDSP="http://ns.adobe.com/InDesign/soap/">{header}<SOAP-ENV:Body>{body}</SOAP-ENV:Body></SOAP-ENV:Envelope>"#
    );
    http(addr, "POST", "/service", "text/xml; charset=utf-8", &xml)
}

fn script(text: &str) -> String {
    format!(
        "<IDSP:RunScript><runScriptParameters><scriptText>{text}</scriptText><scriptLanguage>javascript</scriptLanguage></runScriptParameters></IDSP:RunScript>"
    )
}

/// The value of the first `<data>`, or the whole answer.
fn data(answer: &str) -> String {
    answer
        .split("<data")
        .nth(1)
        .and_then(|d| d.split_once('>'))
        .and_then(|(_, d)| d.split("</data>").next())
        .map(str::to_string)
        .unwrap_or_else(|| answer.to_string())
}

#[test]
fn ids_serve_restarts_a_crashed_instance_and_answers_the_next_call() {
    let fx = Fx::new("isolation-ids");
    // No `--script-timeout`: nothing here has a deadline to race.
    let mut server = Running::start(&fx, &["ids", "serve", "-port", "0"]);
    let addr = server.addr("paged ids serve on ");
    assert!(server.line("instance(s)").contains("(process)"));
    let (_, a) = soap(
        addr,
        None,
        &script("$.setenv('who', 'kept'); String($.getenv('who'))"),
    );
    assert_eq!(data(&a), "kept");
    for fault in ["panic", "abort", "overflow"] {
        let (status, answer) = soap(addr, None, &script(&format!("// paged-fault:{fault}\n1")));
        assert_eq!(status, 500, "{fault}: {answer}");
        assert!(answer.contains("SOAP-ENV:Server"), "{answer}");
        assert!(answer.contains("restarted"), "{answer}");
        // A time-out is a fault too: a crash must not read as one.
        assert!(!answer.contains("time limit"), "{fault}: {answer}");
        // A fresh instance: what the last one held is gone, and it answers.
        let (status, answer) = soap(
            addr,
            None,
            &script("String($.getenv('who')) + ' ' + (1 + 1)"),
        );
        assert_eq!(status, 200, "after {fault}: {answer}");
        assert_eq!(data(&answer), "null 2", "after {fault}");
    }
    let restarts = event_ms(&mut server, "restarted");
    assert_eq!(restarts.len(), 3, "{:?}", server.seen);
    eprintln!("ids serve restarts (ms): {restarts:?}");
}

/// A script that never answers is a time-out, not a crash, and its instance
/// is replaced.
#[test]
fn ids_serve_kills_an_instance_past_its_deadline() {
    let fx = Fx::new("isolation-ids-hang");
    let mut server = Running::start(
        &fx,
        &[
            "ids",
            "serve",
            "-port",
            "0",
            "--script-timeout",
            "1",
            "-adminport",
            "0",
        ],
    );
    let addr = server.addr("paged ids serve on ");
    let admin = server.addr("admin endpoint on ");
    let (status, answer) = soap(addr, None, &script("// paged-fault:hang\n1"));
    assert_eq!(status, 500, "{answer}");
    assert!(answer.contains("time limit"), "{answer}");
    let instances = instances_when(admin, |i| {
        i[0]["generation"] == 2 && i[0]["state"] == "idle"
    });
    assert_eq!(instances[0]["timeouts"], 1, "{instances:?}");
    assert_eq!(instances[0]["crashes"], 0, "{instances:?}");
}

/// A kept-alive SOAP connection.
struct Conn {
    w: TcpStream,
    r: BufReader<TcpStream>,
}

impl Conn {
    fn open(addr: SocketAddr) -> Conn {
        let w = TcpStream::connect(addr).unwrap();
        w.set_read_timeout(Some(Duration::from_secs(120))).unwrap();
        let r = BufReader::new(w.try_clone().unwrap());
        Conn { w, r }
    }

    fn call(&mut self, session: Option<u32>, body: &str) -> String {
        let header = session
            .map(|s| {
                format!("<SOAP-ENV:Header><IDSP:sessionID>{s}</IDSP:sessionID></SOAP-ENV:Header>")
            })
            .unwrap_or_default();
        let xml = format!(
            r#"<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:IDSP="http://ns.adobe.com/InDesign/soap/">{header}<SOAP-ENV:Body>{body}</SOAP-ENV:Body></SOAP-ENV:Envelope>"#
        );
        write!(
            self.w,
            "POST /service HTTP/1.1\r\nhost: x\r\ncontent-type: text/xml\r\ncontent-length: {}\r\n\r\n{xml}",
            xml.len()
        )
        .unwrap();
        let mut len = 0;
        loop {
            let mut line = String::new();
            self.r.read_line(&mut line).unwrap();
            let line = line.trim_end();
            if line.is_empty() {
                break;
            }
            if let Some(v) = line.strip_prefix("content-length:") {
                len = v.trim().parse().unwrap();
            }
        }
        let mut body = vec![0; len];
        self.r.read_exact(&mut body).unwrap();
        String::from_utf8(body).unwrap()
    }
}

/// Two sessions on two child instances behind one port stay apart; the
/// admin endpoint reports both processes, answers `ping`, and `kill` stops
/// the server.
#[test]
fn ids_sessions_stay_on_their_instances_and_the_admin_port_stops_the_server() {
    let fx = Fx::new("isolation-ids-sessions");
    let mut server = Running::start(
        &fx,
        &[
            "ids",
            "serve",
            "-port",
            "0",
            "--instances",
            "2",
            "-adminport",
            "0",
        ],
    );
    let addr = server.addr("paged ids serve on ");
    let admin = server.addr("admin endpoint on ");
    let mut a = Conn::open(addr);
    let mut b = Conn::open(addr);
    let id = |answer: String| -> u32 {
        answer
            .split("<sessionID>")
            .nth(1)
            .unwrap()
            .split('<')
            .next()
            .unwrap()
            .parse()
            .unwrap()
    };
    let ia = id(a.call(None, "<IDSP:BeginSession/>"));
    let ib = id(b.call(None, "<IDSP:BeginSession/>"));
    a.call(Some(ia), &script("$.setenv('who', 'a'); 1"));
    b.call(Some(ib), &script("$.setenv('who', 'b'); 1"));
    for _ in 0..2 {
        assert_eq!(
            data(&a.call(Some(ia), &script("String($.getenv('who'))"))),
            "a"
        );
        assert_eq!(
            data(&b.call(Some(ib), &script("String($.getenv('who'))"))),
            "b"
        );
    }
    let (status, body) = http(admin, "GET", "/instances", "text/plain", "");
    assert_eq!(status, 200, "{body}");
    let pools: Value = serde_json::from_str(&body).unwrap();
    let instances = pools[0]["instances"].as_array().unwrap();
    assert_eq!(instances.len(), 2);
    assert!(
        instances
            .iter()
            .all(|i| i["pid"].is_u64() && i["sessions"] == 1),
        "{body}"
    );
    let mut ping = TcpStream::connect(admin).unwrap();
    ping.set_read_timeout(Some(Duration::from_secs(60)))
        .unwrap();
    ping.write_all(b"ping").unwrap();
    let mut stamp = String::new();
    ping.read_to_string(&mut stamp).unwrap();
    assert_eq!(stamp.len(), 19, "{stamp:?}");
    let mut kill = TcpStream::connect(admin).unwrap();
    kill.write_all(b"kill").unwrap();
    let mut rest = String::new();
    let _ = kill.read_to_string(&mut rest);
    drop((a, b));
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        if let Some(status) = server.child.try_wait().unwrap() {
            assert!(status.success(), "{status}");
            break;
        }
        assert!(Instant::now() < deadline, "kill stops the server");
        std::thread::sleep(Duration::from_millis(20));
    }
}
