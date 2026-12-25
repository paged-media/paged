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

//! What a job server holds and who its store belongs to, on one instance
//! the test keeps busy.

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use paged_jobs::{Auth, JobSpec, JobState, Jobs, JobsConfig, JobsService, SubmitError};
use paged_serve::{Affinity, Isolation, Pool, PoolConfig, Request, Service as _, Worker};
use serde_json::{json, Value};

use crate::support::*;

/// Answers every job with success and records it; the call `hold` waits for
/// the gate.
struct Gated {
    seen: Arc<Mutex<Vec<Vec<u8>>>>,
    gate: Arc<Mutex<Receiver<()>>>,
}

impl Worker for Gated {
    fn call(&mut self, request: &[u8]) -> Vec<u8> {
        self.seen.lock().unwrap().push(request.to_vec());
        if request == b"hold" {
            let _ = self.gate.lock().unwrap().recv();
        }
        br#"{"ok":true,"result":null}"#.to_vec()
    }
}

struct Busy {
    jobs: Jobs,
    pool: Pool,
    seen: Arc<Mutex<Vec<Vec<u8>>>>,
    open: Sender<()>,
    _store: tempfile::TempDir,
}

/// A job server whose only instance answers nothing until `open` is sent.
fn busy(configure: impl FnOnce(&mut JobsConfig)) -> Busy {
    let store = tempfile::tempdir().unwrap();
    let seen: Arc<Mutex<Vec<Vec<u8>>>> = Arc::default();
    let (open, gate) = channel();
    let gate = Arc::new(Mutex::new(gate));
    let record = seen.clone();
    let pool = Pool::start(
        PoolConfig::default(),
        Isolation::Thread(Arc::new(move |_| {
            Ok(Box::new(Gated {
                seen: record.clone(),
                gate: gate.clone(),
            }))
        })),
    )
    .unwrap();
    let mut config = JobsConfig::new(store.path().to_path_buf());
    configure(&mut config);
    let jobs = Jobs::start(config, pool.clone()).unwrap();
    let holder = pool.clone();
    std::thread::spawn(move || holder.call_on(Affinity::Instance(0), b"hold".to_vec()));
    let b = Busy {
        jobs,
        pool,
        seen,
        open,
        _store: store,
    };
    until(|| b.seen.lock().unwrap().len() == 1);
    b
}

fn until(done: impl Fn() -> bool) {
    for _ in 0..4000 {
        if done() {
            return;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    panic!("it did not come to that");
}

fn job(data: &str) -> JobSpec {
    let spec = json!({
        "operation": "info",
        "inputs": [{ "path": "a.idml", "data": data }],
        "params": { "document": "a.idml" },
    });
    serde_json::from_value(spec).unwrap()
}

/// The instance was named, but the call still waited for it: the cancel
/// restarted the instance, and the new one ran the cancelled job.
#[test]
fn a_job_cancelled_before_its_call_starts_never_runs() {
    let b = busy(|_| {});
    let id = b.jobs.submit(job("")).unwrap().id;
    until(|| b.pool.status()[0].queued == 1);
    b.jobs.cancel(&id).unwrap();
    b.open.send(()).unwrap();
    assert_eq!(wait(&b.jobs, &id).state, JobState::Cancelled);
    // The next job runs, and is the only one that did.
    let next = b.jobs.submit(job("")).unwrap().id;
    succeeded(&wait(&b.jobs, &next));
    let seen = b.seen.lock().unwrap();
    assert_eq!(seen.len(), 2, "the call held and the next job's");
    assert!(String::from_utf8_lossy(&seen[1]).contains(&next));
}

#[test]
fn the_jobs_waiting_are_bounded_in_bytes() {
    let b = busy(|c| c.max_queued_bytes = 1000);
    // The runner takes the first; the second, too large, waits alone.
    b.jobs.submit(job("")).unwrap();
    until(|| b.pool.status()[0].queued == 1);
    let large = b.jobs.submit(job(&"A".repeat(2000))).unwrap().id;
    let refused = b.jobs.submit(job("")).unwrap_err();
    assert!(matches!(&refused, SubmitError::Full(e) if e.code == "queue-full"));
    // A cancelled job waits no longer, and its bytes are let go.
    b.jobs.cancel(&large).unwrap();
    assert_eq!(
        b.jobs.spec(&large).unwrap().inputs[0].data.as_deref(),
        Some("")
    );
    b.jobs.submit(job(&"A".repeat(400))).unwrap();
    b.jobs.submit(job("")).unwrap();
    assert!(b.jobs.submit(job(&"A".repeat(400))).is_err());
    b.open.send(()).unwrap();
}

/// A job that is refused takes no kept job's place.
#[test]
fn a_refused_job_evicts_nothing() {
    let b = busy(|c| {
        c.max_jobs = 3;
        c.max_queued = 1;
    });
    b.jobs.submit(job("")).unwrap();
    until(|| b.pool.status()[0].queued == 1);
    let ended = b.jobs.submit(job("")).unwrap().id;
    b.jobs.cancel(&ended).unwrap();
    b.jobs.submit(job("")).unwrap();
    assert!(matches!(
        b.jobs.submit(job("")),
        Err(SubmitError::Full(e)) if e.code == "queue-full"
    ));
    assert!(b.jobs.status(&ended).is_some());
    b.open.send(()).unwrap();
}

#[test]
fn a_store_is_one_servers() {
    let b = busy(|_| {});
    let id = b.jobs.submit(job("")).unwrap().id;
    let folder = b.jobs.config().store.join("jobs").join(&id);
    until(|| folder.exists());
    let again = JobsConfig::new(b.jobs.config().store.clone());
    let e = Jobs::start(again, b.pool.clone()).err().expect("refused");
    assert!(e.contains("another job server runs on it"), "{e}");
    assert!(folder.exists(), "the first server's job is untouched");
    b.open.send(()).unwrap();
}

/// What the head decides is answered without the body.
#[test]
fn a_request_without_a_key_is_refused_by_its_head() {
    const KEY: &str = "test-key-not-a-secret-0123456789";
    let b = busy(|_| {});
    b.open.send(()).unwrap();
    let auth = Auth::with_keys([KEY.to_string()]).unwrap();
    let service = JobsService::new(b.jobs.clone(), auth);
    let refused = service.authorize(&Request::new("POST", "/jobs")).unwrap();
    assert_eq!(refused.status, 401);
    assert_eq!(json(&refused)["error"]["code"], "unauthenticated");
    let asks = |(k, _): &&(String, String)| k == "www-authenticate";
    assert_eq!(refused.headers.iter().find(asks).unwrap().1, "Bearer");
    let mut request = Request::new("POST", "/jobs");
    let key = ("authorization".to_string(), format!("Bearer {KEY}"));
    request.headers.push(key);
    assert!(service.authorize(&request).is_none());
    let output = Request::new("GET", "/jobs/x/outputs/a.pdf");
    assert_eq!(service.authorize(&output).unwrap().status, 403);
    let full: Value = json(&service.overloaded());
    assert_eq!(full["error"]["code"], "busy");
}
