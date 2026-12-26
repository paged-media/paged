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

//! The queue, the store and the runners (engine ADR 1360).
//!
//! A submitted job is checked (its operation, its paths, where its inputs
//! come from and its outputs go, the store's limits), recorded and queued.
//! One runner thread per instance of the pool takes the next job and runs
//! it in three phases: **fetch** (its inputs into its working folder
//! `<store>/jobs/<id>/work/`), **run** (the operation on the runner's
//! instance, [`crate::worker`]) and **upload** (each output it names, to
//! its URL or mount). What the operation wrote below `work/out/` is the
//! job's outputs, listed with their size and digest; once the job ends, its
//! inputs are deleted and its outputs kept until the retention period has
//! passed, when the job and its folder are removed.
//!
//! Records live in memory: a restarted server knows no job, and removes
//! the job folders a previous run left. The store is one server's: it holds
//! the store's `lock` file while it runs, and a second server on the store
//! is refused.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use base64::Engine as _;
use paged_host::{Mount, MountFs};
use paged_host_api::VPath;
use paged_serve::{now_ms, Affinity, CallError, Pool};
use serde_json::Value;

use crate::fetch::{self, FetchPolicy};
use crate::ops::{OPERATIONS, OUT};
use crate::sign::Signer;
use crate::spec::{
    plain_relative, rfc3339, JobError, JobSpec, JobState, JobStatus, OutputFile, Phase, Progress,
};
use crate::worker::{WorkerCall, WorkerReply};

/// How the job API keeps and limits its jobs.
#[derive(Debug, Clone)]
pub struct JobsConfig {
    /// The store folder; jobs live in its `jobs/`.
    pub store: PathBuf,
    /// How long an ended job (its status and its outputs) is kept.
    pub retention: Duration,
    /// How many jobs the store keeps at once, in any state.
    pub max_jobs: usize,
    /// How many jobs may wait for an instance.
    pub max_queued: usize,
    /// The bytes of the jobs waiting (their requests, inline inputs
    /// included), together. A job alone in the queue is always taken.
    pub max_queued_bytes: u64,
    /// A job's inputs together, in bytes.
    pub max_input_bytes: u64,
    /// How long a signed output URL holds (never past the job's removal).
    pub url_ttl: Duration,
    /// What inputs are fetched from and outputs uploaded to.
    pub fetch: FetchPolicy,
    /// The server's folders a job may read inputs from (`local`) and, when
    /// writable, write outputs to.
    pub mounts: Vec<Mount>,
    /// The base of the signed URLs (`https://jobs.example.com`); the
    /// address the server listens on when it is not set.
    pub public_url: String,
    pub signer: Signer,
}

impl JobsConfig {
    /// The defaults (engine ADR 1362): 24 hours' retention, 1000 jobs, 256
    /// waiting with 1 GiB between them, 1 GiB of inputs a job, an hour for a signed URL, nothing
    /// fetched, no mount, a random signing key.
    pub fn new(store: PathBuf) -> JobsConfig {
        JobsConfig {
            store,
            retention: Duration::from_secs(24 * 3600),
            max_jobs: 1000,
            max_queued: 256,
            max_queued_bytes: 1 << 30,
            max_input_bytes: 1 << 30,
            url_ttl: Duration::from_secs(3600),
            fetch: FetchPolicy::default(),
            mounts: Vec::new(),
            public_url: "http://127.0.0.1".into(),
            signer: Signer::random(),
        }
    }
}

/// Why a job was not accepted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SubmitError {
    /// The spec is wrong: the client's error.
    Invalid(JobError),
    /// The store or the queue is full: retry later.
    Full(JobError),
    /// The request's id names another request's job.
    Conflict(JobError),
    /// The server is stopping.
    Stopping,
}

impl SubmitError {
    pub fn error(&self) -> JobError {
        match self {
            SubmitError::Invalid(e) | SubmitError::Full(e) | SubmitError::Conflict(e) => e.clone(),
            SubmitError::Stopping => JobError::new("stopping", "the server is stopping"),
        }
    }
}

/// Why a job could not be cancelled.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CancelError {
    NotFound,
    /// It has ended.
    Ended(JobState),
}

struct Job {
    spec: JobSpec,
    status: JobStatus,
    finished_ms: Option<u64>,
    /// Shared with the call of its operation, which the pool does not start
    /// once this is set.
    cancel: Arc<AtomicBool>,
    /// What the job holds while it waits ([`JobsConfig::max_queued_bytes`]).
    bytes: u64,
    /// The instance running its operation, while it runs.
    instance: Option<usize>,
}

