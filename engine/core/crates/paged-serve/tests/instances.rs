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

//! Process isolation end to end (engine ADR 1328): this test binary is
//! its own child. A supervisor starts it again with `--exact child_main`
//! and the child's environment; `child_main` then serves as the instance
//! (and passes as a test when nobody started it so). The worker keeps a
//! string, answers its process id, sleeps, and fails as the injected
//! faults say (`PAGED_SERVE_FAULTS=1` in the child's environment).

use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use paged_serve::{
    Admin, CallError, ChildCommand, Config, Event, EventLog, InstanceInfo, InstanceState,
    Isolation, Log, Pool, PoolConfig, Routes, Server, Worker,
};

struct Keeper(String);

impl Worker for Keeper {
    fn call(&mut self, request: &[u8]) -> Vec<u8> {
        let request = String::from_utf8_lossy(request).into_owned();
        if request == "pid" {
            return std::process::id().to_string().into_bytes();
        }
        if let Some(ms) = request.strip_prefix("sleep:") {
            std::thread::sleep(Duration::from_millis(ms.parse().unwrap_or(0)));
            return b"slept".to_vec();
        }
        if let Some(text) = request.strip_prefix("append:") {
            self.0.push_str(text);
        }
        self.0.clone().into_bytes()
    }
}

/// The child: serves when a supervisor started it, passes otherwise.
#[test]
fn child_main() {
    let Some(_) = paged_serve::child_info() else {
        return;
    };
    let code = paged_serve::serve_child(&|info: &InstanceInfo| {
        if std::env::var("KEEPER_FAIL_START").is_ok() {
            return Err(format!("instance {} will not start", info.index));
        }
        Ok(Box::new(Keeper(String::new())) as Box<dyn Worker>)
    });
    std::process::exit(code);
}

fn command(extra: &[(&str, &str)]) -> Isolation {
    let mut env = vec![("PAGED_SERVE_FAULTS".to_string(), "1".to_string())];
    env.extend(extra.iter().map(|(k, v)| (k.to_string(), v.to_string())));
    Isolation::Process(ChildCommand {
        program: std::env::current_exe().unwrap(),
        args: vec![
            "--exact".into(),
            "child_main".into(),
            "--nocapture".into(),
            "--test-threads=1".into(),
        ],
        env,
    })
}

fn config(instances: usize, events: EventLog) -> PoolConfig {
    PoolConfig {
        name: "keeper".into(),
        instances,
        queue: 8,
        call_timeout: Some(Duration::from_secs(60)),
        start_timeout: Duration::from_secs(60),
        events,
    }
}

fn text(out: Result<Vec<u8>, CallError>) -> String {
    String::from_utf8(out.expect("the call answers")).unwrap()
}

/// Every event, collected.
fn collected() -> (EventLog, Arc<Mutex<Vec<Event>>>) {
    let events: Arc<Mutex<Vec<Event>>> = Arc::default();
    let sink = events.clone();
    let log = EventLog::off().with(Arc::new(move |e: &Event| {
        sink.lock().unwrap().push(e.clone())
    }));
    (log, events)
}

/// A crash of each kind ends the child, the call says so, a fresh child
/// answers the next call, and the instance's log records it.
#[test]
fn a_crashing_call_restarts_its_child_and_the_next_call_runs() {
    let (log, events) = collected();
    let pool = Pool::start(config(1, log), command(&[])).unwrap();
    assert_eq!(pool.isolation(), "process");
    assert_eq!(text(pool.call(b"append:a".to_vec())), "a");
    assert_eq!(
        text(pool.call(b"append:b".to_vec())),
        "ab",
        "state persists"
    );
    let first_pid = text(pool.call(b"pid".to_vec()));
    assert_ne!(
        first_pid,
        std::process::id().to_string(),
        "a child of its own"
    );

    for (fault, crashed) in [
        ("paged-fault:panic", false),
        ("paged-fault:abort", true),
        ("paged-fault:overflow", true),
        ("paged-fault:exit", true),
    ] {
        let out = pool.call(format!("append:{fault}").into_bytes());
        match (crashed, out) {
            (false, Err(CallError::Panicked(m))) => assert!(m.contains("injected"), "{m}"),
            (true, Err(CallError::Crashed(how))) => assert!(!how.is_empty()),
            (_, other) => panic!("{fault}: {other:?}"),
        }
        assert_eq!(
            text(pool.call(b"append:x".to_vec())),
            "x",
            "{fault}: a fresh child, its state new"
        );
    }
    let status = &pool.status()[0];
    assert_eq!(
        (status.generation, status.panics, status.crashes),
        (5, 1, 3)
    );
    assert_ne!(text(pool.call(b"pid".to_vec())), first_pid);
    let events = events.lock().unwrap();
    let whats: Vec<&str> = events.iter().map(|e| e.what.as_str()).collect();
    for what in ["started", "call", "panicked", "crashed", "restarted"] {
        assert!(whats.contains(&what), "{what} in {whats:?}");
    }
}

