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

//! The listeners, the routes and the HTTP/1 connections: the one place
//! that speaks HTTP.

use std::convert::Infallible;
use std::future::Future;
use std::net::{SocketAddr, TcpListener as StdListener, ToSocketAddrs};
use std::pin::pin;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::task::Poll;
use std::time::{Duration, Instant, SystemTime};

use bytes::Bytes;
use http_body_util::{BodyExt, Full, LengthLimitError, Limited};
use hyper::body::{Body as _, Incoming};
use hyper::header::{CONNECTION, CONTENT_LENGTH, EXPECT};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper_util::rt::{TokioIo, TokioTimer};
use tokio::sync::{watch, Notify};

use crate::pool::panic_text;
use crate::{
    ConnId, ConnectionCtx, HttpVersion, Log, Rejection, Request, RequestLog, Response, Service,
};

/// How long a call thread, the one a service call runs on, outlives its
/// last call. Calls come and go with the clients, so the threads do too:
/// a server at rest holds only its fixed threads once this has passed
/// since its last call (the soak counts them then, engine ADR 1365).
pub const CALL_THREAD_KEEP_ALIVE: Duration = Duration::from_secs(2);

/// The server's timeouts, its limits and its log (engine ADR 1366: every
/// listener is bounded in the connections it holds, the size of a request's
/// head, the time a client may take; a service bounds its bodies).
#[derive(Debug, Clone)]
pub struct Config {
    /// How long a client may take to send a request's head, counted from
    /// when the server starts waiting for it. A keep-alive connection that
    /// sends nothing for this long is closed.
    pub header_timeout: Duration,
    /// How long a client may take to send a request's body.
    pub body_timeout: Duration,
    /// How long a shutdown waits for the requests in flight.
    pub shutdown_grace: Duration,
    /// The connections one listener holds open at once. One more is
    /// answered `503` and closed at once, so a client that holds
    /// connections without sending cannot make the next caller wait.
    pub max_connections: usize,
    /// The largest request head (request line and headers) read, in bytes;
    /// a larger one is answered `431`.
    pub max_head: usize,
    /// The most header fields a request may carry.
    pub max_headers: usize,
    /// The bytes of request bodies the server holds at once, on all its
    /// listeners: what has arrived of the ones being read, and the ones whose
    /// requests are being answered. A request past them is answered `503`
    /// ([`Service::overloaded`]). Never less than one body of the service
    /// asked ([`Service::max_body`]).
    pub max_body_bytes: usize,
    pub log: Log,
}

/// [`Config::max_connections`]' default.
pub const DEFAULT_MAX_CONNECTIONS: usize = 512;
/// [`Config::max_head`]'s default.
pub const DEFAULT_MAX_HEAD: usize = 64 * 1024;

/// [`Config::max_body_bytes`]' default: 1 GiB.
pub const DEFAULT_MAX_BODY_BYTES: usize = 1 << 30;

/// How much of a refused request's body is read and dropped, so that its
/// client reads the answer and may use the connection again; past it the
/// connection closes.
const REFUSED_BODY: usize = 1024 * 1024;
/// How long that may take.
const REFUSED_BODY_TIMEOUT: Duration = Duration::from_secs(2);

impl Default for Config {
    fn default() -> Self {
        Config {
            header_timeout: Duration::from_secs(300),
            body_timeout: Duration::from_secs(60),
            shutdown_grace: Duration::from_secs(10),
            max_connections: DEFAULT_MAX_CONNECTIONS,
            max_head: DEFAULT_MAX_HEAD,
            max_headers: 100,
            max_body_bytes: DEFAULT_MAX_BODY_BYTES,
            log: Log::Stderr,
        }
    }
}

/// The services of one listener: mounted by path prefix, the longest
/// matching prefix wins; the fallback answers every other path.
#[derive(Clone, Default)]
pub struct Routes {
    mounts: Vec<(String, Arc<dyn Service>)>,
    fallback: Option<Arc<dyn Service>>,
    commands: Option<Arc<dyn Commands>>,
}

/// Line commands on a listener, beside its HTTP routes: a connection whose
/// first byte is a lower-case letter (no HTTP method starts with one) sends
/// a word, such as `ping`, and is answered with a line of text (no line
/// end); the connection closes after it. The admin endpoint answers
/// InDesign Server's `ping` and `kill` this way (engine ADR 1328).
pub trait Commands: Send + Sync + 'static {
    /// The words answered; none is a prefix of another.
    fn words(&self) -> &[&'static str];
    /// Answer `word`; `None` closes without an answer.
    fn command(&self, word: &str) -> Option<String>;
}

