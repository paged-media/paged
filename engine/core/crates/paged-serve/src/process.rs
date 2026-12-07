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
//! is not the channel, so nothing the child prints can corrupt a call.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, SyncSender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::child::{ENV_ADDR, ENV_GENERATION, ENV_INDEX, ENV_POOL, ENV_TOKEN};
use crate::frame::{self, read_frame, write_frame};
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

fn token() -> String {
    let mut out = String::new();
    for salt in 0..2u64 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(salt);
        h.write_u32(std::process::id());
        h.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos()),
        );
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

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
    let mut stream = loop {
        match listener.accept() {
            Ok((stream, _)) => break stream,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                let exited = process
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .try_wait()
                    .ok()
                    .flatten();
                if let Some(status) = exited {
                    return Err(format!("the child ended before it connected ({status})"));
                }
                if Instant::now() >= deadline {
                    return fail("the child did not connect in time".into());
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(e) => return fail(e.to_string()),
        }
    };
    let setup = (|| -> std::io::Result<()> {
        stream.set_nonblocking(false)?;
        stream.set_nodelay(true)?;
        stream.set_read_timeout(Some(Duration::from_secs(30)))
    })();
    if let Err(e) = setup {
        return fail(e.to_string());
    }
    match read_frame(&mut stream) {
        Ok((frame::HELLO, t)) if t == token.as_bytes() => {}
        Ok(_) => return fail("a process that connected did not give the child's token".into()),
        Err(e) => return fail(format!("the child's greeting: {e}")),
    }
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
        Ok((frame::READY, _)) => Ok(Running {
            process,
            pid,
            stream,
            frames,
        }),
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
                match why {
                    None => shared.event(index, "started", None, None),
                    Some(why) => shared.event(index, "restarted", None, Some(why.to_string())),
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

/// The supervisor of instance `index`: runs on the instance's thread.
pub(crate) fn supervise(
    shared: Arc<Shared>,
    index: usize,
    command: ChildCommand,
    ready: SyncSender<Result<(), String>>,
) {
    let mut running = match start(&shared, index, &command, None) {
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
    loop {
        let job = match shared.next(index) {
            Next::Stop => {
                kill(&running.process);
                return;
            }
            Next::Restart => {
                kill(&running.process);
                match start(
                    &shared,
                    index,
                    &command,
                    Some("restarted by the administrator"),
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
            Err(_) => Err(RecvTimeoutError::Disconnected),
            Ok(()) => match shared.call_timeout {
                Some(limit) => running.frames.recv_timeout(limit),
                None => running
                    .frames
                    .recv()
                    .map_err(|_| RecvTimeoutError::Disconnected),
            },
        };
        let ms = t0.elapsed().as_secs_f64() * 1000.0;
        let (outcome, restart): (Result<Vec<u8>, CallError>, Option<String>) = match answer {
            Ok((frame::ANSWER, bytes)) => (Ok(bytes), None),
            Ok((frame::PANICKED, why)) => {
                let why = String::from_utf8_lossy(&why).into_owned();
                kill(&running.process);
                shared.event(index, "panicked", Some(ms), Some(why.clone()));
                (
                    Err(CallError::Panicked(why)),
                    Some("a call panicked".into()),
                )
            }
            Ok((kind, _)) => {
                kill(&running.process);
                let why = format!("the child sent frame {kind} for an answer");
                shared.event(index, "crashed", Some(ms), Some(why.clone()));
                (
                    Err(CallError::Crashed(why)),
                    Some("a protocol error".into()),
                )
            }
            Err(RecvTimeoutError::Timeout) => {
                kill(&running.process);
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
            Err(RecvTimeoutError::Disconnected) => {
                let how = ended(&running.process);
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
        if let Some(why) = restart {
            // A restart the administrator asked for killed the child: this
            // start is that restart.
            let asked = std::mem::take(&mut shared.lock().slots[index].restart);
            let why = if asked {
                "restarted by the administrator".to_string()
            } else {
                why
            };
            match start(&shared, index, &command, Some(&why)) {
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
