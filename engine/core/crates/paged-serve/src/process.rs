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

//! Process isolation, the supervisor's half: an instance's thread starts
//! the child ([`ChildCommand`]), hands it calls over a private loopback
//! connection, and starts it again when it ends.
//!
//! The child is told where to connect and a token to prove it is the one
//! started (environment variables of [`crate::child`]); its standard output
//! and error become `output` events of the instance's log. Standard output
//! is not the channel, so nothing the child prints can corrupt a call. A
//! connection that does not give the token (another local process that
//! found the port first) is closed and the supervisor waits on for its
//! child (engine ADR 1366).
//!
//! Warm spares (engine ADR 1365): an instance may keep children started
//! ahead, ready (their worker built and warmed), beside the one that
//! answers. When the instance must start again (a crash, a time-out, the
//! administrator), a spare takes over at once and another is started in
//! the background; a restart without one starts the child there and then.
//!
//! A call ends with what became of its child: a frame (the answer, a
//! panic), the end of the connection (a crash: the child's descriptors
//! close as it ends, so this is as prompt as its exit status), or the
//! deadline. At the deadline the child is a time-out only when it was
//! still running and the kill ended it; one that had ended, or was ending,
//! on its own is a crash ([`past_deadline`]): a kernel that writes a
//! crashing process's core holds it, its connection open, until the core
//! is written, which can outlast the deadline.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::mpsc::{
    channel, sync_channel, Receiver, RecvTimeoutError, SendError, SyncSender, TryRecvError,
};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::auth::{random_hex, same_secret};
use crate::child::{ENV_ADDR, ENV_GENERATION, ENV_INDEX, ENV_POOL, ENV_TOKEN};
use crate::frame::{self, read_frame, read_frame_within, write_frame};
use crate::pool::{CallError, ChildCommand, Next, Shared};

/// A started child: the process, the connection, the frames it sends.
struct Running {
    process: Arc<Mutex<Child>>,
    pid: u32,
    stream: TcpStream,
    frames: Receiver<(u8, Vec<u8>)>,
}

/// How often a child that will not start is tried before its instance
/// stops.
const START_ATTEMPTS: u32 = 5;

/// A child's token: 128 bits from the system's random source.
fn token() -> String {
    random_hex(16)
}

/// The largest greeting read: a token, not a call.
const MAX_HELLO: u32 = 256;

/// What became of a child that ended: its exit status, as text.
fn ended(process: &Arc<Mutex<Child>>) -> String {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let mut p = process.lock().unwrap_or_else(|e| e.into_inner());
        match p.try_wait() {
            Ok(Some(status)) => return status.to_string(),
            Ok(None) if Instant::now() < deadline => {}
            Ok(None) => {
                let _ = p.kill();
                return p
                    .wait()
                    .map_or_else(|e| e.to_string(), |s| format!("{s}, killed"));
            }
            Err(e) => return e.to_string(),
        }
        drop(p);
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn kill(process: &Arc<Mutex<Child>>) {
    let mut p = process.lock().unwrap_or_else(|e| e.into_inner());
    let _ = p.kill();
    let _ = p.wait();
}

/// What became of a call the child was given.
#[derive(Debug, PartialEq, Eq)]
enum Outcome {
    /// A frame came: the answer, a panic, or a protocol error.
    Frame(u8, Vec<u8>),
    /// The child ended on its own during the call: how (its exit status).
    Crashed(String),
    /// The child was still running at the deadline: the kill ended it.
    TimedOut,
}

/// What the kill at a deadline found.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Kill {
    /// The kill ended the child: it was running.
    Ended,
    /// The child had ended on its own before the kill took: how.
    Late(String),
}

/// What the supervisor asks of its child once a call's deadline has
/// passed, in [`past_deadline`]'s order. [`Watch`] asks the real child;
/// the tests script the answers, and with them the order of events.
trait Overdue {
    /// A frame that came after all; `Disconnected` when the connection has
    /// ended.
    fn frame(&mut self) -> Result<(u8, Vec<u8>), TryRecvError>;
    /// The child's exit status, when it has ended (without waiting).
    fn exited(&mut self) -> Option<String>;
    /// Whether the child is dying of a signal it took (see [`dying`]).
    fn dying(&mut self) -> bool;
    /// Wait for a child that has ended or is ending: its exit status.
    fn ended(&mut self) -> String;
    /// Kill the child and wait for it.
    fn kill(&mut self) -> Kill;
}

