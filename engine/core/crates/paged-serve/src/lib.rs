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

//! # paged-serve — the one HTTP server and runtime (engine ADR 1324)
//!
//! Every protocol paged speaks over HTTP is a [`Service`] of this crate:
//! paged's own HTTP API (`paged serve`), InDesign Server's SOAP
//! (`paged-compat-ids-soap`), and the job and cloud routes of later phases
//! (PM-0022 §4). A service receives a plain [`Request`] (method, path,
//! query, headers, the whole body) with the [`ConnectionCtx`] of the
//! connection it arrived on, and answers a [`Response`]. It never sees the
//! HTTP stack, a socket or the runtime; this is the only crate with HTTP
//! code.
//!
//! - **The server** ([`Server`]) binds one or more listeners, each with its
//!   [`Routes`]: services mounted by path prefix, and a fallback. It speaks
//!   HTTP/1.1 and HTTP/1.0: keep-alive, chunked request bodies,
//!   `Expect: 100-continue`, a header and a body timeout, a body size limit
//!   per service, graceful shutdown, and one structured log line per
//!   request ([`RequestLog`]).
//! - **Connections** have an identity ([`ConnId`]) that is stable for as
//!   long as the client keeps the connection open, and typed state slots a
//!   service keeps there (a protocol's session bound to its connection).
//!   The slots are dropped when the connection closes.
//! - **Instances** ([`Pool`], engine ADR 1328) each own a [`Worker`] that
//!   answers a call's request with bytes, so a call can cross into a child
//!   process: an instance is a thread ([`Isolation::Thread`], development
//!   and tests) or a supervised child process ([`Isolation::Process`], the
//!   production default: the running binary started again with a hidden
//!   subcommand that calls [`serve_child`]). One dispatcher with a bounded
//!   queue feeds them: a call goes to any free instance, to one instance
//!   (a port of its own), or to the instance a session is bound to
//!   ([`Sticky`]). A full queue answers [`CallError::Busy`] at once; a
//!   panic, a crash (an abort, a stack overflow, an out-of-memory abort)
//!   and a call past the deadline end the instance, which starts again,
//!   and the call answers why.
//! - **The admin endpoint** ([`Admin`]): status, instances, restart and
//!   shutdown over HTTP on a port of its own, and the line commands `ping`,
//!   `status` and `kill` ([`Commands`]).
//! - **Logs**: one JSON line per request ([`RequestLog`]) and per instance
//!   event ([`EventLog`]: started, call, panicked, crashed, timed out,
//!   restarted, and what a child printed), on standard error or in files.
//! - **A configuration home** ([`Home`]): `startup/`, `fonts/`,
//!   `profiles/`, `logs/`.
//!
//! The server runs on one thread of its own (a current-thread runtime);
//! service calls run on blocking threads beside it, so a service may wait
//! on an instance.

mod admin;
mod auth;
mod child;
mod events;
pub mod faults;
mod frame;
mod home;
mod log;
mod pool;
mod process;
mod server;
mod types;

pub use admin::{timestamp, Admin, AdminAccess, ADMIN_KEY_ENV};
pub use auth::{is_loopback, random_hex, same_secret, AuthError, Keys};
pub use child::{child_info, serve_child, EXIT_PANICKED};
pub use events::{line_file, now_ms, Event, EventLog, LineSink};
pub use home::Home;
pub use log::{Log, RequestLog};
pub use pool::{
    kill_after, Affinity, BuildWorker, CallError, ChildCommand, InstanceInfo, InstanceState,
    InstanceStatus, Isolation, Pool, PoolConfig, Sticky, Worker, WorkerFactory,
    DEFAULT_QUEUE_BYTES, WARM_ENV,
};
pub use server::{
    Commands, Config, Routes, Server, ServerHandle, Stopper, CALL_THREAD_KEEP_ALIVE,
    DEFAULT_MAX_BODY_BYTES, DEFAULT_MAX_CONNECTIONS, DEFAULT_MAX_HEAD,
};
pub use types::{ConnId, ConnectionCtx, HttpVersion, Rejection, Request, Response};

/// A protocol on the server: what answers the requests routed to it.
///
/// `call` runs on a blocking thread, one call per connection at a time (a
/// connection's requests are answered in order); calls of different
/// connections run in parallel.
pub trait Service: Send + Sync + 'static {
    /// The service's name in the request log.
    fn name(&self) -> &str;

    /// Answer one request.
    fn call(&self, request: Request, conn: &mut ConnectionCtx) -> Response;

    /// Answer a request from its head alone (`head`'s body is empty), before
    /// its body is read: a service that asks for a key refuses the request
    /// here, so a caller without one cannot make the server hold a body.
    /// `None` reads the body and goes on to [`Service::call`]. It runs on the
    /// server's own thread: it must not block.
    fn authorize(&self, _head: &Request) -> Option<Response> {
        None
    }

    /// The largest request body this service reads. A larger one is refused
    /// with [`Service::reject`] before it is read.
    fn max_body(&self) -> usize {
        DEFAULT_MAX_BODY
    }

    /// The answer to a request the server refused before the service saw it,
    /// in the protocol's own shape. The connection closes after it.
    fn reject(&self, why: &Rejection) -> Response {
        Response::text(why.status(), why.to_string())
    }

    /// The answer when the bodies the server holds leave no room for this
    /// request's ([`Config::max_body_bytes`]), in the protocol's own shape.
    /// The connection closes after it.
    fn overloaded(&self) -> Response {
        Response::text(503, OVERLOADED)
    }
}

/// What a caller is told when the server holds too many bodies already.
pub const OVERLOADED: &str = "the server holds as many request bodies as it may; retry later";

/// The body limit of a service that names none.
pub const DEFAULT_MAX_BODY: usize = 64 * 1024 * 1024;
