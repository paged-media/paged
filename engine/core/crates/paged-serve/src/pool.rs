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

//! Instances: threads that each own what a factory builds on them, fed by
//! one bounded queue.

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};

/// A call an instance runs: the state, and whether the call panicked (the
/// state is then rebuilt).
type Job<H> = Box<dyn FnOnce(&mut H) -> bool + Send>;

/// The builder of an instance's state, called on the instance's thread.
type Factory<H> = dyn Fn() -> Result<H, String> + Send + Sync;

/// How many instances, and how many calls may wait for one.
#[derive(Debug, Clone)]
pub struct PoolConfig {
    /// The instances' name, in thread names and logs.
    pub name: String,
    /// At least one.
    pub instances: usize,
    /// Calls that wait for a free instance; one more is answered
    /// [`CallError::Busy`].
    pub queue: usize,
}

impl Default for PoolConfig {
    /// One instance, as InDesign Server runs one: calls are answered in
    /// order and the state persists between them.
    fn default() -> Self {
        PoolConfig {
            name: "instance".into(),
            instances: 1,
            queue: 64,
        }
    }
}

/// Why a call gave no result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CallError {
    /// Every instance is busy and the queue is full.
    Busy,
    /// The call panicked. The message is for the server's log; the instance's
    /// state was rebuilt.
    Panicked(String),
    /// No instance is running (their state could not be rebuilt).
    Stopped,
}

impl std::fmt::Display for CallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CallError::Busy => f.write_str("every instance is busy and the queue is full"),
            CallError::Panicked(_) => f.write_str("the instance failed on this call"),
            CallError::Stopped => f.write_str("no instance is running"),
        }
    }
}

impl std::error::Error for CallError {}

/// Instances that own an `H` each (see the crate documentation). Cloning
/// shares the instances.
pub struct Pool<H: 'static> {
    tx: SyncSender<Job<H>>,
    instances: usize,
}