#[derive(Default)]
struct State {
    jobs: HashMap<String, Job>,
    /// Ids in the order submitted.
    order: Vec<String>,
    queue: VecDeque<String>,
    stopping: bool,
}

struct Inner {
    config: JobsConfig,
    public_url: Mutex<String>,
    mounts: MountFs,
    pool: Pool,
    state: Mutex<State>,
    wake: Condvar,
    /// The store's lock, held while anything uses the store.
    _store: std::fs::File,
}

/// The job API's engine. Cloning shares it.
#[derive(Clone)]
pub struct Jobs {
    inner: Arc<Inner>,
}

fn fail(code: &str, message: impl Into<String>) -> SubmitError {
    SubmitError::Invalid(JobError::new(code, message))
}

impl Jobs {
    /// Start the runners, one per instance of `pool`, and the janitor.
    pub fn start(config: JobsConfig, pool: Pool) -> Result<Jobs, String> {
        private_store(&config.store)?;
        let store = lock_store(&config.store)?;
        let root = config.store.join("jobs");
        std::fs::create_dir_all(&root)
            .map_err(|e| format!("the job store {}: {e}", root.display()))?;
        // A previous run's jobs are unknown to this one: their folders go.
        if let Ok(entries) = std::fs::read_dir(&root) {
            for entry in entries.flatten() {
                if entry.file_name().to_str().is_some_and(crate::is_id) {
                    let _ = std::fs::remove_dir_all(entry.path());
                }
            }
        }
        let instances = pool.instances();
        let inner = Arc::new(Inner {
            public_url: Mutex::new(config.public_url.trim_end_matches('/').to_string()),
            mounts: MountFs::new(config.mounts.clone()),
            config,
            pool,
            state: Mutex::new(State::default()),
            wake: Condvar::new(),
            _store: store,
        });
        for i in 0..instances {
            let inner = inner.clone();
            std::thread::Builder::new()
                .name(format!("paged-jobs-{i}"))
                .spawn(move || runner(&inner, i))
                .map_err(|e| format!("a runner thread: {e}"))?;
        }
        let janitor = inner.clone();
        std::thread::Builder::new()
            .name("paged-jobs-janitor".into())
            .spawn(move || sweep(&janitor))
            .map_err(|e| format!("the janitor thread: {e}"))?;
        Ok(Jobs { inner })
    }

    /// Stop taking jobs; the runners end after the job they run.
    pub fn stop(&self) {
        self.inner.lock().stopping = true;
        self.inner.wake.notify_all();
    }

    /// The base of the signed URLs.
    pub fn set_public_url(&self, url: &str) {
        *self
            .inner
            .public_url
            .lock()
            .unwrap_or_else(|p| p.into_inner()) = url.trim_end_matches('/').to_string();
    }

