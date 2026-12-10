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

//! The soak (engine ADR 1365): jobs over the job API (`paged jobs serve`)
//! and SOAP (`paged ids serve`), both on supervised child instances,
//! mixing exports, a data merge, scripts and failing jobs, in ten rounds.
//! The jobs are counted after a warm-up of [`WARM_UP`] jobs of the same
//! mix, which nothing measures: an instance's caches fill and its
//! allocator settles over its first few hundred jobs. After each round,
//! with nothing running, both servers' process trees are sampled at rest
//! (once a server's idle call threads have left, [`AT_REST`]): resident
//! memory, open files, threads, processes, and the files in their
//! temporary folders and the job store.
//!
//! The rules, after the first round against after the last:
//!
//! - **Stable memory.** The resident memory after the last job is within
//!   5 % of that after the first tenth of the jobs (10 000 jobs: job 10 000
//!   against job 1 000).
//! - **No growth.** Open files, threads, processes and temporary files
//!   after the last round are no more than after the first; the job store
//!   holds no more jobs than `--max-jobs`.
//! - **Latency.** Every operation's p95 within its target ([`TARGETS`]).
//!
//! `PAGED_SOAK_JOBS` sets the count (300 by default, the CI's);
//! `PAGED_SOAK_BIN` runs another `paged`; a release build (`cargo test
//! --release`, the 10 000-job soak's) is held to the release column of the
//! targets; and
//! `PAGED_SOAK_REPORT` writes the samples and the percentiles as JSON.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read as _, Write as _};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Receiver};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};

use crate::golden::Fx;

/// The jobs of a CI run.
const CI_JOBS: usize = 300;
/// Rounds, a sample after each.
const ROUNDS: usize = 10;
/// Jobs before the first measured one (the same mix).
const WARM_UP: usize = 200;
/// Clients at once (both servers' jobs share them).
const CLIENTS: usize = 4;
/// The job store keeps this many jobs (`--max-jobs`): sixteen times the
/// clients, so a job's result outlives its client's next poll however the
/// other clients' jobs end around it.
const MAX_JOBS: usize = 64;
/// Resident memory after the last round, against after the first.
const STABLE_MEMORY: f64 = 1.05;
/// How long a round's end is waited out before the sample: a server's
/// call threads come and go with its clients, and an idle one leaves after
/// [`paged_serve::CALL_THREAD_KEEP_ALIVE`]; once it has, a server holds
/// only its fixed threads, and one thread more is one that never left.
const AT_REST: Duration =
    Duration::from_secs(1).saturating_add(paged_serve::CALL_THREAD_KEEP_ALIVE);

/// The operations, in the order the jobs take them.
const OPS: [&str; 7] = [
    "jobs:export",
    "soap:script",
    "jobs:merge",
    "soap:export",
    "jobs:script",
    "soap:fail",
    "jobs:fail",
];

/// Each operation's p95 target in milliseconds: on the debug build the
/// tests run (a CI runner), and on a release build (the 10 000-job soak).
/// Each is about 1.5 times the worst p95 measured, rounded up to the next
/// 250 ms (engine ADR 1365): the debug column from core-ci's 300-job runs
/// on Linux, where it gates (the macOS lane reports), the release column over three runs on a machine other work kept at a
/// load of 10 to 18 on 16 cores, so its tail is mostly that load's; the
/// p50 is the operation's own cost.
const TARGETS: [(&str, f64, f64); 7] = [
    ("jobs:export", 250.0, 1_250.0),
    ("jobs:merge", 250.0, 1_250.0),
    ("jobs:script", 500.0, 1_250.0),
    ("jobs:fail", 250.0, 1_250.0),
    ("soap:script", 500.0, 500.0),
    ("soap:export", 750.0, 750.0),
    ("soap:fail", 500.0, 750.0),
];

/// A server started by the `paged` binary, killed when dropped.
struct Server {
    name: &'static str,
    child: Child,
    addr: SocketAddr,
    tmp: PathBuf,
    store: Option<PathBuf>,
    _lines: Receiver<String>,
}

