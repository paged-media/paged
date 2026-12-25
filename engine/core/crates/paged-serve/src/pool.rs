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

//! Instances (engine ADR 1324 §6, ADR 1328): workers that each own what a
//! factory builds, fed by one dispatcher. A call is a request's bytes and
//! answers bytes, so it can cross into a child process: an instance is a
//! thread that owns its worker ([`Isolation::Thread`]: development and
//! tests) or a supervised child process ([`Isolation::Process`]: the
//! production default), and the caller cannot tell which.
//!
//! - A call goes to any free instance ([`Affinity::Any`]), to one instance
//!   ([`Affinity::Instance`]: a port of its own), or to the instance a
//!   [`Sticky`] binding holds (a session stays on its instance).
//! - The queue is bounded in its calls and their bytes: a call beyond it is
//!   [`CallError::Busy`] at once.
//! - A panic answers [`CallError::Panicked`]; in a child, a crash (an
//!   abort, a stack overflow, an out-of-memory abort, an exit) answers
//!   [`CallError::Crashed`]; a call past the pool's deadline whose child is
//!   still running answers [`CallError::TimedOut`] and its child is killed
//!   (one that had ended, or was ending, on its own is a crash). Each
//!   rebuilds the instance (a new worker, or a new child), and the next
//!   call runs on it.
//! - [`Pool::status`] and [`Pool::restart`] serve the admin endpoint.

use std::collections::VecDeque;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use crate::events::{now_ms, Event, EventLog};

/// What runs inside an instance: answers a call's request with bytes. It is
/// built on the instance's thread (or in its child process), so it need not
/// be `Send`: a document host is not.
pub trait Worker {
    fn call(&mut self, request: &[u8]) -> Vec<u8>;

    /// Get ready for the first call before the instance says it is ready
    /// (engine ADR 1365): pay now what the first call would pay once (the
    /// system's fonts indexed, the scripting runtime's first context), so
    /// the first call on a warm instance costs no start-up. Runs once, as
    /// the worker is built; the default does nothing.
    fn warm(&mut self) {}
}

/// The environment variable that turns the warm-up off (`0`), to measure
/// what a cold instance's first call costs (engine ADR 1365).
pub const WARM_ENV: &str = "PAGED_SERVE_WARM";

/// Who an instance is, given to the factory that builds its worker.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstanceInfo {
    /// The pool's name.
    pub pool: String,
    /// The instance's index in its pool, from 0.
    pub index: usize,
    /// How often the instance has started, from 1.
    pub generation: u64,
}

/// What builds an instance's worker, borrowed.
pub type BuildWorker<'a> = dyn Fn(&InstanceInfo) -> Result<Box<dyn Worker>, String> + 'a;

/// The builder of an instance's worker.
pub type WorkerFactory =
    Arc<dyn Fn(&InstanceInfo) -> Result<Box<dyn Worker>, String> + Send + Sync>;

/// The command that starts an instance's child process: the program (the
/// running `paged`, `std::env::current_exe()`), its arguments (a hidden
/// subcommand that calls [`crate::serve_child`]) and its environment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChildCommand {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
}

/// Where an instance's worker runs.
#[derive(Clone)]
pub enum Isolation {
    /// On a thread of the server's process. A panic is caught and the
    /// worker rebuilt; a crash ends the whole server, and a call past the
    /// deadline runs to its end (the event log records it): only the
    /// budget inside the worker stops a script.
    Thread(WorkerFactory),
    /// In a child process the instance's thread supervises: anything that
    /// ends the child ends only it, and a call past the deadline kills it.
    Process(ChildCommand),
}

impl Isolation {
    fn name(&self) -> &'static str {
        match self {
            Isolation::Thread(_) => "thread",
            Isolation::Process(_) => "process",
        }
    }
}

impl std::fmt::Debug for Isolation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Isolation::Thread(_) => f.write_str("Thread(..)"),
            Isolation::Process(c) => f.debug_tuple("Process").field(c).finish(),
        }
    }
}

/// How many instances, how many calls may wait, and how long a call and a
/// start may take.
#[derive(Debug, Clone)]
pub struct PoolConfig {
    /// The instances' name, in thread names and logs.
    pub name: String,
    /// At least one.
    pub instances: usize,
    /// Calls that wait for an instance; one more is answered
    /// [`CallError::Busy`].
    pub queue: usize,
    /// The bytes of the calls that wait, together; a call that would have
    /// to wait past them is answered [`CallError::Busy`].
    pub queue_bytes: usize,
    /// How long a call may run; `None` lets it run (InDesign Server sets
    /// none). A child past it is killed.
    pub call_timeout: Option<Duration>,
    /// How long an instance may take to start (a child's startup scripts
    /// included).
    pub start_timeout: Duration,
    /// Warm spares per instance (process isolation only; engine ADR 1365):
    /// children started ahead and ready, so a restart costs the next call
    /// no start-up. Each is a process of its own, its memory included.
    pub spares: usize,
    /// Where the instances' events go.
    pub events: EventLog,
}