    /// The base of the signed URLs, without a trailing `/`.
    pub fn public_url(&self) -> String {
        self.inner
            .public_url
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    pub fn config(&self) -> &JobsConfig {
        &self.inner.config
    }

    pub fn pool(&self) -> &Pool {
        &self.inner.pool
    }

    /// Check `spec` and queue it.
    pub fn submit(&self, spec: JobSpec) -> Result<JobStatus, SubmitError> {
        self.check(&spec)?;
        let digest = spec.request_id.as_ref().map(|_| spec.digest());
        let id = crate::new_id();
        let status = JobStatus {
            id: id.clone(),
            operation: spec.operation.clone(),
            state: JobState::Queued,
            progress: None,
            submitted_at: rfc3339(now_ms()),
            started_at: None,
            finished_at: None,
            result: Value::Null,
            error: None,
            warnings: Vec::new(),
            outputs: Vec::new(),
            meta: spec.meta.clone(),
            request_id: spec.request_id.clone(),
            request_digest: digest.clone(),
        };
        let bytes = size_of_request(&spec);
        let mut evicted = None;
        {
            let mut state = self.inner.lock();
            if state.stopping {
                return Err(SubmitError::Stopping);
            }
            // A request sent again answers the job it made.
            if let Some(rid) = &spec.request_id {
                let known = state
                    .jobs
                    .values()
                    .find(|j| j.spec.request_id.as_ref() == Some(rid));
                if let Some(job) = known {
                    if job.status.request_digest == digest {
                        return Ok(job.status.clone());
                    }
                    return Err(SubmitError::Conflict(JobError::new(
                        "request-id-reused",
                        format!(
                            "request {rid:?} made job {} with another request: a new request takes a new id",
                            job.status.id
                        ),
                    )));
                }
            }
            let config = &self.inner.config;
            let full = state.jobs.len() >= config.max_jobs;
            // The job that ended first makes room, before its retention is
            // over.
            let oldest = full.then(|| {
                first_ended(
                    state
                        .order
                        .iter()
                        .filter_map(|id| Some((id, state.jobs.get(id)?.finished_ms?))),
                )
            });
            if let Some(None) = oldest {
                return Err(SubmitError::Full(JobError::new(
                    "store-full",
                    format!(
                        "the store keeps {} jobs and is full: retry once older jobs are removed",
                        config.max_jobs
                    ),
                )));
            }
            if state.queue.len() >= config.max_queued {
                return Err(SubmitError::Full(JobError::new(
                    "queue-full",
                    format!(
                        "{} jobs are waiting, the most this server queues: retry later",
                        state.queue.len()
                    ),
                )));
            }
            let held: u64 = state
                .queue
                .iter()
                .filter_map(|id| Some(state.jobs.get(id)?.bytes))
                .sum();
            if held > 0 && held.saturating_add(bytes) > config.max_queued_bytes {
                return Err(SubmitError::Full(JobError::new(
                    "queue-full",
                    format!(
                        "the jobs waiting hold {held} bytes and with this one would pass the {} \
                         this server queues: retry later",
                        config.max_queued_bytes
                    ),
                )));
            }
            // Only for a job that is taken.
            if let Some(Some(old)) = oldest {
                state.jobs.remove(&old);
                state.order.retain(|id| *id != old);
                evicted = Some(old);
            }
            state.jobs.insert(
                id.clone(),
                Job {
                    spec,
                    status: status.clone(),
                    finished_ms: None,
                    cancel: Arc::default(),
                    bytes,
                    instance: None,
                },
            );
            state.order.push(id.clone());
            state.queue.push_back(id);
        }
        if let Some(old) = evicted {
            let _ = std::fs::remove_dir_all(self.inner.folder(&old));
        }
        self.inner.wake.notify_all();
        Ok(status)
    }

    fn check(&self, spec: &JobSpec) -> Result<(), SubmitError> {
        if !OPERATIONS.contains(&spec.operation.as_str()) {
            return Err(fail(
                "unknown-operation",
                format!(
                    "no operation {:?}; the operations are {}",
                    spec.operation,
                    OPERATIONS.join(", ")
                ),
            ));
        }
        if !spec.params.is_object() {
            return Err(fail("invalid-spec", "`params` is an object"));
        }
        if let Some(rid) = &spec.request_id {
            if rid.is_empty() || rid.len() > 200 || !rid.chars().all(|c| c.is_ascii_graphic()) {
                return Err(fail(
                    "invalid-spec",
                    "`requestId` is 1 to 200 printable ASCII characters, no spaces",
                ));
            }
        }
        let mut seen = std::collections::HashSet::new();
        let mut inline = 0u64;
        for input in &spec.inputs {
            let path = input.path.as_str();
            if !plain_relative(path) {
                return Err(fail(
                    "invalid-spec",
                    format!("the input path {path:?} is not a relative path of plain names"),
                ));
            }
            if path == OUT || path.starts_with("out/") {
                return Err(fail(
                    "invalid-spec",
                    format!("the input {path:?} is in the output folder `out/`"),
                ));
            }
            if !seen.insert(path) {
                return Err(fail("invalid-spec", format!("two inputs are at {path:?}")));
            }
            let sources = [&input.url, &input.data, &input.local]
                .iter()
                .filter(|s| s.is_some())
                .count();
            if sources != 1 {
                return Err(fail(
                    "invalid-spec",
                    format!("the input {path:?} names one of `url`, `data` and `local`"),
                ));
            }
            if let Some(url) = &input.url {
                self.inner.config.fetch.check_url(url).map_err(|e| {
                    fail(e.kind.code(), format!("the input {path:?}: {}", e.message))
                })?;
            }
            if let Some(data) = &input.data {
                inline += (data.len() as u64 / 4) * 3;
            }
            if let Some(local) = &input.local {
                let at = VPath::parse(local).map_err(|e| fail("invalid-spec", e.message))?;
                self.inner
                    .mounts
                    .native(&at)
                    .map_err(|e| fail("not-found", format!("the input {path:?}: {}", e.message)))?;
            }
        }
        if inline > self.inner.config.max_input_bytes {
            return Err(fail(
                "too-large",
                format!(
                    "the inline inputs are past the {} bytes a job's inputs may have",
                    self.inner.config.max_input_bytes
                ),
            ));
        }
        let mut sent = std::collections::HashSet::new();
        for output in &spec.outputs {
            let path = output.path.as_str();
            if !plain_relative(path) {
                return Err(fail(
                    "invalid-spec",
                    format!("the output path {path:?} is not a relative path of plain names"),
                ));
            }
            if !sent.insert(path) {
                return Err(fail("invalid-spec", format!("two outputs are at {path:?}")));
            }
            match (&output.url, &output.local) {
                (Some(url), None) => {
                    self.inner.config.fetch.check_url(url).map_err(|e| {
                        fail(e.kind.code(), format!("the output {path:?}: {}", e.message))
                    })?;
                }
                (None, Some(local)) => {
                    let at = VPath::parse(local).map_err(|e| fail("invalid-spec", e.message))?;
                    self.inner.mounts.native_writable(&at).map_err(|e| {
                        fail("denied", format!("the output {path:?}: {}", e.message))
                    })?;
                }
                _ => {
                    return Err(fail(
                        "invalid-spec",
                        format!("the output {path:?} names one of `url` and `local`"),
                    ))
                }
            }
        }
        Ok(())
    }

    /// A job's status, its outputs' URLs signed now.
    pub fn status(&self, id: &str) -> Option<JobStatus> {
        let state = self.inner.lock();
        let job = state.jobs.get(id)?;
        let mut status = job.status.clone();
        self.sign_outputs(&mut status, job.finished_ms);
        Some(status)
    }

    /// A job as it was submitted (its inline inputs' bytes dropped once
    /// they are staged): what an adapter answers a status from.
    pub fn spec(&self, id: &str) -> Option<JobSpec> {
        self.inner.lock().jobs.get(id).map(|j| j.spec.clone())
    }

    /// Every job kept, the newest first, without results or outputs.
    pub fn list(&self) -> Vec<JobStatus> {
        let state = self.inner.lock();
        state
            .order
            .iter()
            .rev()
            .filter_map(|id| state.jobs.get(id))
            .map(|job| JobStatus {
                result: Value::Null,
                outputs: Vec::new(),
                warnings: Vec::new(),
                ..job.status.clone()
            })
            .collect()
    }

    /// Cancel a job: a waiting one at once, a running one as soon as its
    /// phase allows (the instance running its operation is restarted).
    pub fn cancel(&self, id: &str) -> Result<JobStatus, CancelError> {
        {
            let mut state = self.inner.lock();
            let job = state.jobs.get_mut(id).ok_or(CancelError::NotFound)?;
            match job.status.state {
                s if s.is_final() => return Err(CancelError::Ended(s)),
                JobState::Queued => {
                    job.cancel.store(true, Ordering::SeqCst);
                    job.drop_data();
                    finish(job, JobState::Cancelled, None);
                    state.queue.retain(|q| q != id);
                }
                _ => {
                    // Before the restart: a call the instance has not
                    // started yet is not started on the new one either.
                    job.cancel.store(true, Ordering::SeqCst);
                    // Under the lock, so the instance cannot have moved on
                    // to another job: a child is killed at once, a thread
                    // rebuilt once its call returns.
                    if let Some(i) = job.instance {
                        if let Err(e) = self.inner.pool.restart(i) {
                            eprintln!("paged jobs: restarting instance {i} to cancel {id}: {e}");
                        }
                    }
                }
            }
        }
        self.status(id).ok_or(CancelError::NotFound)
    }

    /// The signed URL of a job's output.
    pub fn output_url(&self, id: &str, path: &str) -> Option<String> {
        let finished = self.inner.lock().jobs.get(id)?.finished_ms;
        Some(self.signed(id, path, finished))
    }

    fn signed(&self, id: &str, path: &str, finished_ms: Option<u64>) -> String {
        let config = &self.inner.config;
        let now = now_ms() / 1000;
        let mut expires = now + config.url_ttl.as_secs();
        if let Some(f) = finished_ms {
            expires = expires.min(f / 1000 + config.retention.as_secs());
        }
        let route = format!("/jobs/{id}/outputs/{}", crate::encode_path(path));
        let query = config.signer.query("GET", &route, expires);
        let base = self
            .inner
            .public_url
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        format!("{base}{route}?{query}")
    }

    fn sign_outputs(&self, status: &mut JobStatus, finished_ms: Option<u64>) {
        for out in &mut status.outputs {
            out.url = Some(self.signed(&status.id, &out.path, finished_ms));
        }
    }

    /// The file of a job's output, when the job and the file are kept.
    pub fn output_file(&self, id: &str, path: &str) -> Option<PathBuf> {
        if !plain_relative(path) {
            return None;
        }
        let state = self.inner.lock();
        let job = state.jobs.get(id)?;
        job.status.outputs.iter().find(|o| o.path == path)?;
        let out = self.inner.work(id).join(OUT);
        let file = out.join(path);
        plain_file_below(&out, &file).then_some(file)
    }
}

impl Job {
    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    /// Drop the inline inputs' bytes: they are staged, or never will be.
    fn drop_data(&mut self) {
        for input in &mut self.spec.inputs {
            if input.data.is_some() {
                input.data = Some(String::new());
            }
        }
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn folder(&self, id: &str) -> PathBuf {
        self.config.store.join("jobs").join(id)
    }

    fn work(&self, id: &str) -> PathBuf {
        self.folder(id).join("work")
    }

    fn update(&self, id: &str, f: impl FnOnce(&mut Job)) -> bool {
        let mut state = self.lock();
        match state.jobs.get_mut(id) {
            Some(job) => {
                f(job);
                job.cancelled()
            }
            None => true,
        }
    }

    fn cancelled(&self, id: &str) -> bool {
        self.lock().jobs.get(id).is_none_or(Job::cancelled)
    }
}

fn finish(job: &mut Job, state: JobState, error: Option<JobError>) {
    let now = now_ms();
    job.status.state = state;
    job.status.progress = None;
    job.status.finished_at = Some(rfc3339(now));
    if error.is_some() {
        job.status.error = error;
    }
    job.finished_ms = Some(now);
    job.instance = None;
}

fn runner(inner: &Arc<Inner>, instance: usize) {
    loop {
        let (id, spec) = {
            let mut state = inner.lock();
            loop {
                if state.stopping {
                    return;
                }
                if let Some(id) = state.queue.pop_front() {
                    if let Some(job) = state.jobs.get_mut(&id) {
                        job.status.state = JobState::Running;
                        job.status.started_at = Some(rfc3339(now_ms()));
                        job.status.progress = Some(Progress {
                            phase: Phase::Fetch,
                            done: 0,
                            total: job.spec.inputs.len(),
                        });
                        // The inline bytes are staged once; the record
                        // need not keep them.
                        let spec = job.spec.clone();
                        job.drop_data();
                        break (id, spec);
                    }
                    continue;
                }
                state = inner.wake.wait(state).unwrap_or_else(|p| p.into_inner());
            }
        };
        let outcome = run(inner, instance, &id, &spec);
        let work = inner.work(&id);
        // The inputs go; the outputs stay until the job is removed.
        if let Ok(entries) = std::fs::read_dir(&work) {
            for entry in entries.flatten() {
                if entry.file_name() != OUT {
                    let p = entry.path();
                    let _ = if p.is_dir() {
                        std::fs::remove_dir_all(&p)
                    } else {
                        std::fs::remove_file(&p)
                    };
                }
            }
        }
        let mut state = inner.lock();
        if let Some(job) = state.jobs.get_mut(&id) {
            match outcome {
                _ if job.cancelled() => finish(job, JobState::Cancelled, None),
                Ok(()) if job.status.error.is_none() => finish(job, JobState::Succeeded, None),
                Ok(()) => finish(job, JobState::Failed, None),
                Err(e) => finish(job, JobState::Failed, Some(e)),
            }
        }
    }
}

/// The three phases of one job. An error ends it failed; the outputs and
/// the result found before it are kept.
fn run(inner: &Inner, instance: usize, id: &str, spec: &JobSpec) -> Result<(), JobError> {
    let work = inner.work(id);
    std::fs::create_dir_all(work.join(OUT))
        .map_err(|e| JobError::new("io", format!("the job's folder: {e}")))?;
    // Fetch.
    let mut budget = inner.config.max_input_bytes;
    for (k, input) in spec.inputs.iter().enumerate() {
        if inner.cancelled(id) {
            return Ok(());
        }
        let to = work.join(&input.path);
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| JobError::new("io", e.to_string()).at(&input.path))?;
        }
        let size = stage(inner, input, &to, budget).map_err(|e| e.at(&input.path))?;
        budget = budget.saturating_sub(size);
        inner.update(id, |job| {
            job.status.progress = Some(Progress {
                phase: Phase::Fetch,
                done: k + 1,
                total: spec.inputs.len(),
            });
        });
    }
    // Run.
    let mut withdrawn = None;
    let cancelled = inner.update(id, |job| {
        job.instance = Some(instance);
        withdrawn = Some(job.cancel.clone());
        job.status.progress = Some(Progress {
            phase: Phase::Run,
            done: 0,
            total: 1,
        });
    });
    if cancelled {
        return Ok(());
    }
    let call = WorkerCall {
        job: id.to_string(),
        operation: spec.operation.clone(),
        params: spec.params.clone(),
        dir: work.clone(),
    };
    let request = serde_json::to_vec(&call).unwrap_or_default();
    let answer = inner
        .pool
        .call_unless(Affinity::Instance(instance), request, withdrawn);
    if inner.update(id, |job| job.instance = None) {
        return Ok(());
    }
    let reply = match answer {
        Ok(bytes) => serde_json::from_slice::<WorkerReply>(&bytes).map_err(|e| {
            JobError::new(
                "internal",
                format!("the instance's answer did not read: {e}"),
            )
        })?,
        Err(CallError::TimedOut) => {
            return Err(JobError::new(
                "timed-out",
                "the operation ran past the server's time limit; its instance was restarted",
            ))
        }
        Err(CallError::Panicked(why)) => {
            eprintln!("paged jobs: job {id} panicked: {why}");
            return Err(JobError::new(
                "internal",
                "the operation failed (an internal error)",
            ));
        }
        Err(CallError::Crashed(how)) => {
            eprintln!("paged jobs: job {id} crashed its instance: {how}");
            return Err(JobError::new(
                "internal",
                "the operation's instance crashed and was restarted",
            ));
        }
        Err(e) => return Err(JobError::new("unavailable", e.to_string())),
    };
    let outputs = list_outputs(&work.join(OUT))
        .map_err(|e| JobError::new("io", format!("the job's outputs: {e}")))?;
    inner.update(id, |job| {
        job.status.result = reply.result.clone();
        job.status.outputs = outputs.clone();
    });
    if !reply.ok {
        return Err(reply
            .error
            .unwrap_or_else(|| JobError::new("internal", "the operation failed")));
    }
    // Upload.
    let mut failures = Vec::new();
    for (k, output) in spec.outputs.iter().enumerate() {
        if inner.cancelled(id) {
            return Ok(());
        }
        inner.update(id, |job| {
            job.status.progress = Some(Progress {
                phase: Phase::Upload,
                done: k,
                total: spec.outputs.len(),
            });
        });
        match send(inner, &work.join(OUT), output) {
            Ok(to) => {
                inner.update(id, |job| {
                    if let Some(o) = job
                        .status
                        .outputs
                        .iter_mut()
                        .find(|o| o.path == output.path)
                    {
                        o.sent_to = Some(to);
                    }
                });
            }
            Err(e) => failures.push(e.at(&output.path)),
        }
    }
    if !failures.is_empty() {
        let first = failures.remove(0);
        inner.update(id, |job| job.status.warnings.extend(failures));
        return Err(first);
    }
    Ok(())
}