/// A call's deadline passed with no frame: classify the call by what
/// became of its child. A frame or the end of the connection that came
/// meanwhile counts as if it had come in time. A child that had ended, or
/// was dying of a signal, ended on its own: a crash, whatever its
/// connection says yet. Only a child still running is killed, and the call
/// is a time-out only when that kill is what ended it.
fn past_deadline(child: &mut impl Overdue) -> Outcome {
    match child.frame() {
        Ok((kind, payload)) => return Outcome::Frame(kind, payload),
        Err(TryRecvError::Disconnected) => return Outcome::Crashed(child.ended()),
        Err(TryRecvError::Empty) => {}
    }
    if let Some(how) = child.exited() {
        return Outcome::Crashed(how);
    }
    if child.dying() {
        // Not killed: its core is the operator's, and it ends on its own.
        return Outcome::Crashed(child.ended());
    }
    match child.kill() {
        Kill::Ended => Outcome::TimedOut,
        Kill::Late(how) => Outcome::Crashed(how),
    }
}

/// The real child at its deadline.
struct Watch<'a> {
    process: &'a Arc<Mutex<Child>>,
    pid: u32,
    frames: &'a Receiver<(u8, Vec<u8>)>,
}

impl Overdue for Watch<'_> {
    fn frame(&mut self) -> Result<(u8, Vec<u8>), TryRecvError> {
        self.frames.try_recv()
    }

    fn exited(&mut self) -> Option<String> {
        let mut p = self.process.lock().unwrap_or_else(|e| e.into_inner());
        p.try_wait().ok().flatten().map(|s| s.to_string())
    }

    fn dying(&mut self) -> bool {
        // The child is not reaped yet (`exited` said so), so its process id
        // is still its own.
        dying(self.pid)
    }

    fn ended(&mut self) -> String {
        ended(self.process)
    }

    fn kill(&mut self) -> Kill {
        let mut p = self.process.lock().unwrap_or_else(|e| e.into_inner());
        let _ = p.kill();
        match p.wait() {
            Ok(status) if !by_the_kill(&status) => Kill::Late(status.to_string()),
            _ => Kill::Ended,
        }
    }
}

/// Whether the supervisor's kill is what ended a child: `SIGKILL` (9 on
/// every Unix). macOS discards a signal to a process that is already
/// ending (its crash reporter may hold it for seconds), so the status there
/// is the crash's own. Linux lets a `SIGKILL` cut a core dump short and
/// reports the kill, hence [`dying`] first. Elsewhere a kill cannot be told
/// from an exit, so it counts as the kill.
#[cfg(unix)]
fn by_the_kill(status: &ExitStatus) -> bool {
    use std::os::unix::process::ExitStatusExt;
    const SIGKILL: i32 = 9;
    status.signal() == Some(SIGKILL)
}

#[cfg(not(unix))]
fn by_the_kill(_status: &ExitStatus) -> bool {
    true
}

/// Whether process `pid` is dying of a signal it took. On Linux a signal
/// that dumps core holds the process, its exit status unset and its
/// descriptors (the connection) open, until the core is written; through a
/// pipe to a crash collector (systemd-coredump, apport) that takes a tenth
/// of a second idle and seconds under load. `/proc/<pid>/status` says
/// `CoreDumping: 1` meanwhile. Elsewhere nothing tells it before the end;
/// the status after the kill does ([`by_the_kill`]).
#[cfg(target_os = "linux")]
fn dying(pid: u32) -> bool {
    std::fs::read_to_string(format!("/proc/{pid}/status")).is_ok_and(|s| core_dumping(&s))
}

#[cfg(not(target_os = "linux"))]
fn dying(_pid: u32) -> bool {
    false
}

/// Whether a `/proc/<pid>/status` text says the process is writing its
/// core.
#[cfg(any(target_os = "linux", test))]
fn core_dumping(status: &str) -> bool {
    status.lines().any(|line| {
        line.strip_prefix("CoreDumping:")
            .is_some_and(|v| v.trim() == "1")
    })
}