/// [`PoolConfig::queue_bytes`]' default: 1 GiB.
pub const DEFAULT_QUEUE_BYTES: usize = 1 << 30;

impl Default for PoolConfig {
    /// One instance, as InDesign Server runs one: calls are answered in
    /// order and the state persists between them.
    fn default() -> Self {
        PoolConfig {
            name: "instance".into(),
            instances: 1,
            queue: 64,
            queue_bytes: DEFAULT_QUEUE_BYTES,
            call_timeout: None,
            start_timeout: Duration::from_secs(120),
            spares: 0,
            events: EventLog::off(),
        }
    }
}

/// How long a supervisor waits for a call whose script has `limit`: the
/// limit and a grace (two seconds and a tenth of it), so the script's own
/// budget stops it first and the supervisor only what does not stop.
pub fn kill_after(limit: Duration) -> Duration {
    limit + Duration::from_secs(2) + limit / 10
}

/// Why a call gave no result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CallError {
    /// Every instance is busy and the queue is full.
    Busy,
    /// The call panicked. The message is for the server's log; the instance
    /// was rebuilt.
    Panicked(String),
    /// The instance's process ended during the call, or was ending when the
    /// deadline passed (the text says how: a signal, an exit status). It was
    /// started again.
    Crashed(String),
    /// The call ran past the pool's deadline with its child still running:
    /// the child was killed and started again.
    TimedOut,
    /// The instance a [`Sticky`] binding names was restarted since the
    /// binding was made (or last told): what it held is gone.
    Restarted,
    /// The instance (or every instance) has stopped: it could not be
    /// started again.
    Stopped,
}

impl std::fmt::Display for CallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CallError::Busy => f.write_str("every instance is busy and the queue is full"),
            CallError::Panicked(_) => f.write_str("the instance failed on this call"),
            CallError::Crashed(how) => write!(f, "the instance crashed on this call ({how})"),
            CallError::TimedOut => f.write_str("the call ran past the server's time limit"),
            CallError::Restarted => f.write_str("the instance was restarted since"),
            CallError::Stopped => f.write_str("no instance is running"),
        }
    }
}

impl std::error::Error for CallError {}

/// Which instance a call goes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Affinity {
    /// The first free instance.
    Any,
    /// This instance only.
    Instance(usize),
}

/// What an instance is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstanceState {
    Starting,
    Idle,
    Busy,
    Stopped,
}

impl InstanceState {
    pub fn as_str(self) -> &'static str {
        match self {
            InstanceState::Starting => "starting",
            InstanceState::Idle => "idle",
            InstanceState::Busy => "busy",
            InstanceState::Stopped => "stopped",
        }
    }
}

/// One instance as the admin endpoint reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstanceStatus {
    pub index: usize,
    pub state: InstanceState,
    /// `thread` or `process`.
    pub isolation: &'static str,
    /// The child's process id.
    pub pid: Option<u32>,
    /// How often it has started, from 1.
    pub generation: u64,
    pub calls: u64,
    pub panics: u64,
    pub crashes: u64,
    pub timeouts: u64,
    /// Sessions bound to it ([`Sticky`]).
    pub sessions: usize,
    /// Calls waiting for it alone.
    pub queued: usize,
    /// When it last finished a call (milliseconds since the Unix epoch).
    pub last_call_ms: Option<u64>,
    /// Its warm spares started and ready (engine ADR 1365).
    pub spares: usize,
}

/// A call waiting for an instance.
pub(crate) struct Job {
    pub request: Vec<u8>,
    pub reply: SyncSender<Result<Vec<u8>, CallError>>,
    /// Set by the caller to withdraw the call while it waits.
    pub withdrawn: Option<Arc<AtomicBool>>,
}

impl Job {
    fn is_withdrawn(&self) -> bool {
        self.withdrawn
            .as_ref()
            .is_some_and(|w| w.load(Ordering::SeqCst))
    }
}

/// What the dispatcher knows of one instance.
pub(crate) struct Slot {
    pub pinned: VecDeque<Job>,
    pub status: InstanceStatus,
    pub restart: bool,
    /// The child, so a restart or the pool's end can kill it.
    pub child: Option<Arc<Mutex<std::process::Child>>>,
    /// The instance's ready spares, so the pool's end kills them too.
    pub spares: Vec<Arc<Mutex<std::process::Child>>>,
}