impl Server {
    fn start(
        fx: &Fx,
        bin: &str,
        name: &'static str,
        args: &[&str],
        ready: &str,
        store: Option<PathBuf>,
    ) -> Server {
        let tmp = fx.path(&format!("tmp-{name}"));
        std::fs::create_dir_all(&tmp).unwrap();
        let mut child = fx
            .command(bin, args)
            .env("TMPDIR", &tmp)
            .env("PAGED_FONT_INDEX_CACHE", fx.path("font-index.json"))
            .env_remove("PAGED_API_KEYS")
            .env_remove("PAGED_SERVE_FAULTS")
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
        let deadline = Instant::now() + Duration::from_secs(120);
        let addr = loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let line = lines
                .recv_timeout(left)
                .unwrap_or_else(|_| panic!("{name} never said {ready:?}"));
            if let Some(rest) = line.split(ready).nth(1) {
                // `paged ids serve on <addr>: …`
                break rest
                    .split_whitespace()
                    .next()
                    .unwrap()
                    .trim_end_matches(':')
                    .parse()
                    .unwrap_or_else(|e| panic!("{line}: {e}"));
            }
        };
        Server {
            name,
            child,
            addr,
            tmp,
            store,
            _lines: lines,
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// One exchange on a connection of its own: the status and the body.
fn http(addr: SocketAddr, method: &str, target: &str, ctype: &str, body: &[u8]) -> (u16, Vec<u8>) {
    let mut s = TcpStream::connect(addr).expect("connect");
    s.set_read_timeout(Some(Duration::from_secs(300))).unwrap();
    let head = format!(
        "{method} {target} HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\
         content-type: {ctype}\r\ncontent-length: {}\r\n\r\n",
        body.len()
    );
    s.write_all(head.as_bytes()).unwrap();
    s.write_all(body).unwrap();
    let mut out = Vec::new();
    let _ = s.read_to_end(&mut out);
    let split = out
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .unwrap_or(out.len());
    let head = String::from_utf8_lossy(&out[..split]).to_string();
    let status = head
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let mut body = out.get(split + 4..).unwrap_or_default().to_vec();
    if head
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked")
    {
        body = dechunk(&body);
    }
    (status, body)
}

fn dechunk(mut raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    while let Some(eol) = raw.windows(2).position(|w| w == b"\r\n") {
        let size = String::from_utf8_lossy(&raw[..eol]);
        let n =
            usize::from_str_radix(size.split(';').next().unwrap_or("0").trim(), 16).unwrap_or(0);
        if n == 0 {
            break;
        }
        out.extend_from_slice(&raw[eol + 2..eol + 2 + n]);
        raw = &raw[eol + 2 + n + 2..];
    }
    out
}

// ── the operations ──────────────────────────────────────────────────

struct Inputs {
    /// The data-merge template and its records (base64).
    template: String,
    csv: String,
    /// A layout template (base64).
    basic: String,
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// A job's spec for `op`.
fn job(inputs: &Inputs, op: &str) -> Value {
    let template = json!({ "path": "t.idml", "data": inputs.template });
    let script = |source: &str| json!({ "path": "s.js", "data": b64(source.as_bytes()) });
    match op {
        "jobs:export" => json!({
            "operation": "export",
            "inputs": [{ "path": "basic.idml", "data": inputs.basic }],
            "params": { "document": "basic.idml", "format": "pdf", "to": "basic.pdf" },
        }),
        "jobs:merge" => json!({
            "operation": "dataMerge",
            "inputs": [template, { "path": "t.csv", "data": inputs.csv }],
            "params": { "document": "t.idml", "source": "t.csv", "format": "pdf" },
        }),
        "jobs:script" => json!({
            "operation": "script",
            "inputs": [template, script("JSON.parse(paged.pages()).length")],
            "params": { "document": "t.idml", "script": "s.js" },
        }),
        "jobs:fail" => json!({
            "operation": "script",
            "inputs": [script("throw new Error('a failing job')")],
            "params": { "script": "s.js" },
        }),
        _ => unreachable!("{op}"),
    }
}

/// Run one job to its end: whether it ended as `op` should.
fn run_job(addr: SocketAddr, inputs: &Inputs, op: &str) -> Result<(), String> {
    let spec = job(inputs, op).to_string();
    let (status, body) = http(addr, "POST", "/jobs", "application/json", spec.as_bytes());
    if status != 202 {
        return Err(format!("{op}: {status} {}", String::from_utf8_lossy(&body)));
    }
    let id = serde_json::from_slice::<Value>(&body).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let mut wait = Duration::from_millis(2);
    let done = loop {
        let (status, body) = http(addr, "GET", &format!("/jobs/{id}"), "text/plain", b"");
        if status != 200 {
            return Err(format!("{op} {id}: {status}"));
        }
        let v: Value = serde_json::from_slice(&body).unwrap();
        if matches!(
            v["state"].as_str(),
            Some("succeeded" | "failed" | "cancelled")
        ) {
            break v;
        }
        std::thread::sleep(wait);
        wait = (wait * 2).min(Duration::from_millis(20));
    };
    let want = if op == "jobs:fail" {
        "failed"
    } else {
        "succeeded"
    };
    if done["state"] != want {
        return Err(format!("{op}: {done}"));
    }
    if op == "jobs:fail" && done["error"]["code"] != "script-error" {
        return Err(format!("{op}: {done}"));
    }
    Ok(())
}

/// A SOAP `RunScript` of `source`: whether it ended as `op` should.
fn run_soap(addr: SocketAddr, op: &str, client: usize) -> Result<(), String> {
    let source = match op {
        "soap:script" => {
            "var d = app.documents.add(); var n = d.pages.length; d.close(SaveOptions.NO); n"
                .to_string()
        }
        "soap:export" => format!(
            "var d = app.open(File('/basic.idml'), false); \
             d.exportFile(ExportFormat.PDF_TYPE, File('/out/soak-{client}.pdf'), false); \
             d.close(SaveOptions.NO); 'exported'"
        ),
        "soap:fail" => "throw new Error('a failing script')".to_string(),
        _ => unreachable!("{op}"),
    };
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:IDSP="http://ns.adobe.com/InDesign/soap/"><SOAP-ENV:Body><IDSP:RunScript><runScriptParameters><scriptText>{}</scriptText><scriptLanguage>javascript</scriptLanguage></runScriptParameters></IDSP:RunScript></SOAP-ENV:Body></SOAP-ENV:Envelope>"#,
        paged_fmt::xml::escape_text(&source)
    );
    let (status, body) = http(addr, "POST", "/service", "text/xml", xml.as_bytes());
    let answer = String::from_utf8_lossy(&body);
    let error = answer
        .split("<errorNumber>")
        .nth(1)
        .and_then(|e| e.split('<').next())
        .unwrap_or("0");
    let ok = match op {
        "soap:fail" => status == 200 && error != "0",
        "soap:export" => status == 200 && error == "0" && answer.contains("exported"),
        _ => status == 200 && error == "0" && answer.contains(">1<"),
    };
    if ok {
        Ok(())
    } else {
        Err(format!("{op}: {status} {answer}"))
    }
}

// ── the samples ─────────────────────────────────────────────────────

/// One server's process tree with nothing running.
#[derive(Debug, Clone, Copy, Default, serde::Serialize)]
struct Sample {
    /// Resident memory of every process of the tree, in KiB.
    rss_kib: u64,
    /// Of the server's own process (the rest is its instances').
    server_kib: u64,
    open_files: u64,
    threads: u64,
    processes: u64,
    temp_files: u64,
    /// Jobs the store keeps (the job server's).
    stored_jobs: u64,
}

fn ps(args: &[&str]) -> String {
    let out = Command::new("ps").args(args).output().expect("ps");
    String::from_utf8_lossy(&out.stdout).into_owned()
}

/// `root` and every process below it.
fn tree(root: u32) -> Vec<u32> {
    let table: Vec<(u32, u32)> = ps(&["-A", "-o", "pid=,ppid="])
        .lines()
        .filter_map(|l| {
            let mut f = l.split_whitespace().map(|v| v.parse::<u32>());
            Some((f.next()?.ok()?, f.next()?.ok()?))
        })
        .collect();
    let mut pids = vec![root];
    let mut i = 0;
    while i < pids.len() {
        let parent = pids[i];
        pids.extend(
            table
                .iter()
                .filter(|(_, pp)| *pp == parent)
                .map(|(p, _)| *p),
        );
        i += 1;
    }
    pids
}

fn rss_kib(pid: u32) -> u64 {
    ps(&["-o", "rss=", "-p", &pid.to_string()])
        .trim()
        .parse()
        .unwrap_or(0)
}

#[cfg(target_os = "linux")]
fn threads(pid: u32) -> u64 {
    std::fs::read_to_string(format!("/proc/{pid}/status"))
        .ok()
        .and_then(|s| {
            s.lines()
                .find_map(|l| l.strip_prefix("Threads:"))
                .and_then(|v| v.trim().parse().ok())
        })
        .unwrap_or(0)
}

#[cfg(not(target_os = "linux"))]
fn threads(pid: u32) -> u64 {
    // `ps -M`: a header, then a line a thread.
    (ps(&["-M", "-p", &pid.to_string()]).lines().count() as u64).saturating_sub(1)
}

#[cfg(target_os = "linux")]
fn open_files(pid: u32) -> u64 {
    std::fs::read_dir(format!("/proc/{pid}/fd")).map_or(0, |d| d.count() as u64)
}

#[cfg(not(target_os = "linux"))]
fn open_files(pid: u32) -> u64 {
    // lsof's descriptors (numbered `FD`s), not its text and memory maps.
    let out = Command::new("lsof")
        .args(["-n", "-P", "-p", &pid.to_string()])
        .output()
        .expect("lsof");
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .skip(1)
        .filter(|l| {
            l.split_whitespace()
                .nth(3)
                .is_some_and(|fd| fd.starts_with(|c: char| c.is_ascii_digit()))
        })
        .count() as u64
}

fn files_below(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => files_below(&e.path()),
            _ => 1,
        })
        .sum()
}