/// Stops a running server, as [`ServerHandle::shutdown`] does, from
/// anywhere (a service's `kill`).
#[derive(Clone)]
pub struct Stopper(Arc<watch::Sender<bool>>);

impl Stopper {
    pub fn stop(&self) {
        let _ = self.0.send(true);
    }
}

impl Routes {
    pub fn new() -> Routes {
        Routes::default()
    }

    /// `service` answers `prefix` and every path below it (`/run` answers
    /// `/run` and `/run/x`, not `/runner`).
    pub fn mount(mut self, prefix: &str, service: Arc<dyn Service>) -> Routes {
        let trimmed = prefix.trim_end_matches('/');
        let prefix = if trimmed.starts_with('/') {
            trimmed.to_string()
        } else {
            format!("/{trimmed}")
        };
        self.mounts.retain(|(p, _)| *p != prefix);
        self.mounts.push((prefix, service));
        self
    }

    /// `service` answers every path no mount does.
    pub fn fallback(mut self, service: Arc<dyn Service>) -> Routes {
        self.fallback = Some(service);
        self
    }

    /// `commands` answers the line commands sent to this listener.
    pub fn commands(mut self, commands: Arc<dyn Commands>) -> Routes {
        self.commands = Some(commands);
        self
    }

    /// The service for `path` and the prefix it was mounted at (empty for
    /// the fallback).
    pub fn route(&self, path: &str) -> Option<(&str, &Arc<dyn Service>)> {
        self.mounts
            .iter()
            .filter(|(p, _)| {
                p.is_empty()
                    || path
                        .strip_prefix(p.as_str())
                        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
            })
            .max_by_key(|(p, _)| p.len())
            .map(|(p, s)| (p.as_str(), s))
            .or_else(|| self.fallback.as_ref().map(|s| ("", s)))
    }
}

/// A server being assembled: its listeners are bound as they are added, so
/// an address in use fails here, before anything runs.
pub struct Server {
    config: Config,
    listeners: Vec<(StdListener, SocketAddr, Arc<Routes>)>,
}

/// A running server.
pub struct ServerHandle {
    addrs: Vec<SocketAddr>,
    stop: Arc<watch::Sender<bool>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Server {
    pub fn new(config: Config) -> Server {
        Server {
            config,
            listeners: Vec::new(),
        }
    }

    /// Bind a listener at `addr` serving `routes`. Port 0 takes a free port
    /// ([`ServerHandle::local_addrs`] says which).
    pub fn listen(mut self, addr: impl ToSocketAddrs, routes: Routes) -> std::io::Result<Server> {
        let listener = StdListener::bind(addr)?;
        listener.set_nonblocking(true)?;
        let local = listener.local_addr()?;
        self.listeners.push((listener, local, Arc::new(routes)));
        Ok(self)
    }

    /// Bind the admin endpoint ([`crate::Admin`], engine ADR 1366) on
    /// `port` as `access` says: its address (loopback unless told), its
    /// keys. The one way a server of paged serves it: an address off
    /// loopback without a key is refused here, a keyed endpoint asks every
    /// request for its key and refuses the line commands. Answers the
    /// server and the endpoint (to [`crate::Admin::stop_with`] once it
    /// runs).
    pub fn admin(
        self,
        access: &crate::AdminAccess,
        port: u16,
        about: serde_json::Value,
        pools: Vec<crate::Pool>,
    ) -> std::io::Result<(Server, Arc<crate::Admin>)> {
        access.check().map_err(std::io::Error::other)?;
        let admin = Arc::new(crate::Admin::new(about, pools).with_keys(access.keys.clone()));
        let routes = Routes::new()
            .fallback(admin.clone())
            .commands(admin.clone());
        let server = self.listen((access.bind(), port), routes).map_err(|e| {
            std::io::Error::new(
                e.kind(),
                format!("binding the admin port {}:{port}: {e}", access.bind()),
            )
        })?;
        Ok((server, admin))
    }

    /// Start serving on a thread of the server's own.
    pub fn start(self) -> std::io::Result<ServerHandle> {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_io()
            .enable_time()
            .thread_name("paged-serve-call")
            .thread_keep_alive(CALL_THREAD_KEEP_ALIVE)
            .build()?;
        let addrs = self.listeners.iter().map(|(_, a, _)| *a).collect();
        let (stop, stopping) = watch::channel(false);
        let config = Arc::new(self.config);
        let grace = config.shutdown_grace;
        let listeners = self.listeners;
        let thread = std::thread::Builder::new()
            .name("paged-serve".into())
            .spawn(move || {
                runtime.block_on(serve(listeners, config, stopping));
                runtime.shutdown_timeout(grace);
            })?;
        Ok(ServerHandle {
            addrs,
            stop: Arc::new(stop),
            thread: Some(thread),
        })
    }
}

impl ServerHandle {
    /// The listeners' addresses, in the order they were added.
    pub fn local_addrs(&self) -> &[SocketAddr] {
        &self.addrs
    }