/// Place one input at `to`; its size.
fn stage(
    inner: &Inner,
    input: &crate::spec::Input,
    to: &Path,
    budget: u64,
) -> Result<u64, JobError> {
    let too_large = || {
        JobError::new(
            "too-large",
            format!(
                "past the {} bytes a job's inputs may have",
                inner.config.max_input_bytes
            ),
        )
    };
    if let Some(url) = &input.url {
        let mut policy = inner.config.fetch.clone();
        policy.limits.max_bytes = policy.limits.max_bytes.min(budget);
        return fetch::fetch_to_file(&policy, url, to)
            .map_err(|e| JobError::new(e.kind.code(), e.message));
    }
    if let Some(data) = &input.data {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data.trim())
            .map_err(|e| JobError::new("invalid-spec", format!("`data` is not base64: {e}")))?;
        if bytes.len() as u64 > budget {
            return Err(too_large());
        }
        std::fs::write(to, &bytes).map_err(|e| JobError::new("io", e.to_string()))?;
        return Ok(bytes.len() as u64);
    }
    let local = input.local.as_deref().unwrap_or_default();
    let at = VPath::parse(local).map_err(|e| JobError::new("invalid-spec", e.message))?;
    let from = inner
        .mounts
        .native(&at)
        .map_err(|e| JobError::new("not-found", e.message))?;
    let meta = std::fs::metadata(&from)
        .map_err(|e| JobError::new("not-found", format!("{local}: {e}")))?;
    if !meta.is_file() {
        return Err(JobError::new("not-found", format!("{local} is not a file")));
    }
    if meta.len() > budget {
        return Err(too_large());
    }
    std::fs::copy(&from, to).map_err(|e| JobError::new("io", format!("{local}: {e}")))
}