fn sample(server: &Server) -> Sample {
    let pids = tree(server.child.id());
    Sample {
        rss_kib: pids.iter().map(|p| rss_kib(*p)).sum(),
        server_kib: rss_kib(pids[0]),
        open_files: pids.iter().map(|p| open_files(*p)).sum(),
        threads: pids.iter().map(|p| threads(*p)).sum(),
        processes: pids.len() as u64,
        temp_files: files_below(&server.tmp),
        stored_jobs: server
            .store
            .as_ref()
            .and_then(|s| std::fs::read_dir(s.join("jobs")).ok())
            .map_or(0, |d| d.count() as u64),
    }
}

/// The `p` quantile (0..1) of `sorted`.
fn quantile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let rank = (p * sorted.len() as f64).ceil() as usize;
    sorted[rank.clamp(1, sorted.len()) - 1]
}

#[test]
fn the_servers_hold_steady_over_a_soak() {
    let jobs: usize = std::env::var("PAGED_SOAK_JOBS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(CI_JOBS)
        .max(ROUNDS * OPS.len());
    let bin =
        std::env::var("PAGED_SOAK_BIN").unwrap_or_else(|_| env!("CARGO_BIN_EXE_paged").into());
    // A release test build runs its own release `paged`; `PAGED_SOAK_BIN`
    // names one.
    let release = !cfg!(debug_assertions) || std::env::var_os("PAGED_SOAK_BIN").is_some();
    let fx = Fx::new("soak");
    let engine = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let merge = engine.join("../../modules/data/conformance/indesign-merge");
    let basic = std::fs::read(engine.join("corpus/ids-scripts/templates/basic.idml")).unwrap();
    fx.write("basic.idml", &basic);
    std::fs::create_dir_all(fx.path("out")).unwrap();
    let inputs = Inputs {
        template: b64(&std::fs::read(merge.join("templates/single-record.idml")).unwrap()),
        csv: b64(&std::fs::read(merge.join("csv/single-record.csv")).unwrap()),
        basic: b64(&basic),
    };

    let store = fx.path("store");
    let max_jobs = MAX_JOBS.to_string();
    let job_server = Server::start(
        &fx,
        &bin,
        "jobs",
        &[
            "jobs",
            "serve",
            "--port",
            "0",
            "--instances",
            "2",
            "--max-jobs",
            &max_jobs,
            "--store",
            &store.to_string_lossy(),
        ],
        "paged jobs on ",
        Some(store.clone()),
    );
    let soap_server = Server::start(
        &fx,
        &bin,
        "soap",
        &["ids", "serve", "-port", "0", "--instances", "2"],
        "paged ids serve on ",
        None,
    );
    let servers = [&job_server, &soap_server];

    let latencies: Mutex<BTreeMap<&str, Vec<f64>>> = Mutex::new(BTreeMap::new());
    let failures: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let mut samples: Vec<[Sample; 2]> = Vec::new();
    let per_round = jobs.div_ceil(ROUNDS);
    let started = Instant::now();
    // Jobs `from..to` of the mix on every client; their times are kept
    // when `measured`. A failed job fails the soak at the end of its run.
    let run = |from: usize, to: usize, measured: bool| {
        let next = AtomicUsize::new(from);
        std::thread::scope(|scope| {
            for client in 0..CLIENTS {
                let (next, inputs, latencies, failures) = (&next, &inputs, &latencies, &failures);
                let (jobs_addr, soap_addr) = (job_server.addr, soap_server.addr);
                scope.spawn(move || loop {
                    let k = next.fetch_add(1, Ordering::SeqCst);
                    if k >= to {
                        return;
                    }
                    let op = OPS[k % OPS.len()];
                    let t0 = Instant::now();
                    let outcome = if op.starts_with("jobs:") {
                        run_job(jobs_addr, inputs, op)
                    } else {
                        run_soap(soap_addr, op, client)
                    };
                    let ms = t0.elapsed().as_secs_f64() * 1000.0;
                    match outcome {
                        Ok(()) if measured => {
                            latencies.lock().unwrap().entry(op).or_default().push(ms);
                        }
                        Ok(()) => {}
                        Err(e) => failures.lock().unwrap().push(format!("job {k}: {e}")),
                    }
                });
            }
        });
        let failed = failures.lock().unwrap();
        assert!(
            failed.is_empty(),
            "{} failed: {:?}",
            failed.len(),
            &failed[..failed.len().min(5)]
        );
    };
    // The warm-up: an instance's caches fill and its allocator settles
    // over its first few hundred jobs (engine ADR 1365); nothing of it is
    // measured, so job 1 is the first after it.
    run(0, WARM_UP, false);
    for round in 0..ROUNDS {
        let end = ((round + 1) * per_round).min(jobs);
        run(WARM_UP + round * per_round, WARM_UP + end, true);
        std::thread::sleep(AT_REST);
        samples.push([sample(&job_server), sample(&soap_server)]);
        eprintln!(
            "soak: {end} jobs in {:.0} s; jobs {:?}; soap {:?}",
            started.elapsed().as_secs_f64(),
            samples[round][0],
            samples[round][1]
        );
    }

    // Latency per operation. The debug column was measured on core-ci's
    // Linux runners and gates there; another platform's debug build (core-ci's
    // macOS lane, a slower shared runner never measured) reports its
    // latencies without gating them (engine ADR 1365). A release build gates
    // everywhere.
    let latencies = latencies.into_inner().unwrap();
    let mut percentiles = BTreeMap::new();
    let mut over = Vec::new();
    let gated = release || cfg!(target_os = "linux");
    for (op, debug_ms, release_ms) in TARGETS {
        let mut ms = latencies.get(op).cloned().unwrap_or_default();
        ms.sort_by(f64::total_cmp);
        let (p50, p95, p99) = (quantile(&ms, 0.5), quantile(&ms, 0.95), quantile(&ms, 0.99));
        let target = if release { release_ms } else { debug_ms };
        eprintln!(
            "soak: {op:12} n={:5} p50 {p50:8.1} ms  p95 {p95:8.1} ms  p99 {p99:8.1} ms  (p95 target {target} ms)",
            ms.len()
        );
        if p95 > target && gated {
            over.push(format!("{op}: p95 {p95:.1} ms over {target} ms"));
        } else if p95 > target {
            eprintln!("soak: {op}: p95 {p95:.1} ms over {target} ms, reported (not measured here)");
        }
        percentiles.insert(
            op,
            json!({ "n": ms.len(), "p50": p50, "p95": p95, "p99": p99, "p95Target": target }),
        );
    }
    if let Some(path) = std::env::var_os("PAGED_SOAK_REPORT") {
        let report = json!({
            "jobs": jobs,
            "warmUp": WARM_UP,
            "release": release,
            "seconds": started.elapsed().as_secs_f64(),
            "samples": samples.iter().map(|[j, s]| json!({ "jobs": j, "soap": s })).collect::<Vec<_>>(),
            "latency": percentiles,
        });
        std::fs::write(path, serde_json::to_vec_pretty(&report).unwrap()).unwrap();
    }

    // The rules, the first round against the last.
    let (first, last) = (samples[0], samples[ROUNDS - 1]);
    for (i, server) in servers.iter().enumerate() {
        let (a, b) = (first[i], last[i]);
        let name = server.name;
        assert!(
            b.rss_kib as f64 <= a.rss_kib as f64 * STABLE_MEMORY,
            "{name}: resident memory grew from {} KiB to {} KiB (over 5 %)",
            a.rss_kib,
            b.rss_kib
        );
        assert!(
            b.open_files <= a.open_files,
            "{name}: open files {a:?} → {b:?}"
        );
        assert!(b.threads <= a.threads, "{name}: threads {a:?} → {b:?}");
        assert!(
            b.processes <= a.processes,
            "{name}: processes {a:?} → {b:?}"
        );
        assert!(
            b.temp_files <= a.temp_files,
            "{name}: temporary files {a:?} → {b:?}"
        );
        assert!(b.stored_jobs <= MAX_JOBS as u64, "{name}: the store {b:?}");
    }
    assert!(over.is_empty(), "{over:?}");
}
