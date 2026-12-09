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

//! The goldens of `paged jobs` (engine ADR 1360): the server, and the
//! client commands against it — a job submitted and waited for, its status
//! and outputs, a queued job cancelled, the list. Every golden of a test is
//! checked before the test fails, so one run reports all that differ.

use std::io::{Read as _, Write as _};
use std::net::TcpStream;
use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

use paged_jobs::stub::Stub;
use paged_test_resources::covers;

use crate::golden::{check_golden, engine_root, golden_dir, Fx, Run};

/// The goldens a test checks, every one of them before it fails.
#[derive(Default)]
struct Goldens(Vec<String>);

impl Goldens {
    fn file(&mut self, path: &Path, actual: &str) {
        let outcome = std::panic::catch_unwind(|| check_golden(path, actual));
        if let Err(e) = outcome {
            let text = e
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string()))
                .unwrap_or_default();
            self.0.push(text);
        }
    }

    fn check(&mut self, run: &Run, command: &str, case: &str) {
        self.file(
            &golden_dir(command).join(format!("{case}.txt")),
            &run.transcript(),
        );
    }

    /// `<command> --help`, exit 0, against `<command>/help.txt`.
    fn help(&mut self, fx: &Fx, command: &str) {
        let args: Vec<&str> = command
            .split(' ')
            .skip(1)
            .chain(std::iter::once("--help"))
            .collect();
        let run = fx.run(&args).code(0);
        self.check(&run, command, "help");
    }

    fn finish(self) {
        assert!(
            self.0.is_empty(),
            "{} golden(s) differ:\n\n{}",
            self.0.len(),
            self.0.join("\n\n")
        );
    }
}

#[test]
fn jobs() {
    covers!("cli:paged jobs");
    let fx = Fx::new("jobs");
    let mut g = Goldens::default();
    g.help(&fx, "paged jobs");
    let run = fx.run(&["jobs"]).code(2);
    g.check(&run, "paged jobs", "usage-no-subcommand");
    g.finish();
}