/// Wait for the answer to the call just sent, at most `limit`.
fn answer(running: &Running, limit: Option<Duration>) -> Outcome {
    let got = match limit {
        Some(limit) => running.frames.recv_timeout(limit),
        None => running
            .frames
            .recv()
            .map_err(|_| RecvTimeoutError::Disconnected),
    };
    match got {
        Ok((kind, payload)) => Outcome::Frame(kind, payload),
        Err(RecvTimeoutError::Disconnected) => Outcome::Crashed(ended(&running.process)),
        Err(RecvTimeoutError::Timeout) => past_deadline(&mut Watch {
            process: &running.process,
            pid: running.pid,
            frames: &running.frames,
        }),
    }
}

/// Each line a child prints, as an `output` event of its instance.
fn forward(shared: Arc<Shared>, index: usize, stream: impl Read + Send + 'static, name: &str) {
    let name = name.to_string();
    let _ = std::thread::Builder::new()
        .name(format!("{}-{index}-{name}", shared.name))
        .spawn(move || {
            for line in BufReader::new(stream).lines() {
                let Ok(line) = line else { return };
                shared.event(index, "output", None, Some(format!("{name}: {line}")));
            }
        });
}

/// Why a starting child did not connect.
#[derive(Debug, PartialEq, Eq)]
enum Unconnected {
    /// It ended without connecting: its exit status.
    Ended(String),
    /// It is still running and did not connect by the deadline.
    Late,
    /// The listener failed.
    Failed(String),
}