impl<H: 'static> Clone for Pool<H> {
    fn clone(&self) -> Self {
        Pool {
            tx: self.tx.clone(),
            instances: self.instances,
        }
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

/// `factory()`, with a panic in it as an error.
fn build<H>(factory: &Factory<H>) -> Result<H, String> {
    catch_unwind(AssertUnwindSafe(factory))
        .unwrap_or_else(|p| Err(format!("panicked: {}", panic_text(p.as_ref()))))
}

impl<H: 'static> Pool<H> {
    /// Start `config.instances` threads, each building its state with
    /// `factory`. Answers once every instance has built its first state, or
    /// the first factory error.
    pub fn start<F>(config: PoolConfig, factory: F) -> Result<Pool<H>, String>
    where
        F: Fn() -> Result<H, String> + Send + Sync + 'static,
    {
        let instances = config.instances.max(1);
        let (tx, rx) = sync_channel::<Job<H>>(config.queue);
        let rx = Arc::new(Mutex::new(rx));
        let factory: Arc<Factory<H>> = Arc::new(factory);
        let (ready_tx, ready_rx) = sync_channel::<Result<(), String>>(instances);
        for n in 0..instances {
            let (rx, factory, ready) = (rx.clone(), factory.clone(), ready_tx.clone());
            let name = format!("{}-{n}", config.name);
            std::thread::Builder::new()
                .name(name.clone())
                .spawn(move || instance(name, rx, factory, ready))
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
        Ok(Pool { tx, instances })
    }

    /// How many instances the pool runs.
    pub fn instances(&self) -> usize {
        self.instances
    }

    /// Run `call` on the next free instance and wait for its answer. Answers
    /// [`CallError::Busy`] at once when the queue is full.
    pub fn call<R, F>(&self, call: F) -> Result<R, CallError>
    where
        R: Send + 'static,
        F: FnOnce(&mut H) -> R + Send + 'static,
    {
        let (reply, answer) = sync_channel::<Result<R, String>>(1);
        let job: Job<H> = Box::new(move |state: &mut H| {
            let outcome =
                catch_unwind(AssertUnwindSafe(|| call(state))).map_err(|p| panic_text(p.as_ref()));
            let panicked = outcome.is_err();
            let _ = reply.send(outcome);
            panicked
        });
        match self.tx.try_send(job) {
            Ok(()) => {}
            Err(TrySendError::Full(_)) => return Err(CallError::Busy),
            Err(TrySendError::Disconnected(_)) => return Err(CallError::Stopped),
        }
        match answer.recv() {
            Ok(Ok(r)) => Ok(r),
            Ok(Err(message)) => Err(CallError::Panicked(message)),
            Err(_) => Err(CallError::Stopped),
        }
    }
}

fn instance<H>(
    name: String,
    rx: Arc<Mutex<Receiver<Job<H>>>>,
    factory: Arc<Factory<H>>,
    ready: SyncSender<Result<(), String>>,
) {
    let mut state = match build(&*factory) {
        Ok(state) => {
            let _ = ready.send(Ok(()));
            state
        }
        Err(e) => {
            let _ = ready.send(Err(format!("{name} could not build its state: {e}")));
            return;
        }
    };
    drop(ready);
    loop {
        // The lock is held only to take the next call, not while running it,
        // so the instances run in parallel.
        let job = match rx.lock().map(|r| r.recv()) {
            Ok(Ok(job)) => job,
            _ => return,
        };
        if job(&mut state) {
            eprintln!("{name}: a call panicked; rebuilding the instance's state");
            // The old state may be half-changed by the panic; dropping it may
            // panic too.
            let old = std::mem::replace(
                &mut state,
                match build(&*factory) {
                    Ok(fresh) => fresh,
                    Err(e) => {
                        eprintln!(
                            "{name}: the state could not be rebuilt ({e}); the instance stops"
                        );
                        return;
                    }
                },
            );
            let _ = catch_unwind(AssertUnwindSafe(move || drop(old)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn calls_share_the_instances_state() {
        let pool = Pool::start(PoolConfig::default(), || Ok(Vec::<u32>::new())).unwrap();
        for n in 0..3 {
            pool.call(move |v: &mut Vec<u32>| v.push(n)).unwrap();
        }
        assert_eq!(pool.call(|v| v.clone()).unwrap(), vec![0, 1, 2]);
    }

    #[test]
    fn a_panic_rebuilds_the_state_and_the_next_call_runs() {
        let built = Arc::new(AtomicUsize::new(0));
        let b = built.clone();
        let pool = Pool::start(PoolConfig::default(), move || {
            b.fetch_add(1, Ordering::SeqCst);
            Ok(vec![1u32])
        })
        .unwrap();
        pool.call(|v: &mut Vec<u32>| v.push(2)).unwrap();
        let failed = pool.call(|_: &mut Vec<u32>| -> u32 { panic!("a bug") });
        assert_eq!(failed, Err(CallError::Panicked("a bug".into())));
        assert_eq!(pool.call(|v| v.clone()).unwrap(), vec![1], "a fresh state");
        assert_eq!(built.load(Ordering::SeqCst), 2);
    }

    /// With no queue, a call while the one instance works is busy at once,
    /// and the instance answers the next call when it is free again.
    #[test]
    fn a_full_queue_is_busy_at_once() {
        let pool = Pool::start(
            PoolConfig {
                name: "t".into(),
                instances: 1,
                queue: 0,
            },
            || Ok(()),
        )
        .unwrap();
        let (hold_tx, hold_rx) = sync_channel::<()>(0);
        let (started_tx, started_rx) = sync_channel::<()>(0);
        let hold_rx = Arc::new(Mutex::new(hold_rx));
        let p = pool.clone();
        let working = std::thread::spawn(move || loop {
            // The instance may not wait for work yet right after the start.
            let (started, hold) = (started_tx.clone(), hold_rx.clone());
            match p.call(move |_| {
                started.send(()).unwrap();
                hold.lock().unwrap().recv().unwrap();
            }) {
                Err(CallError::Busy) => std::thread::sleep(std::time::Duration::from_millis(2)),
                other => return other,
            }
        });
        started_rx.recv().unwrap();
        assert_eq!(pool.call(|_| 8), Err(CallError::Busy));
        hold_tx.send(()).unwrap();
        working.join().unwrap().unwrap();
        let mut answer = Err(CallError::Busy);
        for _ in 0..500 {
            answer = pool.call(|_| 7);
            if answer != Err(CallError::Busy) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        assert_eq!(answer, Ok(7));
    }

    #[test]
    fn a_factory_that_fails_stops_the_start() {
        let err = Pool::<()>::start(PoolConfig::default(), || Err("no fonts".into()))
            .err()
            .unwrap();
        assert!(err.contains("no fonts"), "{err}");
    }
}