pub(crate) struct Book {
    pub any: VecDeque<Job>,
    pub slots: Vec<Slot>,
    pub stopping: bool,
    pub last_activity_ms: u64,
}

pub(crate) struct Shared {
    pub name: String,
    pub book: Mutex<Book>,
    pub cv: Condvar,
    pub queue: usize,
    pub queue_bytes: usize,
    pub events: EventLog,
    pub call_timeout: Option<Duration>,
    pub start_timeout: Duration,
    pub spares: usize,
    isolation: &'static str,
}

/// What an instance's loop is told to do next.
pub(crate) enum Next {
    Run(Job),
    Restart,
    Stop,
}

impl Shared {
    pub fn lock(&self) -> MutexGuard<'_, Book> {
        self.book.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn event(&self, index: usize, what: &str, ms: Option<f64>, detail: Option<String>) {
        let (pid, generation) = {
            let book = self.lock();
            let s = &book.slots[index].status;
            (s.pid, s.generation)
        };
        self.events.write(&Event {
            at_ms: now_ms(),
            pool: self.name.clone(),
            instance: index,
            what: what.to_string(),
            pid,
            generation,
            ms,
            detail,
        });
    }

    /// The next thing instance `i` does; waits while there is nothing.
    pub fn next(&self, i: usize) -> Next {
        let mut book = self.lock();
        loop {
            if book.stopping {
                return Next::Stop;
            }
            if book.slots[i].restart {
                book.slots[i].restart = false;
                return Next::Restart;
            }
            let job = match book.slots[i].pinned.pop_front() {
                Some(job) => Some(job),
                None => book.any.pop_front(),
            };
            if let Some(job) = job {
                if job.is_withdrawn() {
                    // Its caller is answered by the reply's end.
                    book.slots[i].status.queued = book.slots[i].pinned.len();
                    continue;
                }
                book.slots[i].status.state = InstanceState::Busy;
                book.slots[i].status.queued = book.slots[i].pinned.len();
                return Next::Run(job);
            }
            book.slots[i].status.state = InstanceState::Idle;
            book = self.cv.wait(book).unwrap_or_else(|p| p.into_inner());
        }
    }

    /// A call on instance `i` ended.
    pub fn finished(&self, i: usize, outcome: &Result<Vec<u8>, CallError>) {
        let mut book = self.lock();
        let now = now_ms();
        book.last_activity_ms = now;
        let s = &mut book.slots[i].status;
        s.calls += 1;
        s.last_call_ms = Some(now);
        match outcome {
            Err(CallError::Panicked(_)) => s.panics += 1,
            Err(CallError::Crashed(_)) => s.crashes += 1,
            Err(CallError::TimedOut) => s.timeouts += 1,
            _ => {}
        }
    }

    /// Instance `i` (re)started: a new generation.
    pub fn started(
        &self,
        i: usize,
        pid: Option<u32>,
        child: Option<Arc<Mutex<std::process::Child>>>,
    ) {
        let mut book = self.lock();
        let slot = &mut book.slots[i];
        slot.status.generation += 1;
        slot.status.pid = pid;
        slot.status.state = InstanceState::Idle;
        slot.child = child;
        book.last_activity_ms = now_ms();
        drop(book);
        self.cv.notify_all();
    }

    /// Instance `i` stopped for good: its own calls fail, and so do the
    /// rest when no instance is left.
    pub fn stopped(&self, i: usize) {
        let mut book = self.lock();
        book.slots[i].status.state = InstanceState::Stopped;
        book.slots[i].child = None;
        let pinned: Vec<Job> = book.slots[i].pinned.drain(..).collect();
        let none_left = book
            .slots
            .iter()
            .all(|s| s.status.state == InstanceState::Stopped);
        let rest: Vec<Job> = if none_left {
            book.any.drain(..).collect()
        } else {
            Vec::new()
        };
        drop(book);
        for job in pinned.into_iter().chain(rest) {
            let _ = job.reply.send(Err(CallError::Stopped));
        }
        self.cv.notify_all();
    }
}

struct Inner {
    shared: Arc<Shared>,
}

