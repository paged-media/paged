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

//! What a service sees: the request, the connection, the response.

use std::any::{Any, TypeId};
use std::collections::HashMap;
use std::net::SocketAddr;

/// A connection's identity: unique within a server, stable for as long as
/// the client keeps the connection open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct ConnId(pub u64);

impl std::fmt::Display for ConnId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "conn#{}", self.0)
    }
}

/// The connection a request arrived on, with the state services keep on it.
pub struct ConnectionCtx {
    id: ConnId,
    peer: SocketAddr,
    local: SocketAddr,
    requests: u64,
    slots: HashMap<TypeId, Box<dyn Any + Send>>,
}

impl ConnectionCtx {
    /// A connection's context. The server makes one per connection; a
    /// service's tests make their own.
    pub fn new(id: ConnId, peer: SocketAddr, local: SocketAddr) -> ConnectionCtx {
        ConnectionCtx {
            id,
            peer,
            local,
            requests: 0,
            slots: HashMap::new(),
        }
    }

    pub fn id(&self) -> ConnId {
        self.id
    }

    /// The client's address.
    pub fn peer(&self) -> SocketAddr {
        self.peer
    }

    /// The listener's address the connection arrived on.
    pub fn local(&self) -> SocketAddr {
        self.local
    }

    /// How many requests this connection has carried, the current one
    /// included.
    pub fn requests(&self) -> u64 {
        self.requests
    }

    pub(crate) fn count_request(&mut self) {
        self.requests += 1;
    }

    /// The slot of type `T`, if a service filled it.
    pub fn slot<T: Any + Send>(&mut self) -> Option<&mut T> {
        self.slots
            .get_mut(&TypeId::of::<T>())
            .and_then(|b| b.downcast_mut::<T>())
    }

    /// The slot of type `T`, filled with `make()` when empty.
    pub fn slot_or_insert_with<T: Any + Send>(&mut self, make: impl FnOnce() -> T) -> &mut T {
        self.slots
            .entry(TypeId::of::<T>())
            .or_insert_with(|| Box::new(make()))
            .downcast_mut::<T>()
            .expect("a slot holds the type it is keyed by")
    }

    /// Fill the slot of type `T`, answering what it held.
    pub fn insert_slot<T: Any + Send>(&mut self, value: T) -> Option<T> {
        self.slots
            .insert(TypeId::of::<T>(), Box::new(value))
            .and_then(|b| b.downcast::<T>().ok())
            .map(|b| *b)
    }

    /// Empty the slot of type `T`, answering what it held.
    pub fn remove_slot<T: Any + Send>(&mut self) -> Option<T> {
        self.slots
            .remove(&TypeId::of::<T>())
            .and_then(|b| b.downcast::<T>().ok())
            .map(|b| *b)
    }
}

impl std::fmt::Debug for ConnectionCtx {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ConnectionCtx")
            .field("id", &self.id)
            .field("peer", &self.peer)
            .field("local", &self.local)
            .field("requests", &self.requests)
            .field("slots", &self.slots.len())
            .finish()
    }
}

/// The HTTP version a request was made in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HttpVersion {
    Http10,
    Http11,
}

/// A request, read whole.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    /// Upper case, as sent (`GET`, `POST`).
    pub method: String,
    /// The path as sent, percent escapes kept, without the query.
    pub path: String,
    /// What follows the `?`, if anything did.
    pub query: Option<String>,
    pub version: HttpVersion,
    /// Names in lower case, in the order sent; a value that is not UTF-8 is
    /// read lossily.
    pub headers: Vec<(String, String)>,
    /// The body, its transfer coding removed.
    pub body: Vec<u8>,
    /// The prefix the request was routed by; empty for the fallback.
    pub mount: String,
}

impl Request {
    /// A request with no headers and no body, for a service's tests.
    pub fn new(method: &str, path: &str) -> Request {
        let (path, query) = match path.split_once('?') {
            Some((p, q)) => (p.to_string(), Some(q.to_string())),
            None => (path.to_string(), None),
        };
        Request {
            method: method.to_string(),
            path,
            query,
            version: HttpVersion::Http11,
            headers: Vec::new(),
            body: Vec::new(),
            mount: String::new(),
        }
    }