/// One HTTP exchange on a connection of its own: the status and the body.
fn http(port: u16, method: &str, path: &str, body: &str) -> (u16, String) {
    let mut s = TcpStream::connect(("127.0.0.1", port)).expect("connect");
    write!(
        s,
        "{method} {path} HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\ncontent-type: application/json\r\ncontent-length: {}\r\n\r\n{body}",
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

fn http_up(port: u16) -> bool {
    let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) else {
        return false;
    };
    if s.write_all(b"GET /healthz HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    out.starts_with("HTTP/1.1 200")
}

fn free_port() -> u16 {
    std::net::TcpListener::bind(("127.0.0.1", 0))
        .expect("bind a free port")
        .local_addr()
        .expect("its address")
        .port()
}

/// The job's id: the first word of a status line.
fn id_of(stdout: &str) -> String {
    stdout
        .split_whitespace()
        .next()
        .expect("a status line")
        .to_string()
}

/// The job's state, asked of the server.
fn state(port: u16, id: &str) -> String {
    let (_, body) = http(port, "GET", &format!("/jobs/{id}"), "");
    let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
    v["state"].as_str().unwrap_or_default().to_string()
}

fn until(port: u16, id: &str, want: &str) {
    let deadline = Instant::now() + Duration::from_secs(120);
    while state(port, id) != want {
        assert!(
            Instant::now() < deadline,
            "the job {id} did not reach {want}"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// A job that stays running while its input is fetched from a stalling
/// stub: the one instance is taken, and a second job waits.
fn slow(stub: &Stub) -> String {
    format!(
        r#"{{
  "operation": "info",
  "inputs": [{{ "path": "slow.idml", "url": "{}" }}],
  "params": {{ "document": "slow.idml" }}
}}"#,
        stub.url("/slow.idml")
    )
}

const EXPORT: &str = r#"{
  "operation": "export",
  "inputs": [{ "path": "basic.idml", "file": "basic.idml" }],
  "params": { "document": "basic.idml", "format": "pdf" }
}"#;

#[test]
fn jobs_serve_and_its_client() {
    covers!("cli:paged jobs serve");
    covers!("cli:paged jobs submit");
    covers!("cli:paged jobs status");
    covers!("cli:paged jobs result");
    covers!("cli:paged jobs cancel");
    covers!("cli:paged jobs list");
    let fx = Fx::new("jobs-serve");
    let mut g = Goldens::default();
    for c in ["serve", "submit", "status", "result", "cancel", "list"] {
        g.help(&fx, &format!("paged jobs {c}"));
    }
    let template =
        std::fs::read(engine_root().join("corpus/ids-scripts/templates/basic.idml")).unwrap();
    fx.write("basic.idml", &template);
    let stub = Stub::start();
    stub.file("/slow.idml", template);
    stub.stall("/slow.idml", Duration::from_secs(4));
    fx.write("job.json", EXPORT);
    fx.write("slow.json", slow(&stub));
    fx.write("bad.json", "{");

    // Usage errors.
    let run = fx.run(&["jobs", "serve", "--turbo"]).code(2);
    g.check(&run, "paged jobs serve", "usage-unknown-flag");
    let run = fx.run(&["jobs", "submit"]).code(2);
    g.check(&run, "paged jobs submit", "usage-no-spec");
    let run = fx.run(&["jobs", "status"]).code(2);
    g.check(&run, "paged jobs status", "usage-no-id");
    let run = fx.run(&["jobs", "result", "some-id"]).code(2);
    g.check(&run, "paged jobs result", "usage-no-out");
    let run = fx.run(&["jobs", "cancel"]).code(2);
    g.check(&run, "paged jobs cancel", "usage-no-id");
    let run = fx.run(&["jobs", "list", "--turbo"]).code(2);
    g.check(&run, "paged jobs list", "usage-unknown-flag");

    // Input errors a server is not needed for.
    let run = fx
        .run(&["jobs", "serve", "--bind", "0.0.0.0", "--port", "1"])
        .code(1);
    g.check(&run, "paged jobs serve", "input-exposed-without-keys");
    let run = fx
        .run(&[
            "jobs",
            "submit",
            "bad.json",
            "--server",
            "http://127.0.0.1:1",
        ])
        .code(1);
    g.check(&run, "paged jobs submit", "input-not-json");
    let run = fx
        .run(&["jobs", "list", "--server", "jobs.example"])
        .code(1);
    g.check(&run, "paged jobs list", "input-not-a-url");

    // The server: one instance, the cloud routes on, the stub's origin
    // listed (on loopback, so private addresses allowed).
    let port = free_port();
    let p = format!("127.0.0.1:{port}");
    let s = stub.origin().trim_start_matches("http://").to_string();
    let url = format!("http://{p}");
    let origin = stub.origin();
    let mut child = fx
        .command(
            env!("CARGO_BIN_EXE_paged"),
            &[
                "jobs",
                "serve",
                "--port",
                &port.to_string(),
                "--instances",
                "1",
                "--ids-cloud",
                "--store",
                "store",
                "--allow-origin",
                &origin,
                "--allow-private-addresses",
            ],
        )
        .env_remove("PAGED_API_KEYS")
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn jobs serve");
    let deadline = Instant::now() + Duration::from_secs(60);
    while !http_up(port) {
        assert!(Instant::now() < deadline, "jobs serve listens on {port}");
        std::thread::sleep(Duration::from_millis(50));
    }

    // A job submitted and waited for; its status; its outputs.
    let run = fx
        .run(&["jobs", "submit", "job.json", "--wait", "--server", &url])
        .code(0);
    let first = id_of(&run.stdout);
    let run = run.mask(&first, "<ID>").mask(&p, "127.0.0.1:<PORT>");
    g.check(&run, "paged jobs submit", "wait");
    let run = fx
        .run(&["jobs", "status", &first, "--server", &url])
        .code(0)
        .mask(&first, "<ID>")
        .mask(&p, "127.0.0.1:<PORT>");
    g.check(&run, "paged jobs status", "succeeded");
    let run = fx
        .run(&[
            "jobs",
            "status",
            "00000000-0000-4000-8000-000000000000",
            "--server",
            &url,
        ])
        .code(1)
        .mask(&p, "127.0.0.1:<PORT>");
    g.check(&run, "paged jobs status", "input-no-such-job");
    let run = fx
        .run(&["jobs", "result", &first, "--out", "got", "--server", &url])
        .code(0)
        .mask(&first, "<ID>")
        .mask(&p, "127.0.0.1:<PORT>");
    g.check(&run, "paged jobs result", "downloaded");
    assert!(fx.read("got/basic.pdf").starts_with(b"%PDF-"));

    // A job running, one queued behind it and cancelled, then the first.
    let run = fx
        .run(&["jobs", "submit", "slow.json", "--server", &url])
        .code(0);
    let slow_id = id_of(&run.stdout);
    let run = run.mask(&slow_id, "<ID2>").mask(&p, "127.0.0.1:<PORT>");
    g.check(&run, "paged jobs submit", "queued");
    until(port, &slow_id, "running");
    let run = fx
        .run(&["jobs", "submit", "job.json", "--server", &url])
        .code(0);
    let queued = id_of(&run.stdout);
    let run = fx
        .run(&["jobs", "cancel", &queued, "--server", &url])
        .code(0)
        .mask(&queued, "<ID3>")
        .mask(&p, "127.0.0.1:<PORT>");
    g.check(&run, "paged jobs cancel", "queued-job");
    let run = fx
        .run(&["jobs", "cancel", &queued, "--server", &url])
        .code(1)
        .mask(&queued, "<ID3>")
        .mask(&p, "127.0.0.1:<PORT>");
    g.check(&run, "paged jobs cancel", "input-ended");
    let run = fx
        .run(&["jobs", "result", &queued, "--out", "none", "--server", &url])
        .code(1)
        .mask(&queued, "<ID3>")
        .mask(&p, "127.0.0.1:<PORT>");
    g.check(&run, "paged jobs result", "input-cancelled");
    fx.run(&["jobs", "cancel", &slow_id, "--server", &url])
        .code(0);
    until(port, &slow_id, "cancelled");
    let run = fx
        .run(&["jobs", "list", "--server", &url])
        .code(0)
        .mask(&first, "<ID>")
        .mask(&slow_id, "<ID2>")
        .mask(&queued, "<ID3>")
        .mask(&p, "127.0.0.1:<PORT>");
    g.check(&run, "paged jobs list", "three-jobs");

    // The routes: health, a refused origin, no such job, the cloud's
    // object model version.
    let refused = r#"{"operation":"info","inputs":[{"path":"a.idml","url":"https://169.254.169.254/a.idml"}],"params":{"document":"a.idml"}}"#;
    let exchanges = [
        ("GET", "/healthz", ""),
        ("POST", "/jobs", refused),
        ("GET", "/jobs/00000000-0000-4000-8000-000000000000", ""),
        ("GET", "/v3/app-versions", ""),
    ];
    let mut transcript = String::new();
    for (method, path, body) in exchanges {
        let (status, answer) = http(port, method, path, body);
        transcript.push_str(&format!("--- {method} {path}\n{status}\n{answer}\n"));
    }
    let _ = child.kill();
    let out = child.wait_with_output().expect("wait");
    let greeting: String = String::from_utf8_lossy(&out.stderr)
        .lines()
        .take(2)
        .map(|l| {
            format!(
                "{}\n",
                l.replace(&p, "127.0.0.1:<PORT>")
                    .replace(&s, "127.0.0.1:<STUB>")
            )
        })
        .collect();
    let transcript = format!(
        "$ paged jobs serve --port <PORT> --instances 1 --ids-cloud --store store \
         --allow-origin http://127.0.0.1:<STUB> --allow-private-addresses\n\
         --- stderr (first lines)\n{greeting}{transcript}"
    );
    g.file(
        &golden_dir("paged jobs serve").join("call.txt"),
        &transcript,
    );
    g.finish();
}