impl Drop for Inner {
    fn drop(&mut self) {
        let children: Vec<_> = {
            let mut book = self.shared.lock();
            book.stopping = true;
            book.slots
                .iter_mut()
                .flat_map(|s| s.child.take().into_iter().chain(s.spares.drain(..)))
                .collect()
        };
        self.shared.cv.notify_all();
        for child in children {
            let mut c = child.lock().unwrap_or_else(|p| p.into_inner());
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

/// Instances (see the module documentation). Cloning shares them; they stop
/// (their children killed) when the last clone is dropped.
#[derive(Clone)]
pub struct Pool {
    inner: Arc<Inner>,
}

/// A session bound to an instance: calls through it go to that instance.
/// Dropping it unbinds the session.
pub struct Sticky {
    shared: Arc<Shared>,
    instance: usize,
    generation: u64,
}

impl Sticky {
    /// The instance the session is bound to.
    pub fn instance(&self) -> usize {
        self.instance
    }
}

impl Drop for Sticky {
    fn drop(&mut self) {
        let mut book = self.shared.lock();
        let s = &mut book.slots[self.instance].status;
        s.sessions = s.sessions.saturating_sub(1);
    }
}

impl std::fmt::Debug for Sticky {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Sticky")
            .field("instance", &self.instance)
            .field("generation", &self.generation)
            .finish()
    }
}

/// What a panic carried, as text.
pub(crate) fn panic_text(payload: &(dyn std::any::Any + Send)) -> String {
    payload
        .downcast_ref::<&str>()
        .map(|s| s.to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "no message".to_string())
}

/// `factory(info)`, with a panic in it as an error.
pub(crate) fn build(factory: &BuildWorker, info: &InstanceInfo) -> Result<Box<dyn Worker>, String> {
    build_warm(factory, info).map(|(worker, _)| worker)
}

/// Build the worker and warm it (unless [`WARM_ENV`] is `0`): the worker
/// and the warm-up's time in milliseconds.
pub(crate) fn build_warm(
    factory: &BuildWorker,
    info: &InstanceInfo,
) -> Result<(Box<dyn Worker>, f64), String> {
    catch_unwind(AssertUnwindSafe(|| {
        let mut worker = factory(info)?;
        let t0 = Instant::now();
        if std::env::var(WARM_ENV).map_or(true, |v| v != "0") {
            worker.warm();
        }
        Ok((worker, t0.elapsed().as_secs_f64() * 1000.0))
    }))
    .unwrap_or_else(|p| Err(format!("panicked: {}", panic_text(p.as_ref()))))
}

impl Pool {
    /// Start `config.instances` instances as `isolation` says. Answers once
    /// every instance has started (built its worker, its child answered
    /// ready), or the first one's failure.
    pub fn start(config: PoolConfig, isolation: Isolation) -> Result<Pool, String> {
        crate::faults::warn_when_on();
        let instances = config.instances.max(1);
        let slots = (0..instances)
            .map(|index| Slot {
                pinned: VecDeque::new(),
                status: InstanceStatus {
                    index,
                    state: InstanceState::Starting,
                    isolation: isolation.name(),
                    pid: None,
                    generation: 0,
                    calls: 0,
                    panics: 0,
                    crashes: 0,
                    timeouts: 0,
                    sessions: 0,
                    queued: 0,
                    last_call_ms: None,
                    spares: 0,
                },
                restart: false,
                child: None,
                spares: Vec::new(),
            })
            .collect();
        let shared = Arc::new(Shared {
            name: config.name.clone(),
            book: Mutex::new(Book {
                any: VecDeque::new(),
                slots,
                stopping: false,
                last_activity_ms: now_ms(),
            }),
            cv: Condvar::new(),
            queue: config.queue,
            queue_bytes: config.queue_bytes,
            events: config.events.clone(),
            call_timeout: config.call_timeout,
            start_timeout: config.start_timeout,
            spares: config.spares,
            isolation: isolation.name(),
        });
        let pool = Pool {
            inner: Arc::new(Inner {
                shared: shared.clone(),
            }),
        };
        let (ready_tx, ready_rx) = sync_channel::<Result<(), String>>(instances);
        for index in 0..instances {
            let (shared, ready, isolation) = (shared.clone(), ready_tx.clone(), isolation.clone());
            let name = format!("{}-{index}", config.name);
            std::thread::Builder::new()
                .name(name)
                .spawn(move || match isolation {
                    Isolation::Thread(factory) => thread_instance(shared, index, factory, ready),
                    Isolation::Process(command) => {
                        crate::process::supervise(shared, index, command, ready)
                    }
                })
                .map_err(|e| format!("starting {}: {e}", config.name))?;
        }
        drop(ready_tx);
        for _ in 0..instances {
            match ready_rx.recv() {
                Ok(Ok(())) => {}
                Ok(Err(e)) => return Err(e),
                Err(_) => return Err(format!("{} stopped while starting", config.name)),
            }
        }
        Ok(pool)
    }

    fn shared(&self) -> &Arc<Shared> {
        &self.inner.shared
    }

    /// How many instances the pool runs.
    pub fn instances(&self) -> usize {
        self.shared().lock().slots.len()
    }

    /// The pool's name.
    pub fn name(&self) -> &str {
        &self.shared().name
    }

    /// `thread` or `process`.
    pub fn isolation(&self) -> &'static str {
        self.shared().isolation
    }

    /// Run `request` on the first free instance and wait for its answer.
    pub fn call(&self, request: Vec<u8>) -> Result<Vec<u8>, CallError> {
        self.call_on(Affinity::Any, request)
    }

    /// Run `request` where `affinity` says and wait for its answer. Answers
    /// [`CallError::Busy`] at once when the queue is full.
    pub fn call_on(&self, affinity: Affinity, request: Vec<u8>) -> Result<Vec<u8>, CallError> {
        self.call_unless(affinity, request, None)
    }

    /// [`Pool::call_on`] for a call its caller may take back: once
    /// `withdrawn` is set, the call is not started (and answers
    /// [`CallError::Stopped`]). Set it before [`Pool::restart`], and the
    /// call either never starts or is ended by the restart.
    pub fn call_unless(
        &self,
        affinity: Affinity,
        request: Vec<u8>,
        withdrawn: Option<Arc<AtomicBool>>,
    ) -> Result<Vec<u8>, CallError> {
        let shared = self.shared();
        let (reply, answer) = sync_channel::<Result<Vec<u8>, CallError>>(1);
        {
            let mut book = shared.lock();
            let alive = |s: &Slot| s.status.state != InstanceState::Stopped;
            let free = |s: &Slot| s.status.state == InstanceState::Idle && s.pinned.is_empty();
            let waiting = book.any.len() + book.slots.iter().map(|s| s.pinned.len()).sum::<usize>();
            // Whether this call, having to wait, has room to.
            let held: usize = book
                .slots
                .iter()
                .flat_map(|s| s.pinned.iter())
                .chain(book.any.iter())
                .map(|job| job.request.len())
                .sum();
            let fits = held.saturating_add(request.len()) <= shared.queue_bytes;
            let job = Job {
                request,
                reply,
                withdrawn,
            };
            match affinity {
                Affinity::Any => {
                    if !book.slots.iter().any(alive) {
                        return Err(CallError::Stopped);
                    }
                    let idle = book.slots.iter().filter(|s| free(s)).count();
                    if waiting >= shared.queue + idle || (waiting >= idle && !fits) {
                        return Err(CallError::Busy);
                    }
                    book.any.push_back(job);
                }
                Affinity::Instance(i) => {
                    let Some(slot) = book.slots.get(i) else {
                        return Err(CallError::Stopped);
                    };
                    if !alive(slot) {
                        return Err(CallError::Stopped);
                    }
                    let idle = usize::from(free(slot));
                    if waiting >= shared.queue + idle || (idle == 0 && !fits) {
                        return Err(CallError::Busy);
                    }
                    book.slots[i].pinned.push_back(job);
                    book.slots[i].status.queued = book.slots[i].pinned.len();
                }
            }
        }
        shared.cv.notify_all();
        // A child past the deadline is killed by its supervisor, which
        // answers; a thread cannot be stopped from outside and answers when
        // its call ends (the budget inside the worker is what stops a script).
        answer.recv().unwrap_or(Err(CallError::Stopped))
    }

    /// Bind a session to the instance with the fewest sessions (then the
    /// fewest waiting calls).
    pub fn stick(&self) -> Result<Sticky, CallError> {
        let shared = self.shared();
        let mut book = shared.lock();
        let best = book
            .slots
            .iter()
            .filter(|s| s.status.state != InstanceState::Stopped)
            .min_by_key(|s| (s.status.sessions, s.pinned.len(), s.status.index))
            .map(|s| s.status.index)
            .ok_or(CallError::Stopped)?;
        let status = &mut book.slots[best].status;
        status.sessions += 1;
        Ok(Sticky {
            shared: shared.clone(),
            instance: best,
            generation: status.generation,
        })
    }

    /// Bind a session to instance `i` (a port of its own).
    pub fn stick_to(&self, i: usize) -> Result<Sticky, CallError> {
        let shared = self.shared();
        let mut book = shared.lock();
        let slot = book.slots.get_mut(i).ok_or(CallError::Stopped)?;
        slot.status.sessions += 1;
        Ok(Sticky {
            shared: shared.clone(),
            instance: i,
            generation: slot.status.generation,
        })
    }

    /// Run `request` on the session's instance. When that instance was
    /// restarted since the binding was made (or last told), the call is not
    /// run and answers [`CallError::Restarted`] once.
    pub fn call_sticky(&self, sticky: &mut Sticky, request: Vec<u8>) -> Result<Vec<u8>, CallError> {
        let generation = self.shared().lock().slots[sticky.instance]
            .status
            .generation;
        if generation != sticky.generation {
            sticky.generation = generation;
            return Err(CallError::Restarted);
        }
        let out = self.call_on(Affinity::Instance(sticky.instance), request);
        if matches!(
            out,
            Err(CallError::Panicked(_) | CallError::Crashed(_) | CallError::TimedOut)
        ) {
            // The caller was told; the session carries on with the new instance.
            sticky.generation = self.shared().lock().slots[sticky.instance]
                .status
                .generation;
        }
        out
    }

    /// Every instance as the admin endpoint reports it.
    pub fn status(&self) -> Vec<InstanceStatus> {
        self.shared()
            .lock()
            .slots
            .iter()
            .map(|s| InstanceStatus {
                spares: s.spares.len(),
                ..s.status.clone()
            })
            .collect()
    }

    /// When an instance last started or finished a call (milliseconds since
    /// the Unix epoch).
    pub fn last_activity_ms(&self) -> u64 {
        self.shared().lock().last_activity_ms
    }

    /// Restart instance `i`: a child is killed at once (a call in flight
    /// answers [`CallError::Crashed`]); a thread's worker is rebuilt when its
    /// call in flight ends.
    pub fn restart(&self, i: usize) -> Result<(), String> {
        let shared = self.shared();
        let child = {
            let mut book = shared.lock();
            let slot = book
                .slots
                .get_mut(i)
                .ok_or_else(|| format!("there is no instance {i}"))?;
            if slot.status.state == InstanceState::Stopped {
                return Err(format!("instance {i} has stopped"));
            }
            slot.restart = true;
            slot.child.clone()
        };
        shared.cv.notify_all();
        if let Some(child) = child {
            let _ = child.lock().unwrap_or_else(|p| p.into_inner()).kill();
        }
        Ok(())
    }
}

/// An instance on a thread of the server's process.
fn thread_instance(
    shared: Arc<Shared>,
    index: usize,
    factory: WorkerFactory,
    ready: SyncSender<Result<(), String>>,
) {
    let info = |generation| InstanceInfo {
        pool: shared.name.clone(),
        index,
        generation,
    };
    let mut worker = match build(&*factory, &info(1)) {
        Ok(w) => w,
        Err(e) => {
            shared.event(index, "start-failed", None, Some(e.clone()));
            shared.stopped(index);
            let _ = ready.send(Err(format!(
                "{}-{index} could not build its worker: {e}",
                shared.name
            )));
            return;
        }
    };
    shared.started(index, None, None);
    shared.event(index, "started", None, None);
    let _ = ready.send(Ok(()));
    drop(ready);
    let rebuild = |worker: &mut Box<dyn Worker>, why: &str| -> bool {
        let generation = shared.lock().slots[index].status.generation + 1;
        match build(&*factory, &info(generation)) {
            Ok(fresh) => {
                // The old worker may be half-changed by a panic; dropping it
                // may panic too.
                let old = std::mem::replace(worker, fresh);
                let _ = catch_unwind(AssertUnwindSafe(move || drop(old)));
                shared.started(index, None, None);
                shared.event(index, "restarted", None, Some(why.to_string()));
                true
            }
            Err(e) => {
                shared.event(
                    index,
                    "stopped",
                    None,
                    Some(format!("rebuilding failed: {e}")),
                );
                shared.stopped(index);
                false
            }
        }
    };
    loop {
        let job = match shared.next(index) {
            Next::Stop => return,
            Next::Restart => {
                if !rebuild(&mut worker, "restarted by the administrator") {
                    return;
                }
                continue;
            }
            Next::Run(job) => job,
        };
        let started = Instant::now();
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            crate::faults::inject(&job.request);
            worker.call(&job.request)
        }))
        .map_err(|p| CallError::Panicked(panic_text(p.as_ref())));
        let ms = started.elapsed().as_secs_f64() * 1000.0;
        shared.finished(index, &outcome);
        if let Some(limit) = shared.call_timeout.filter(|l| started.elapsed() > *l) {
            shared.event(
                index,
                "timed-out",
                Some(ms),
                Some(format!(
                    "the call ran {ms:.0} ms, past {} ms; in thread isolation it ran to its end",
                    limit.as_millis()
                )),
            );
        }
        let panicked = match &outcome {
            Err(CallError::Panicked(why)) => Some(why.clone()),
            _ => None,
        };
        let _ = job.reply.send(outcome);
        match panicked {
            Some(why) => {
                shared.event(index, "panicked", Some(ms), Some(why));
                if !rebuild(&mut worker, "a call panicked") {
                    return;
                }
            }
            None => shared.event(index, "call", Some(ms), None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::mpsc::{channel, Receiver, Sender};

    /// Appends each request to its state and answers the state.
    struct Append(Vec<u8>);

    impl Worker for Append {
        fn call(&mut self, request: &[u8]) -> Vec<u8> {
            match request {
                b"panic" => panic!("a bug"),
                b"wait" => {
                    std::thread::sleep(Duration::from_millis(200));
                    self.0.clone()
                }
                _ => {
                    self.0.extend_from_slice(request);
                    self.0.clone()
                }
            }
        }
    }

    fn threads(built: Arc<AtomicUsize>) -> Isolation {
        Isolation::Thread(Arc::new(move |_: &InstanceInfo| {
            built.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(Append(Vec::new())) as Box<dyn Worker>)
        }))
    }

    fn config(instances: usize, queue: usize) -> PoolConfig {
        PoolConfig {
            name: "t".into(),
            instances,
            queue,
            ..PoolConfig::default()
        }
    }

    #[test]
    fn calls_share_the_instances_state() {
        let pool = Pool::start(PoolConfig::default(), threads(Arc::default())).unwrap();
        for n in [b"a", b"b"] {
            pool.call(n.to_vec()).unwrap();
        }
        assert_eq!(pool.call(b"c".to_vec()).unwrap(), b"abc");
    }

    #[test]
    fn a_panic_rebuilds_the_worker_and_the_next_call_runs() {
        let built = Arc::new(AtomicUsize::new(0));
        let pool = Pool::start(PoolConfig::default(), threads(built.clone())).unwrap();
        pool.call(b"x".to_vec()).unwrap();
        assert_eq!(
            pool.call(b"panic".to_vec()),
            Err(CallError::Panicked("a bug".into()))
        );
        assert_eq!(pool.call(b"y".to_vec()).unwrap(), b"y", "a fresh worker");
        assert_eq!(built.load(Ordering::SeqCst), 2);
        let status = &pool.status()[0];
        assert_eq!((status.generation, status.panics, status.calls), (2, 1, 3));
    }

    /// With no queue, a call while the one instance works is busy at once,
    /// and the instance answers the next call when it is free again.
    #[test]
    fn a_full_queue_is_busy_at_once() {
        let pool = Pool::start(config(1, 0), threads(Arc::default())).unwrap();
        let p = pool.clone();
        let working = std::thread::spawn(move || loop {
            match p.call(b"wait".to_vec()) {
                Err(CallError::Busy) => std::thread::sleep(Duration::from_millis(2)),
                other => return other,
            }
        });
        let mut busy = false;
        for _ in 0..500 {
            if pool.status()[0].state == InstanceState::Busy {
                busy = pool.call(b"z".to_vec()) == Err(CallError::Busy);
                break;
            }
            std::thread::sleep(Duration::from_millis(1));
        }
        working.join().unwrap().unwrap();
        assert!(busy, "a call while the instance worked was busy");
        let mut answer = Err(CallError::Busy);
        for _ in 0..500 {
            answer = pool.call(b"q".to_vec());
            if answer != Err(CallError::Busy) {
                break;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(answer, Ok(b"q".to_vec()));
    }

    #[test]
    fn a_factory_that_fails_stops_the_start() {
        let err = Pool::start(
            PoolConfig::default(),
            Isolation::Thread(Arc::new(|_: &InstanceInfo| Err("no fonts".into()))),
        )
        .err()
        .unwrap();
        assert!(err.contains("no fonts"), "{err}");
    }

    /// Two sessions on two instances keep apart; a session stays on its
    /// instance, and the instances' states are their own.
    #[test]
    fn a_session_stays_on_its_instance() {
        let pool = Pool::start(config(2, 8), threads(Arc::default())).unwrap();
        let mut a = pool.stick().unwrap();
        let mut b = pool.stick().unwrap();
        assert_ne!(a.instance(), b.instance(), "the fewest sessions first");
        for _ in 0..3 {
            pool.call_sticky(&mut a, b"a".to_vec()).unwrap();
            pool.call_sticky(&mut b, b"b".to_vec()).unwrap();
        }
        assert_eq!(pool.call_sticky(&mut a, b"".to_vec()).unwrap(), b"aaa");
        assert_eq!(pool.call_sticky(&mut b, b"".to_vec()).unwrap(), b"bbb");
        assert_eq!(pool.status()[a.instance()].sessions, 1);
        drop(b);
        assert_eq!(pool.status().iter().map(|s| s.sessions).sum::<usize>(), 1);
    }

    /// A restart tells the session once; after it the session carries on
    /// on the fresh instance.
    #[test]
    fn a_restart_is_told_to_the_session_once() {
        let pool = Pool::start(config(1, 8), threads(Arc::default())).unwrap();
        let mut s = pool.stick().unwrap();
        pool.call_sticky(&mut s, b"a".to_vec()).unwrap();
        pool.restart(0).unwrap();
        // The rebuild happens on the instance's thread.
        for _ in 0..500 {
            if pool.status()[0].generation == 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(
            pool.call_sticky(&mut s, b"b".to_vec()),
            Err(CallError::Restarted)
        );
        assert_eq!(pool.call_sticky(&mut s, b"c".to_vec()).unwrap(), b"c");
    }

    /// The calls a worker was given.
    type Calls = Arc<Mutex<Vec<Vec<u8>>>>;

    /// A pool that records its calls; one of `wait` says it was entered and
    /// holds until the gate opens.
    fn gated(config: PoolConfig) -> (Pool, Calls, Receiver<()>, Sender<()>) {
        struct Gated {
            seen: Calls,
            entered: Sender<()>,
            gate: Arc<Mutex<Receiver<()>>>,
        }
        impl Worker for Gated {
            fn call(&mut self, request: &[u8]) -> Vec<u8> {
                self.seen.lock().unwrap().push(request.to_vec());
                if request.starts_with(b"wait") {
                    self.entered.send(()).unwrap();
                    self.gate.lock().unwrap().recv().unwrap();
                }
                Vec::new()
            }
        }
        let seen = Calls::default();
        let (entered, inside) = channel();
        let (open, gate) = channel();
        let gate = Arc::new(Mutex::new(gate));
        let entered = Mutex::new(entered);
        let record = seen.clone();
        let factory: WorkerFactory = Arc::new(move |_| {
            Ok(Box::new(Gated {
                seen: record.clone(),
                entered: entered.lock().unwrap().clone(),
                gate: gate.clone(),
            }))
        });
        let pool = Pool::start(config, Isolation::Thread(factory)).unwrap();
        (pool, seen, inside, open)
    }

    fn queued(pool: &Pool, n: usize) {
        while pool.status()[0].queued != n {
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    #[test]
    fn a_withdrawn_call_is_never_started() {
        let (pool, seen, inside, open) = gated(PoolConfig::default());
        let on = Affinity::Instance(0);
        std::thread::scope(|s| {
            let first = s.spawn(|| pool.call_on(on, b"wait".to_vec()));
            inside.recv().unwrap();
            let withdrawn = Arc::new(AtomicBool::new(false));
            let token = Some(withdrawn.clone());
            let second = s.spawn(|| pool.call_unless(on, b"second".to_vec(), token));
            queued(&pool, 1);
            withdrawn.store(true, Ordering::SeqCst);
            pool.restart(0).unwrap();
            open.send(()).unwrap();
            assert!(first.join().unwrap().is_ok());
            assert_eq!(second.join().unwrap(), Err(CallError::Stopped));
        });
        // Also when it is withdrawn before it is queued.
        let token = Some(Arc::new(AtomicBool::new(true)));
        assert!(pool.call_unless(on, b"third".to_vec(), token).is_err());
        assert!(pool.call_on(on, b"fourth".to_vec()).is_ok());
        assert_eq!(
            *seen.lock().unwrap(),
            [b"wait".to_vec(), b"fourth".to_vec()]
        );
    }

    #[test]
    fn the_calls_that_wait_are_bounded_in_bytes() {
        let (pool, _, inside, open) = gated(PoolConfig {
            queue_bytes: 10,
            ..PoolConfig::default()
        });
        for on in [Affinity::Any, Affinity::Instance(0)] {
            std::thread::scope(|s| {
                // Larger than the queue, but it does not wait.
                let first = s.spawn(|| pool.call_on(on, b"wait past the limit".to_vec()));
                inside.recv().unwrap();
                let second = s.spawn(|| pool.call_on(Affinity::Instance(0), vec![0; 6]));
                queued(&pool, 1);
                assert_eq!(pool.call_on(on, vec![0; 5]), Err(CallError::Busy));
                open.send(()).unwrap();
                assert!(first.join().unwrap().is_ok());
                assert!(second.join().unwrap().is_ok());
            });
            // The instance is idle once it asks for its next call.
            while pool.status()[0].state != InstanceState::Idle {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
    }
}