    /// Stop accepting, let the requests in flight finish (within the
    /// configured grace) and close every connection.
    pub fn shutdown(&self) {
        let _ = self.stop.send(true);
    }

    /// What stops this server from elsewhere (a `kill` command).
    pub fn stopper(&self) -> Stopper {
        Stopper(self.stop.clone())
    }

    /// Wait until the server has stopped: after [`ServerHandle::shutdown`],
    /// or never.
    pub fn join(mut self) {
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for ServerHandle {
    fn drop(&mut self) {
        if let Some(t) = self.thread.take() {
            self.shutdown();
            let _ = t.join();
        }
    }
}

/// The connections open, and a wake-up when one closes.
#[derive(Default)]
struct Live {
    count: AtomicUsize,
    closed: Notify,
    /// The bytes of request bodies held.
    bodies: AtomicUsize,
}

/// Bytes counted in [`Live::bodies`], given back when dropped.
struct Held {
    live: Arc<Live>,
    bytes: usize,
}

impl Held {
    /// Count `more` bytes unless that takes the server past `limit`.
    fn take(&mut self, more: usize, limit: usize) -> bool {
        let counted = &self.live.bodies;
        if counted
            .fetch_add(more, Ordering::SeqCst)
            .saturating_add(more)
            > limit
        {
            counted.fetch_sub(more, Ordering::SeqCst);
            return false;
        }
        self.bytes += more;
        true
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        self.live.bodies.fetch_sub(self.bytes, Ordering::SeqCst);
    }
}

enum Either<A, B> {
    Left(A),
    Right(B),
}

/// Whichever of two futures ends first.
async fn first<A: Future, B: Future>(a: A, b: B) -> Either<A::Output, B::Output> {
    let mut a = pin!(a);
    let mut b = pin!(b);
    std::future::poll_fn(|cx| {
        if let Poll::Ready(x) = a.as_mut().poll(cx) {
            return Poll::Ready(Either::Left(x));
        }
        if let Poll::Ready(y) = b.as_mut().poll(cx) {
            return Poll::Ready(Either::Right(y));
        }
        Poll::Pending
    })
    .await
}

/// Ends when the server is told to stop (or its handle is gone).
async fn stopped(mut stop: watch::Receiver<bool>) {
    while !*stop.borrow_and_update() {
        if stop.changed().await.is_err() {
            return;
        }
    }
}

async fn serve(
    listeners: Vec<(StdListener, SocketAddr, Arc<Routes>)>,
    config: Arc<Config>,
    stop: watch::Receiver<bool>,
) {
    let live = Arc::new(Live::default());
    let next = Arc::new(AtomicU64::new(1));
    for (listener, local, routes) in listeners {
        match tokio::net::TcpListener::from_std(listener) {
            Ok(listener) => {
                tokio::spawn(accept(
                    listener,
                    local,
                    routes,
                    config.clone(),
                    stop.clone(),
                    live.clone(),
                    next.clone(),
                ));
            }
            Err(e) => eprintln!("paged-serve: listener {local}: {e}"),
        }
    }
    stopped(stop).await;
    let drained = async {
        loop {
            let closed = live.closed.notified();
            if live.count.load(Ordering::SeqCst) == 0 {
                return;
            }
            closed.await;
        }
    };
    let _ = tokio::time::timeout(config.shutdown_grace, drained).await;
}

async fn accept(
    listener: tokio::net::TcpListener,
    local: SocketAddr,
    routes: Arc<Routes>,
    config: Arc<Config>,
    stop: watch::Receiver<bool>,
    live: Arc<Live>,
    next: Arc<AtomicU64>,
) {
    // This listener's connections, apart from the server's (`live`), so a
    // listener held full leaves the others (the admin port) reachable.
    let mine = Arc::new(AtomicUsize::new(0));
    loop {
        let (stream, peer) = match first(listener.accept(), stopped(stop.clone())).await {
            Either::Right(()) => return,
            Either::Left(Ok(accepted)) => accepted,
            Either::Left(Err(e)) => {
                // Out of file descriptors, most often: wait for some to close.
                eprintln!("paged-serve: accept on {local} failed: {e}");
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            }
        };
        let _ = stream.set_nodelay(true);
        if mine.load(Ordering::SeqCst) >= config.max_connections {
            tokio::spawn(refuse_busy(stream));
            continue;
        }
        let id = ConnId(next.fetch_add(1, Ordering::Relaxed));
        live.count.fetch_add(1, Ordering::SeqCst);
        mine.fetch_add(1, Ordering::SeqCst);
        let mine = mine.clone();
        let (routes, config, stop, live) =
            (routes.clone(), config.clone(), stop.clone(), live.clone());
        tokio::spawn(async move {
            connection(stream, id, peer, local, routes, config, stop, live).await;
            mine.fetch_sub(1, Ordering::SeqCst);
        });
    }
}

/// A connection past the listener's limit: `503`, closed, nothing read.
async fn refuse_busy(mut stream: tokio::net::TcpStream) {
    use tokio::io::AsyncWriteExt;
    let answer = b"HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\n\
        retry-after: 1\r\ncontent-type: text/plain; charset=utf-8\r\n\
        content-length: 37\r\n\r\nthe server holds too many connections";
    let _ = tokio::time::timeout(Duration::from_secs(5), async {
        let _ = stream.write_all(answer).await;
        let _ = stream.shutdown().await;
    })
    .await;
}

#[allow(clippy::too_many_arguments)]
async fn connection(
    stream: tokio::net::TcpStream,
    id: ConnId,
    peer: SocketAddr,
    local: SocketAddr,
    routes: Arc<Routes>,
    config: Arc<Config>,
    stop: watch::Receiver<bool>,
    live: Arc<Live>,
) {
    if let Some(commands) = routes.commands.clone() {
        let mut first = [0u8; 1];
        let peeked = tokio::time::timeout(config.header_timeout, stream.peek(&mut first)).await;
        let http = matches!(peeked, Ok(Ok(1))) && !first[0].is_ascii_lowercase();
        if !http {
            if matches!(peeked, Ok(Ok(1))) {
                line_command(stream, commands).await;
            }
            // Otherwise closed, failed or silent: nothing to serve.
            live.count.fetch_sub(1, Ordering::SeqCst);
            live.closed.notify_waiters();
            return;
        }
    }
    {
        // The connection's state lives as long as the connection: the slots
        // drop with the last request answered on it.
        let ctx = Arc::new(Mutex::new(ConnectionCtx::new(id, peer, local)));
        let svc = {
            let (config, live) = (config.clone(), live.clone());
            service_fn(move |req| {
                handle(
                    req,
                    routes.clone(),
                    config.clone(),
                    ctx.clone(),
                    live.clone(),
                )
            })
        };
        let mut builder = http1::Builder::new();
        builder
            .timer(TokioTimer::new())
            .header_read_timeout(config.header_timeout)
            .max_buf_size(config.max_head.max(8192))
            .max_headers(config.max_headers)
            .keep_alive(true);
        let conn = builder.serve_connection(TokioIo::new(stream), svc);
        let mut conn = pin!(conn);
        if let Either::Right(()) = first(conn.as_mut(), stopped(stop)).await {
            conn.as_mut().graceful_shutdown();
            let _ = tokio::time::timeout(config.shutdown_grace, conn.as_mut()).await;
        }
    }
    live.count.fetch_sub(1, Ordering::SeqCst);
    live.closed.notify_waiters();
}

/// A line command: read the word (it ends at a known word, a line end,
/// the end of the stream, or two seconds of silence), answer, close.
async fn line_command(mut stream: tokio::net::TcpStream, commands: Arc<dyn Commands>) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut buf = Vec::with_capacity(64);
    let mut chunk = [0u8; 64];
    loop {
        let text = String::from_utf8_lossy(&buf).trim().to_string();
        if commands.words().contains(&text.as_str()) || buf.contains(&b'\n') || buf.len() >= 256 {
            break;
        }
        match tokio::time::timeout(Duration::from_secs(2), stream.read(&mut chunk)).await {
            Ok(Ok(0)) | Ok(Err(_)) | Err(_) => break,
            Ok(Ok(n)) => buf.extend_from_slice(&chunk[..n]),
        }
    }
    let word = String::from_utf8_lossy(&buf).trim().to_string();
    let answer = tokio::task::spawn_blocking(move || commands.command(&word))
        .await
        .ok()
        .flatten();
    if let Some(answer) = answer {
        let _ = stream.write_all(answer.as_bytes()).await;
    }
    let _ = stream.shutdown().await;
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// Why a body was not read.
enum Unread {
    Rejected(Rejection),
    /// The bodies held leave no room for it.
    Overloaded,
}

/// Read the body within the service's limit, the server's timeout and what
/// the server may hold (`room`), counting it in `held` as it arrives.
async fn read_body(
    headers: &hyper::HeaderMap,
    body: Incoming,
    limit: usize,
    timeout: Duration,
    held: &mut Held,
    room: usize,
) -> Result<Vec<u8>, Unread> {
    let declared = headers
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<u64>().ok());
    // Refused before a byte is read, so `Expect: 100-continue` is answered
    // with the refusal rather than a go-ahead.
    if declared.is_some_and(|n| n > limit as u64) {
        return Err(Unread::Rejected(Rejection::TooLarge { limit }));
    }
    let now = held.live.bodies.load(Ordering::SeqCst) as u64;
    if declared.is_some_and(|n| n > 0 && now.saturating_add(n) > room as u64) {
        return Err(Unread::Overloaded);
    }
    let read = async {
        let mut body = pin!(Limited::new(body, limit));
        let mut bytes = Vec::new();
        while let Some(frame) = body.as_mut().frame().await {
            let frame = frame.map_err(|e| {
                Unread::Rejected(if e.downcast_ref::<LengthLimitError>().is_some() {
                    Rejection::TooLarge { limit }
                } else {
                    Rejection::BadBody(e.to_string())
                })
            })?;
            if let Some(chunk) = frame.data_ref() {
                if !held.take(chunk.len(), room) {
                    return Err(Unread::Overloaded);
                }
                bytes.extend_from_slice(chunk);
            }
        }
        Ok(bytes)
    };
    tokio::time::timeout(timeout, read)
        .await
        .unwrap_or(Err(Unread::Rejected(Rejection::BodyTimeout)))
}

/// Read a refused request's body and drop it; whether it ended within
/// [`REFUSED_BODY`].
async fn drop_body(headers: &hyper::HeaderMap, body: Incoming) -> bool {
    if body.is_end_stream() {
        return true;
    }
    // Reading would tell the client to send what it asks about.
    if headers.contains_key(EXPECT) {
        return false;
    }
    let read = async {
        let mut body = pin!(Limited::new(body, REFUSED_BODY));
        while let Some(frame) = body.as_mut().frame().await {
            if frame.is_err() {
                return false;
            }
        }
        true
    };
    tokio::time::timeout(REFUSED_BODY_TIMEOUT, read)
        .await
        .unwrap_or(false)
}

async fn handle(
    req: hyper::Request<Incoming>,
    routes: Arc<Routes>,
    config: Arc<Config>,
    ctx: Arc<Mutex<ConnectionCtx>>,
    live: Arc<Live>,
) -> Result<hyper::Response<Full<Bytes>>, Infallible> {
    let started = Instant::now();
    let at_ms = now_ms();
    let (parts, body) = req.into_parts();
    let path = parts.uri.path().to_string();
    let (conn, peer, listener) = {
        let c = ctx.lock().unwrap_or_else(|p| p.into_inner());
        (c.id(), c.peer(), c.local())
    };
    let mut log = RequestLog {
        at_ms,
        listener,
        conn,
        peer,
        method: parts.method.as_str().to_string(),
        path: path.clone(),
        service: String::new(),
        status: 0,
        bytes_in: 0,
        bytes_out: 0,
        ms: 0.0,
    };
    // Held until the request is answered.
    let mut held = Held { live, bytes: 0 };
    let response = match routes.route(&path) {
        None => Response::text(404, format!("nothing is served at {path}")),
        Some((mount, service)) => {
            log.service = service.name().to_string();
            let mut request = Request {
                method: parts.method.as_str().to_string(),
                path,
                query: parts.uri.query().map(str::to_string),
                version: if parts.version == hyper::Version::HTTP_10 {
                    HttpVersion::Http10
                } else {
                    HttpVersion::Http11
                },
                headers: parts
                    .headers
                    .iter()
                    .map(|(k, v)| {
                        (
                            k.as_str().to_string(),
                            String::from_utf8_lossy(v.as_bytes()).into_owned(),
                        )
                    })
                    .collect(),
                body: Vec::new(),
                mount: mount.to_string(),
            };
            let limit = service.max_body();
            let read = match service.authorize(&request) {
                Some(refusal) => Err(if drop_body(&parts.headers, body).await {
                    refusal
                } else {
                    refusal.closing()
                }),
                None => read_body(
                    &parts.headers,
                    body,
                    limit,
                    config.body_timeout,
                    &mut held,
                    config.max_body_bytes.max(limit),
                )
                .await
                .map_err(|why| match why {
                    Unread::Rejected(why) => service.reject(&why).closing(),
                    Unread::Overloaded => service.overloaded().closing(),
                }),
            };
            match read {
                Err(answer) => answer,
                Ok(bytes) => {
                    log.bytes_in = bytes.len();
                    request.body = bytes;
                    let service = service.clone();
                    let call = tokio::task::spawn_blocking(move || {
                        let mut ctx = ctx.lock().unwrap_or_else(|p| p.into_inner());
                        ctx.count_request();
                        service.call(request, &mut ctx)
                    });
                    match call.await {
                        Ok(response) => response,
                        Err(e) => {
                            let why = if e.is_panic() {
                                panic_text(e.into_panic().as_ref())
                            } else {
                                "cancelled".to_string()
                            };
                            eprintln!("paged-serve: service {} failed: {why}", log.service);
                            Response::text(500, "the service failed on this request").closing()
                        }
                    }
                }
            }
        }
    };
    drop(held);
    log.status = response.status;
    log.bytes_out = response.body.len();
    log.ms = started.elapsed().as_secs_f64() * 1000.0;
    config.log.write(&log);
    Ok(to_hyper(response))
}

fn to_hyper(response: Response) -> hyper::Response<Full<Bytes>> {
    let mut builder = hyper::Response::builder().status(response.status);
    for (name, value) in &response.headers {
        builder = builder.header(name.as_str(), value.as_str());
    }
    if response.close {
        builder = builder.header(CONNECTION, "close");
    }
    builder
        .body(Full::new(Bytes::from(response.body)))
        .unwrap_or_else(|e| {
            let mut r = hyper::Response::new(Full::new(Bytes::from(format!(
                "the service answered a response HTTP cannot carry: {e}"
            ))));
            *r.status_mut() = hyper::StatusCode::INTERNAL_SERVER_ERROR;
            r
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Named(&'static str);
    impl Service for Named {
        fn name(&self) -> &str {
            self.0
        }
        fn call(&self, _: Request, _: &mut ConnectionCtx) -> Response {
            Response::new(200)
        }
    }

    #[test]
    fn the_longest_mount_wins_and_the_fallback_takes_the_rest() {
        let routes = Routes::new()
            .mount("/run", Arc::new(Named("run")))
            .mount("/run/deep/", Arc::new(Named("deep")))
            .mount("healthz", Arc::new(Named("health")));
        let name = |r: &Routes, p: &str| {
            r.route(p)
                .map(|(m, s)| (m.to_string(), s.name().to_string()))
        };
        assert_eq!(name(&routes, "/run"), Some(("/run".into(), "run".into())));
        assert_eq!(name(&routes, "/run/x"), Some(("/run".into(), "run".into())));
        assert_eq!(
            name(&routes, "/run/deep/x"),
            Some(("/run/deep".into(), "deep".into()))
        );
        assert_eq!(name(&routes, "/runner"), None);
        assert_eq!(
            name(&routes, "/healthz"),
            Some(("/healthz".into(), "health".into()))
        );
        let routes = routes.fallback(Arc::new(Named("any")));
        assert_eq!(
            name(&routes, "/runner"),
            Some((String::new(), "any".into()))
        );
    }
}