    /// The first value of header `name` (any case).
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    /// The path below the mount prefix (`/` when it is the prefix itself).
    pub fn sub_path(&self) -> &str {
        match self.path.strip_prefix(self.mount.as_str()) {
            Some("") => "/",
            Some(rest) => rest,
            None => &self.path,
        }
    }

    /// Whether the query holds the key `key`, bare or as `key=…` (`?wsdl`).
    pub fn has_query_key(&self, key: &str) -> bool {
        self.query.as_deref().is_some_and(|q| {
            q.split('&').any(|kv| {
                kv.split('=')
                    .next()
                    .is_some_and(|k| k.eq_ignore_ascii_case(key))
            })
        })
    }
}

/// A service's answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    /// Close the connection once this response is written.
    pub close: bool,
}

impl Response {
    /// An empty response with `status`.
    pub fn new(status: u16) -> Response {
        Response {
            status,
            headers: Vec::new(),
            body: Vec::new(),
            close: false,
        }
    }

    /// `body` with its `content-type`.
    pub fn with_body(status: u16, content_type: &str, body: impl Into<Vec<u8>>) -> Response {
        Response::new(status)
            .header("content-type", content_type)
            .body(body)
    }

    /// Plain UTF-8 text.
    pub fn text(status: u16, body: impl Into<String>) -> Response {
        Response::with_body(status, "text/plain; charset=utf-8", body.into())
    }

    /// One more header.
    pub fn header(mut self, name: &str, value: &str) -> Response {
        self.headers.push((name.to_string(), value.to_string()));
        self
    }

    /// The body.
    pub fn body(mut self, body: impl Into<Vec<u8>>) -> Response {
        self.body = body.into();
        self
    }

    /// Close the connection after this response.
    pub fn closing(mut self) -> Response {
        self.close = true;
        self
    }
}

/// Why the server refused a request before its service saw it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Rejection {
    /// The body is larger than the service reads.
    TooLarge { limit: usize },
    /// The client did not send the whole body in time.
    BodyTimeout,
    /// The body could not be read (a broken chunked coding, a dropped
    /// connection).
    BadBody(String),
}

impl Rejection {
    /// The status the rejection answers.
    pub fn status(&self) -> u16 {
        match self {
            Rejection::TooLarge { .. } => 413,
            Rejection::BodyTimeout => 408,
            Rejection::BadBody(_) => 400,
        }
    }
}

impl std::fmt::Display for Rejection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Rejection::TooLarge { limit } => {
                write!(f, "the request body is larger than {limit} bytes")
            }
            Rejection::BodyTimeout => f.write_str("the request body did not arrive in time"),
            Rejection::BadBody(why) => write!(f, "the request body could not be read: {why}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slots_are_typed() {
        let addr: SocketAddr = "127.0.0.1:1".parse().unwrap();
        let mut ctx = ConnectionCtx::new(ConnId(7), addr, addr);
        #[derive(Debug, PartialEq)]
        struct Session(u32);
        assert!(ctx.slot::<Session>().is_none());
        ctx.slot_or_insert_with(|| Session(1)).0 += 1;
        assert_eq!(ctx.slot::<Session>(), Some(&mut Session(2)));
        assert_eq!(ctx.insert_slot(Session(5)), Some(Session(2)));
        assert_eq!(ctx.insert_slot(3u8), None);
        assert_eq!(ctx.remove_slot::<Session>(), Some(Session(5)));
        assert_eq!(ctx.slot::<u8>(), Some(&mut 3));
    }

    #[test]
    fn a_request_reads_its_query_and_sub_path() {
        let mut r = Request::new("GET", "/service?wsdl");
        assert!(r.has_query_key("WSDL"));
        assert!(!r.has_query_key("x"));
        r.mount = "/service".into();
        assert_eq!(r.sub_path(), "/");
        let mut r = Request::new("GET", "/api/run");
        r.mount = "/api".into();
        assert_eq!(r.sub_path(), "/run");
    }
}