/// The job store, made the server's own (engine ADR 1366): a folder, not
/// a link to one, that only the server's user may enter. A store another
/// user made (the shared temporary folder's `paged-jobs`, say) is refused:
/// its permissions cannot be set by anyone but its owner.
fn private_store(store: &Path) -> Result<(), String> {
    let refuse = |why: String| format!("the job store {}: {why}", store.display());
    std::fs::create_dir_all(store).map_err(|e| refuse(e.to_string()))?;
    let meta = std::fs::symlink_metadata(store).map_err(|e| refuse(e.to_string()))?;
    if !meta.file_type().is_dir() {
        return Err(refuse("is a link or not a folder".into()));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(store, std::fs::Permissions::from_mode(0o700)).map_err(|e| {
            refuse(format!(
                "cannot be made the server's own ({e}); name a store of this user's with --store"
            ))
        })?;
    }
    Ok(())
}

/// Take the store for this server until the file is closed (the server's
/// end, however it ends): two servers on one store would each remove the
/// other's jobs as a previous run's.
fn lock_store(store: &Path) -> Result<std::fs::File, String> {
    let path = store.join("lock");
    let refuse = |why: &dyn std::fmt::Display| format!("the job store {}: {why}", store.display());
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&path)
        .map_err(|e| refuse(&e))?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(std::fs::TryLockError::WouldBlock) => Err(refuse(
            &"another job server runs on it; name another with --store",
        )),
        // A file system without locks: one server a store by agreement.
        Err(std::fs::TryLockError::Error(e)) if e.kind() == std::io::ErrorKind::Unsupported => {
            Ok(file)
        }
        Err(std::fs::TryLockError::Error(e)) => Err(refuse(&e)),
    }
}

