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
//! - **Instances** ([`Pool`]) are threads that each own the state a factory
//!   builds on that thread (a document host: `CanvasModel` is not `Send`),
//!   fed by one bounded queue. A full queue answers [`CallError::Busy`] at
//!   once; a panic inside a call is caught, the instance's state is rebuilt,
//!   and the call answers [`CallError::Panicked`]. Child-process isolation
//!   (PM-0022 Phase 2A) takes the place of the thread behind the same
//!   [`Pool::call`].
//!
//! The server runs on one thread of its own (a current-thread runtime);
//! service calls run on blocking threads beside it, so a service may wait
//! on an instance.

mod log;
mod pool;
mod server;
mod types;

pub use log::{Log, RequestLog};
pub use pool::{CallError, Pool, PoolConfig};
pub use server::{Config, Routes, Server, ServerHandle};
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
}

/// The body limit of a service that names none.
pub const DEFAULT_MAX_BODY: usize = 64 * 1024 * 1024;