/// Wait for a starting child's connection: `accept` takes it from the
/// listener's queue (`WouldBlock` while there is none), `exited` is the
/// child's exit status once it has ended. The exit is looked at before the
/// queue: a child that connects, says why it cannot start and ends leaves
/// its connection queued, so only one that had ended with nothing queued
/// never connected. (Looking at the queue first lost what such a child said
/// when it ended between the two looks.)
fn accept_child<S>(
    mut accept: impl FnMut() -> std::io::Result<S>,
    mut exited: impl FnMut() -> Option<String>,
    deadline: Instant,
) -> Result<S, Unconnected> {
    loop {
        let ended = exited();
        match accept() {
            Ok(stream) => return Ok(stream),
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if let Some(status) = ended {
                    return Err(Unconnected::Ended(status));
                }
                if Instant::now() >= deadline {
                    return Err(Unconnected::Late);
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(e) => return Err(Unconnected::Failed(e.to_string())),
        }
    }
}

/// The starting child's connection: the first that greets with `token`.
/// Any other (a local process that found the port first, one that sends
/// something else or more than a token) is closed and the wait goes on,
/// to the deadline.
fn accept_greeted(
    listener: &TcpListener,
    token: &str,
    mut exited: impl FnMut() -> Option<String>,
    deadline: Instant,
) -> Result<TcpStream, Unconnected> {
    loop {
        let mut stream = accept_child(
            || listener.accept().map(|(stream, _)| stream),
            &mut exited,
            deadline,
        )?;
        let left = deadline
            .saturating_duration_since(Instant::now())
            .clamp(Duration::from_millis(10), Duration::from_secs(30));
        let setup = (|| -> std::io::Result<()> {
            stream.set_nonblocking(false)?;
            stream.set_nodelay(true)?;
            stream.set_read_timeout(Some(left))
        })();
        if let Err(e) = setup {
            return Err(Unconnected::Failed(e.to_string()));
        }
        if let Ok((frame::HELLO, t)) = read_frame_within(&mut stream, MAX_HELLO) {
            if same_secret(&t, token.as_bytes()) {
                return Ok(stream);
            }
        }
    }
}

/// Start the child of instance `index`, generation `generation`, and wait
/// until it is ready.
fn spawn(
    shared: &Arc<Shared>,
    index: usize,
    generation: u64,
    command: &ChildCommand,
) -> Result<Running, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    let addr = listener.local_addr().map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let token = token();
    let mut child = Command::new(&command.program)
        .args(&command.args)
        .envs(command.env.iter().map(|(k, v)| (k, v)))
        .env(ENV_ADDR, addr.to_string())
        .env(ENV_TOKEN, &token)
        .env(ENV_POOL, &shared.name)
        .env(ENV_INDEX, index.to_string())
        .env(ENV_GENERATION, generation.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("starting {}: {e}", command.program.display()))?;
    let pid = child.id();
    if let Some(out) = child.stdout.take() {
        forward(shared.clone(), index, out, "stdout");
    }
    if let Some(err) = child.stderr.take() {
        forward(shared.clone(), index, err, "stderr");
    }
    let process = Arc::new(Mutex::new(child));
    let fail = |why: String| -> Result<Running, String> {
        kill(&process);
        Err(why)
    };
    let deadline = Instant::now() + shared.start_timeout;
    let greeted = accept_greeted(
        &listener,
        &token,
        || {
            let mut p = process.lock().unwrap_or_else(|e| e.into_inner());
            p.try_wait().ok().flatten().map(|s| s.to_string())
        },
        deadline,
    );
    let stream = match greeted {
        Ok(stream) => stream,
        Err(Unconnected::Ended(status)) => {
            return Err(format!("the child ended before it connected ({status})"))
        }
        Err(Unconnected::Late) => return fail("the child did not connect in time".into()),
        Err(Unconnected::Failed(e)) => return fail(e),
    };
    let _ = stream.set_read_timeout(None);
    let mut reader = match stream.try_clone() {
        Ok(r) => r,
        Err(e) => return fail(e.to_string()),
    };
    let (tx, frames) = channel();
    let _ = std::thread::Builder::new()
        .name(format!("{}-{index}-frames", shared.name))
        .spawn(move || {
            while let Ok(frame) = read_frame(&mut reader) {
                if tx.send(frame).is_err() {
                    return;
                }
            }
        });
    let left = deadline.saturating_duration_since(Instant::now());
    match frames.recv_timeout(left) {
        Ok((frame::READY, warm)) => {
            let warm_ms = std::str::from_utf8(&warm)
                .ok()
                .and_then(|w| w.parse::<f64>().ok());
            if let Some(ms) = warm_ms {
                shared.event(index, "warmed", Some(ms), None);
            }
            Ok(Running {
                process,
                pid,
                stream,
                frames,
            })
        }
        Ok((frame::START_FAILED, why)) => {
            let why = String::from_utf8_lossy(&why).into_owned();
            fail(why)
        }
        Ok((kind, _)) => fail(format!("the child sent frame {kind} before it was ready")),
        Err(RecvTimeoutError::Timeout) => fail("the child did not start in time".into()),
        Err(RecvTimeoutError::Disconnected) => Err(format!(
            "the child ended while starting ({})",
            ended(&process)
        )),
    }
}

/// Start (or start again) instance `index`'s child, trying a few times.
fn start(
    shared: &Arc<Shared>,
    index: usize,
    command: &ChildCommand,
    why: Option<&str>,
    since: Option<Instant>,
) -> Result<Running, String> {
    let mut last = String::new();
    // A first start fails at once (the operator sees it); a restart tries
    // a few times before the instance stops.
    let attempts = if why.is_none() { 1 } else { START_ATTEMPTS };
    for attempt in 0..attempts {
        // A pool that is stopping starts nothing more.
        if shared.lock().stopping {
            return Err("the pool is stopping".into());
        }
        if attempt > 0 {
            std::thread::sleep(Duration::from_millis(100 << attempt));
        }
        let generation = shared.lock().slots[index].status.generation + 1;
        match spawn(shared, index, generation, command) {
            Ok(running) => {
                shared.started(index, Some(running.pid), Some(running.process.clone()));
                let ms = since.map(|t0| t0.elapsed().as_secs_f64() * 1000.0);
                match why {
                    None => shared.event(index, "started", ms, None),
                    Some(why) => shared.event(index, "restarted", ms, Some(why.to_string())),
                }
                return Ok(running);
            }
            Err(e) => {
                shared.event(index, "start-failed", None, Some(e.clone()));
                last = e;
            }
        }
    }
    Err(last)
}

/// An instance's warm spares (engine ADR 1365): each is started on a
/// thread of its own and handed over, ready, through its channel.
struct Spares {
    shared: Arc<Shared>,
    index: usize,
    command: ChildCommand,
    queue: VecDeque<Receiver<Result<Running, String>>>,
}