/// The bytes of `spec` as JSON: what a waiting job holds, near enough.
fn size_of_request(spec: &JobSpec) -> u64 {
    struct Count(u64);
    impl std::io::Write for Count {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0 += bytes.len() as u64;
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(0);
    let _ = serde_json::to_writer(&mut count, spec);
    count.0
}

/// Whether `file` is a plain file below `dir`: not a link, and not reached
/// through one (engine ADR 1366).
fn plain_file_below(dir: &Path, file: &Path) -> bool {
    let plain = std::fs::symlink_metadata(file).is_ok_and(|m| m.file_type().is_file());
    plain
        && match (dir.canonicalize(), file.canonicalize()) {
            (Ok(dir), Ok(file)) => file.starts_with(dir),
            _ => false,
        }
}

/// Send one output where it goes; where that was, as the status says it.
fn send(inner: &Inner, out: &Path, output: &crate::spec::Output) -> Result<String, JobError> {
    let file = out.join(&output.path);
    if !plain_file_below(out, &file) {
        return Err(JobError::new(
            "output-missing",
            "the operation wrote no such output",
        ));
    }
    if let Some(url) = &output.url {
        let content_type = output
            .content_type
            .clone()
            .unwrap_or_else(|| crate::content_type(&output.path).to_string());
        let mut policy = inner.config.fetch.clone();
        // An upload is the job's output, as large as the operation made it.
        policy.limits.max_bytes = u64::MAX;
        fetch::put_file(&policy, url, &file, &content_type)
            .map_err(|e| JobError::new(e.kind.code(), e.message))?;
        let origin = fetch::Origin::of(url)
            .map(|o| o.to_string())
            .unwrap_or_default();
        return Ok(origin);
    }
    let local = output.local.as_deref().unwrap_or_default();
    let at = VPath::parse(local).map_err(|e| JobError::new("invalid-spec", e.message))?;
    let to = inner
        .mounts
        .native_writable(&at)
        .map_err(|e| JobError::new("denied", e.message))?;
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(|e| JobError::new("io", e.to_string()))?;
    }
    let mut from = std::fs::File::open(&file).map_err(|e| JobError::new("io", e.to_string()))?;
    paged_host::write_whole_with(&to, |to| std::io::copy(&mut from, to))
        .map_err(|e| JobError::new("io", format!("{local}: {e}")))?;
    Ok(local.to_string())
}