/// A child that does not answer within the pool's deadline is killed; the
/// call answers `TimedOut`, and a fresh child answers the next.
#[test]
fn a_call_past_the_deadline_kills_its_child() {
    let pool = Pool::start(
        PoolConfig {
            call_timeout: Some(Duration::from_millis(500)),
            ..config(1, EventLog::off())
        },
        command(&[]),
    )
    .unwrap();
    pool.call(b"append:a".to_vec()).unwrap();
    assert_eq!(
        pool.call(b"paged-fault:hang".to_vec()),
        Err(CallError::TimedOut)
    );
    assert_eq!(text(pool.call(b"append:b".to_vec())), "b");
    assert_eq!(
        text(pool.call(b"sleep:10".to_vec())),
        "slept",
        "a short call is fine"
    );
    assert_eq!(pool.status()[0].timeouts, 1);
}

/// Sessions on two child instances stay apart, each on its own process.
#[test]
fn sessions_stay_on_their_instances_across_processes() {
    let pool = Pool::start(config(2, EventLog::off()), command(&[])).unwrap();
    let mut a = pool.stick().unwrap();
    let mut b = pool.stick().unwrap();
    assert_ne!(a.instance(), b.instance());
    for _ in 0..3 {
        pool.call_sticky(&mut a, b"append:a".to_vec()).unwrap();
        pool.call_sticky(&mut b, b"append:b".to_vec()).unwrap();
    }
    assert_eq!(text(pool.call_sticky(&mut a, b"".to_vec())), "aaa");
    assert_eq!(text(pool.call_sticky(&mut b, b"".to_vec())), "bbb");
    assert_ne!(
        text(pool.call_sticky(&mut a, b"pid".to_vec())),
        text(pool.call_sticky(&mut b, b"pid".to_vec()))
    );
    // A crash in a's instance is told to a once; b is untouched.
    assert!(matches!(
        pool.call_sticky(&mut a, b"paged-fault:abort".to_vec()),
        Err(CallError::Crashed(_))
    ));
    assert_eq!(
        text(pool.call_sticky(&mut a, b"".to_vec())),
        "",
        "a fresh child"
    );
    assert_eq!(text(pool.call_sticky(&mut b, b"".to_vec())), "bbb");
}

#[test]
fn a_child_that_cannot_start_fails_the_start() {
    let err = Pool::start(
        config(1, EventLog::off()),
        command(&[("KEEPER_FAIL_START", "1")]),
    )
    .err()
    .expect("the start fails");
    assert!(err.contains("will not start"), "{err}");
}

/// What a client of the admin port sends: a raw line or an HTTP request.
fn raw(addr: std::net::SocketAddr, bytes: &[u8]) -> String {
    let mut s = TcpStream::connect(addr).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
    s.write_all(bytes).unwrap();
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    out
}

/// The admin endpoint over a pool of children: status, a restart, `ping`,
/// and `kill`, which stops the server.
#[test]
fn the_admin_endpoint_reports_restarts_and_stops() {
    let pool = Pool::start(config(2, EventLog::off()), command(&[])).unwrap();
    pool.call(b"append:a".to_vec()).unwrap();
    let admin = Arc::new(Admin::new(
        serde_json::json!({ "command": "test" }),
        vec![pool.clone()],
    ));
    let server = Server::new(Config {
        log: Log::Off,
        ..Config::default()
    })
    .listen(
        ("127.0.0.1", 0),
        Routes::new()
            .fallback(admin.clone())
            .commands(admin.clone()),
    )
    .unwrap()
    .start()
    .unwrap();
    admin.stop_with(server.stopper());
    let addr = server.local_addrs()[0];

    let status = raw(
        addr,
        b"GET /status HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n",
    );
    let body = status.split_once("\r\n\r\n").unwrap().1;
    let v: serde_json::Value = serde_json::from_str(body).unwrap();
    assert_eq!(v["server"]["command"], "test");
    let instances = v["pools"][0]["instances"].as_array().unwrap();
    assert_eq!(instances.len(), 2);
    assert!(instances
        .iter()
        .all(|i| i["pid"].is_u64() && i["isolation"] == "process"));

    let ping = raw(addr, b"ping");
    assert_eq!(ping.len(), "2024-01-11 10:27:36".len(), "{ping:?}");
    assert_eq!(&ping[4..5], "-");

    let restarted = raw(
        addr,
        b"POST /instances/1/restart HTTP/1.1\r\nhost: x\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
    );
    assert!(restarted.starts_with("HTTP/1.1 202"), "{restarted}");
    for _ in 0..1000 {
        let s = &pool.status()[1];
        if s.generation == 2 && s.state == InstanceState::Idle {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(pool.status()[1].generation, 2, "instance 1 started again");
    assert_eq!(pool.status()[0].generation, 1, "instance 0 untouched");

    let killed = raw(addr, b"kill\n");
    assert_eq!(killed, "", "kill answers nothing");
    server.join();
    assert!(TcpStream::connect(addr).is_err(), "the server stopped");
}