/// Forget a spare in the instance's book (it was taken, or it went).
fn unlist(shared: &Shared, index: usize, process: &Arc<Mutex<Child>>) {
    shared.lock().slots[index]
        .spares
        .retain(|p| !Arc::ptr_eq(p, process));
}

impl Spares {
    fn new(shared: &Arc<Shared>, index: usize, command: &ChildCommand) -> Spares {
        Spares {
            shared: shared.clone(),
            index,
            command: command.clone(),
            queue: VecDeque::new(),
        }
    }

    /// Start spares until the instance has as many as configured.
    fn fill(&mut self) {
        while self.queue.len() < self.shared.spares {
            let (tx, rx) = sync_channel(1);
            let (shared, index, command) = (self.shared.clone(), self.index, self.command.clone());
            // A spare's generation is the one it would have if it took over
            // next; it tells only the child who it is.
            let generation =
                shared.lock().slots[index].status.generation + 1 + self.queue.len() as u64;
            let started = std::thread::Builder::new()
                .name(format!("{}-{index}-spare", shared.name))
                .spawn(move || {
                    let spawned = spawn(&shared, index, generation, &command);
                    if let Ok(running) = &spawned {
                        let mut book = shared.lock();
                        if book.stopping {
                            drop(book);
                            kill(&running.process);
                            return;
                        }
                        book.slots[index].spares.push(running.process.clone());
                    }
                    // The instance went meanwhile: the spare goes too.
                    if let Err(SendError(Ok(running))) = tx.send(spawned) {
                        unlist(&shared, index, &running.process);
                        kill(&running.process);
                    }
                });
            if started.is_err() {
                return;
            }
            self.queue.push_back(rx);
        }
    }

    /// The oldest spare, once it is ready (it may still be starting); one
    /// that failed to start or has ended since is passed over.
    fn take(&mut self) -> Option<Running> {
        while let Some(rx) = self.queue.pop_front() {
            match rx.recv() {
                Ok(Ok(running)) => {
                    unlist(&self.shared, self.index, &running.process);
                    let ended = running
                        .process
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .try_wait()
                        .ok()
                        .flatten();
                    match ended {
                        None => return Some(running),
                        Some(status) => {
                            self.shared.event(
                                self.index,
                                "spare-ended",
                                None,
                                Some(status.to_string()),
                            );
                            kill(&running.process);
                        }
                    }
                }
                Ok(Err(why)) => self
                    .shared
                    .event(self.index, "spare-failed", None, Some(why)),
                Err(_) => {}
            }
        }
        None
    }
}

/// Start instance `index` again, for `why`: a warm spare takes over when
/// there is one, else a child is started now. The `restarted` event's
/// time is the restart's, from here to a child ready for the next call.
fn restart(
    shared: &Arc<Shared>,
    index: usize,
    command: &ChildCommand,
    why: &str,
    spares: &mut Spares,
) -> Result<Running, String> {
    let t0 = Instant::now();
    let restarted = match spares.take() {
        Some(running) => {
            shared.started(index, Some(running.pid), Some(running.process.clone()));
            shared.event(
                index,
                "restarted",
                Some(t0.elapsed().as_secs_f64() * 1000.0),
                Some(format!("{why} (a warm spare took over)")),
            );
            Ok(running)
        }
        None => start(shared, index, command, Some(why), Some(t0)),
    };
    if restarted.is_ok() {
        spares.fill();
    }
    restarted
}