/// Every file below `out`, by its relative path, in order.
fn list_outputs(out: &Path) -> std::io::Result<Vec<OutputFile>> {
    let mut files = Vec::new();
    let mut stack = vec![(out.to_path_buf(), String::new())];
    while let Some((dir, rel)) = stack.pop() {
        for entry in std::fs::read_dir(&dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = if rel.is_empty() {
                name
            } else {
                format!("{rel}/{name}")
            };
            let kind = entry.file_type()?;
            if kind.is_dir() {
                stack.push((entry.path(), path));
            } else if kind.is_file() && plain_relative(&path) {
                files.push(OutputFile {
                    size: entry.metadata()?.len(),
                    sha256: crate::sha256_file(&entry.path())?,
                    path,
                    url: None,
                    sent_to: None,
                });
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

/// Remove ended jobs past the retention period, with their folders.
fn sweep(inner: &Arc<Inner>) {
    let retention = inner.config.retention;
    let tick = (retention / 4).clamp(Duration::from_millis(50), Duration::from_secs(60));
    let keep = retention.as_millis() as u64;
    loop {
        let gone: Vec<String> = {
            let mut state = inner.lock();
            if state.stopping {
                return;
            }
            let now = now_ms();
            let gone: Vec<String> = state
                .jobs
                .iter()
                .filter(|(_, j)| j.finished_ms.is_some_and(|f| now.saturating_sub(f) >= keep))
                .map(|(id, _)| id.clone())
                .collect();
            for id in &gone {
                state.jobs.remove(id);
            }
            state.order.retain(|id| !gone.contains(id));
            if gone.is_empty() {
                let _ = inner
                    .wake
                    .wait_timeout(state, tick)
                    .unwrap_or_else(|p| p.into_inner());
            }
            gone
        };
        for id in gone {
            let _ = std::fs::remove_dir_all(inner.folder(&id));
        }
    }
}

/// The job a full store removes to make room: the one that ended first,
/// as its retention runs from its end (engine ADR 1366), so a long job that
/// ended a moment ago stays for its caller to read. `ended` is in
/// submission order, which breaks a tie.
fn first_ended<'a>(ended: impl Iterator<Item = (&'a String, u64)>) -> Option<String> {
    let mut first: Option<(&String, u64)> = None;
    for (id, at) in ended {
        if first.is_none_or(|(_, f)| at < f) {
            first = Some((id, at));
        }
    }
    first.map(|(id, _)| id.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Engine ADR 1366: a full store makes room with the job that ended
    /// first, not the one submitted first, which may have ended just now.
    #[test]
    fn a_full_store_removes_the_job_that_ended_first() {
        let ids: Vec<String> = ["long", "quick", "next"].map(String::from).into();
        let ended = [(&ids[0], 900), (&ids[1], 100), (&ids[2], 500)];
        assert_eq!(first_ended(ended.into_iter()).as_deref(), Some("quick"));
        let tie = [(&ids[0], 100), (&ids[1], 100)];
        assert_eq!(first_ended(tie.into_iter()).as_deref(), Some("long"));
        assert_eq!(first_ended(std::iter::empty()), None);
    }

    /// Engine ADR 1366: an output is a plain file of the job's own; a link
    /// to anything else is no output.
    #[cfg(unix)]
    #[test]
    fn an_output_is_a_plain_file_of_the_jobs_own() {
        let out = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        std::fs::write(out.path().join("a.pdf"), b"%PDF").unwrap();
        std::fs::write(elsewhere.path().join("secret"), b"s").unwrap();
        std::os::unix::fs::symlink(elsewhere.path().join("secret"), out.path().join("b.pdf"))
            .unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), out.path().join("d")).unwrap();
        assert!(plain_file_below(out.path(), &out.path().join("a.pdf")));
        assert!(!plain_file_below(out.path(), &out.path().join("b.pdf")));
        assert!(!plain_file_below(out.path(), &out.path().join("d/secret")));
        assert!(!plain_file_below(out.path(), &out.path().join("none.pdf")));
    }

    /// The store is the server's own: made private; a link is refused.
    #[cfg(unix)]
    #[test]
    fn the_store_is_the_servers_own() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let store = dir.path().join("store");
        private_store(&store).unwrap();
        let mode = std::fs::metadata(&store).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700);
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&store, &link).unwrap();
        assert!(private_store(&link).unwrap_err().contains("is a link"));
    }
}