/// The supervisor of instance `index`: runs on the instance's thread.
pub(crate) fn supervise(
    shared: Arc<Shared>,
    index: usize,
    command: ChildCommand,
    ready: SyncSender<Result<(), String>>,
) {
    let mut running = match start(&shared, index, &command, None, Some(Instant::now())) {
        Ok(r) => r,
        Err(e) => {
            shared.stopped(index);
            let _ = ready.send(Err(format!(
                "{}-{index} could not start its process: {e}",
                shared.name
            )));
            return;
        }
    };
    let _ = ready.send(Ok(()));
    drop(ready);
    let mut spares = Spares::new(&shared, index, &command);
    spares.fill();
    loop {
        let job = match shared.next(index) {
            Next::Stop => {
                kill(&running.process);
                return;
            }
            Next::Restart => {
                kill(&running.process);
                match restart(
                    &shared,
                    index,
                    &command,
                    "restarted by the administrator",
                    &mut spares,
                ) {
                    Ok(r) => running = r,
                    Err(e) => {
                        shared.event(index, "stopped", None, Some(e));
                        shared.stopped(index);
                        return;
                    }
                }
                continue;
            }
            Next::Run(job) => job,
        };
        let t0 = Instant::now();
        let sent = write_frame(&mut running.stream, frame::CALL, &job.request);
        let answer = match sent {
            // The child went before it read the call.
            Err(_) => Outcome::Crashed(ended(&running.process)),
            Ok(()) => answer(&running, shared.call_timeout),
        };
        let ms = t0.elapsed().as_secs_f64() * 1000.0;
        let (outcome, restart_for): (Result<Vec<u8>, CallError>, Option<String>) = match answer {
            Outcome::Frame(frame::ANSWER, bytes) => (Ok(bytes), None),
            Outcome::Frame(frame::PANICKED, why) => {
                let why = String::from_utf8_lossy(&why).into_owned();
                kill(&running.process);
                shared.event(index, "panicked", Some(ms), Some(why.clone()));
                (
                    Err(CallError::Panicked(why)),
                    Some("a call panicked".into()),
                )
            }
            Outcome::Frame(kind, _) => {
                kill(&running.process);
                let why = format!("the child sent frame {kind} for an answer");
                shared.event(index, "crashed", Some(ms), Some(why.clone()));
                (
                    Err(CallError::Crashed(why)),
                    Some("a protocol error".into()),
                )
            }
            // `past_deadline` killed it.
            Outcome::TimedOut => {
                shared.event(
                    index,
                    "timed-out",
                    Some(ms),
                    Some(format!(
                        "no answer within {} ms; the child was killed",
                        shared.call_timeout.unwrap_or_default().as_millis()
                    )),
                );
                (Err(CallError::TimedOut), Some("a call timed out".into()))
            }
            Outcome::Crashed(how) => {
                shared.event(index, "crashed", Some(ms), Some(how.clone()));
                (
                    Err(CallError::Crashed(how)),
                    Some("the child crashed".into()),
                )
            }
        };
        shared.finished(index, &outcome);
        if outcome.is_ok() {
            shared.event(index, "call", Some(ms), None);
        }
        let _ = job.reply.send(outcome);
        if shared.lock().stopping {
            return;
        }
        if let Some(why) = restart_for {
            // A restart the administrator asked for killed the child: this
            // start is that restart.
            let asked = std::mem::take(&mut shared.lock().slots[index].restart);
            let why = if asked {
                "restarted by the administrator".to_string()
            } else {
                why
            };
            match restart(&shared, index, &command, &why, &mut spares) {
                Ok(r) => running = r,
                Err(e) => {
                    shared.event(index, "stopped", None, Some(e));
                    shared.stopped(index);
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DUMPED: &str = "signal: 6 (SIGABRT) (core dumped)";

    /// A child at its deadline as a test scripts it: the order of events is
    /// the script's, not the clock's. `asked` records the questions in the
    /// order they came.
    struct Scripted {
        frame: Result<(u8, Vec<u8>), TryRecvError>,
        exited: Option<&'static str>,
        dying: bool,
        kill: Kill,
        asked: Vec<&'static str>,
    }

    impl Scripted {
        /// Still running and silent at the deadline: a hang.
        fn running() -> Scripted {
            Scripted {
                frame: Err(TryRecvError::Empty),
                exited: None,
                dying: false,
                kill: Kill::Ended,
                asked: Vec::new(),
            }
        }
    }

    impl Overdue for Scripted {
        fn frame(&mut self) -> Result<(u8, Vec<u8>), TryRecvError> {
            self.asked.push("frame");
            self.frame.clone()
        }

        fn exited(&mut self) -> Option<String> {
            self.asked.push("exited");
            self.exited.map(str::to_string)
        }

        fn dying(&mut self) -> bool {
            self.asked.push("dying");
            self.dying
        }

        fn ended(&mut self) -> String {
            self.asked.push("ended");
            DUMPED.into()
        }

        fn kill(&mut self) -> Kill {
            self.asked.push("kill");
            self.kill.clone()
        }
    }

    #[test]
    fn only_a_child_still_running_at_the_deadline_is_a_time_out() {
        let mut child = Scripted::running();
        assert_eq!(past_deadline(&mut child), Outcome::TimedOut);
        assert_eq!(child.asked, ["frame", "exited", "dying", "kill"]);
    }

    /// The child died just before the deadline, and the end of its
    /// connection has not been read yet.
    #[test]
    fn a_child_that_ended_before_the_deadline_is_a_crash_though_its_connection_is_open() {
        let mut child = Scripted {
            exited: Some("signal: 6 (SIGABRT)"),
            ..Scripted::running()
        };
        assert_eq!(
            past_deadline(&mut child),
            Outcome::Crashed("signal: 6 (SIGABRT)".into())
        );
        assert_eq!(child.asked, ["frame", "exited"], "not killed");
    }

    /// The child took its signal before the deadline, and the kernel still
    /// holds it while its core is written (the CI runners' systemd-coredump).
    #[test]
    fn a_child_writing_its_core_at_the_deadline_is_a_crash_left_to_end() {
        let mut child = Scripted {
            dying: true,
            ..Scripted::running()
        };
        assert_eq!(past_deadline(&mut child), Outcome::Crashed(DUMPED.into()));
        assert_eq!(
            child.asked,
            ["frame", "exited", "dying", "ended"],
            "waited for, not killed"
        );
    }

    /// The child died just after the deadline was looked at, before the
    /// kill took: what ended it was its own.
    #[test]
    fn a_child_that_ended_on_its_own_before_the_kill_took_is_a_crash() {
        let mut child = Scripted {
            kill: Kill::Late("signal: 11 (SIGSEGV)".into()),
            ..Scripted::running()
        };
        assert_eq!(
            past_deadline(&mut child),
            Outcome::Crashed("signal: 11 (SIGSEGV)".into())
        );
    }

    #[test]
    fn what_came_as_the_deadline_passed_counts_as_come_in_time() {
        let mut answered = Scripted {
            frame: Ok((frame::ANSWER, b"done".to_vec())),
            ..Scripted::running()
        };
        assert_eq!(
            past_deadline(&mut answered),
            Outcome::Frame(frame::ANSWER, b"done".to_vec())
        );
        assert_eq!(answered.asked, ["frame"]);
        let mut closed = Scripted {
            frame: Err(TryRecvError::Disconnected),
            ..Scripted::running()
        };
        assert_eq!(past_deadline(&mut closed), Outcome::Crashed(DUMPED.into()));
        assert_eq!(closed.asked, ["frame", "ended"]);
    }

    /// A starting child as a test scripts it: the listener's queue, which a
    /// look at the child's exit may fill (it connected and ended meanwhile).
    #[test]
    fn a_child_that_connects_and_ends_while_the_supervisor_looks_is_heard() {
        let queue = std::cell::RefCell::new(Vec::<&str>::new());
        let accept = || {
            queue
                .borrow_mut()
                .pop()
                .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::WouldBlock))
        };
        let far = Instant::now() + Duration::from_secs(60);
        let connects_and_ends = || {
            queue.borrow_mut().push("what the child said");
            Some("exit status: 1".to_string())
        };
        assert_eq!(
            accept_child(accept, connects_and_ends, far).ok(),
            Some("what the child said")
        );
        assert_eq!(
            accept_child(accept, || Some("exit status: 1".into()), far).err(),
            Some(Unconnected::Ended("exit status: 1".into())),
            "ended with nothing queued: it never connected"
        );
        assert_eq!(
            accept_child(accept, || None, Instant::now()).err(),
            Some(Unconnected::Late)
        );
    }

    /// Connections that do not greet with the child's token are closed,
    /// whatever they send, and the child's is still taken.
    #[test]
    fn only_the_connection_with_the_token_is_the_childs() {
        use std::io::Write;
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let addr = listener.local_addr().unwrap();
        let token = token();
        let send = |frame_kind: u8, payload: &[u8]| {
            let mut s = TcpStream::connect(addr).unwrap();
            let mut buf = Vec::new();
            crate::frame::write_frame(&mut buf, frame_kind, payload).unwrap();
            s.write_all(&buf).unwrap();
            s
        };
        let wrong = send(frame::HELLO, b"not the token");
        let huge = {
            let mut s = TcpStream::connect(addr).unwrap();
            s.write_all(&(1u32 << 29).to_be_bytes()).unwrap();
            s
        };
        let other = send(frame::READY, b"");
        let mine = send(frame::HELLO, token.as_bytes());
        let far = Instant::now() + Duration::from_secs(60);
        let got = accept_greeted(&listener, &token, || None, far).expect("the child's");
        assert_eq!(got.peer_addr().unwrap(), mine.local_addr().unwrap());
        drop((wrong, huge, other));
        // Nobody with the token: late at the deadline.
        let _stranger = send(frame::HELLO, b"x");
        let soon = Instant::now() + Duration::from_millis(200);
        assert_eq!(
            accept_greeted(&listener, &token, || None, soon).err(),
            Some(Unconnected::Late)
        );
    }

    #[test]
    fn the_kernel_says_when_a_process_is_writing_its_core() {
        let status = |dumping: u8| {
            format!("Name:\tpaged\nState:\tS (sleeping)\nCoreDumping:\t{dumping}\nThreads:\t1\n")
        };
        assert!(core_dumping(&status(1)));
        assert!(!core_dumping(&status(0)));
        assert!(
            !core_dumping("Name:\tpaged\nState:\tR (running)\n"),
            "a kernel before 4.15 has no such line"
        );
    }

    /// Real children, their connection still open (its sender alive), the
    /// order fixed by waiting rather than by the clock: one that ended
    /// before the deadline is a crash with its own status, one still running
    /// is killed and a time-out.
    #[cfg(unix)]
    #[test]
    fn a_real_child_is_a_crash_or_a_time_out_by_what_became_of_it() {
        let (_open, frames) = channel::<(u8, Vec<u8>)>();
        let at_deadline = |child: Child| {
            let pid = child.id();
            let process = Arc::new(Mutex::new(child));
            let outcome = past_deadline(&mut Watch {
                process: &process,
                pid,
                frames: &frames,
            });
            let status = process.lock().unwrap().try_wait().unwrap();
            (outcome, status)
        };
        for (script, how) in [
            ("exit 3", "exit status: 3"),
            ("kill -TERM $$", "signal: 15"),
        ] {
            let mut child = Command::new("sh").args(["-c", script]).spawn().unwrap();
            child.wait().unwrap();
            match at_deadline(child) {
                (Outcome::Crashed(status), _) => assert!(status.starts_with(how), "{status}"),
                other => panic!("{script}: {other:?}"),
            }
        }
        let running = Command::new("sleep").arg("60").spawn().unwrap();
        let (outcome, status) = at_deadline(running);
        assert_eq!(outcome, Outcome::TimedOut);
        assert!(status.is_some_and(|s| by_the_kill(&s)), "{status:?}");
    }

    /// On Linux a process that dumps core through a pipe stays, its status
    /// unset, while the collector reads the core, and the probe the
    /// deadline reads says so meanwhile. Where cores go to a file or
    /// nowhere the window may be too short to see; only the status is held.
    #[cfg(target_os = "linux")]
    #[test]
    fn linux_tells_a_process_writing_its_core() {
        use std::os::unix::process::ExitStatusExt;
        let pattern = std::fs::read_to_string("/proc/sys/kernel/core_pattern").unwrap_or_default();
        let mut child = Command::new("sh")
            .args(["-c", "kill -ABRT $$"])
            .spawn()
            .unwrap();
        let pid = child.id();
        let mut seen = false;
        let status = loop {
            seen |= dying(pid);
            if let Some(status) = child.try_wait().unwrap() {
                break status;
            }
            std::thread::sleep(Duration::from_millis(1));
        };
        assert_eq!(status.signal(), Some(6), "{status}");
        if pattern.starts_with('|') {
            assert!(seen, "a core piped to {} is told", pattern.trim());
        }
    }
}
