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

//! One structured line per request.

use std::net::SocketAddr;
use std::sync::Arc;

use crate::ConnId;

/// What the server records of one request.
#[derive(Debug, Clone, PartialEq)]
pub struct RequestLog {
    /// Milliseconds since the Unix epoch when the request's head arrived.
    pub at_ms: u64,
    pub listener: SocketAddr,
    pub conn: ConnId,
    pub peer: SocketAddr,
    pub method: String,
    pub path: String,
    /// The service that answered; empty when no route matched.
    pub service: String,
    pub status: u16,
    pub bytes_in: usize,
    pub bytes_out: usize,
    pub ms: f64,
}

impl RequestLog {
    /// The line as one JSON object.
    pub fn to_json(&self) -> String {
        format!(
            "{{\"event\":\"request\",\"at\":{},\"listener\":\"{}\",\"conn\":{},\"peer\":\"{}\",\"method\":{},\"path\":{},\"service\":{},\"status\":{},\"in\":{},\"out\":{},\"ms\":{:.1}}}",
            self.at_ms,
            self.listener,
            self.conn.0,
            self.peer,
            json_string(&self.method),
            json_string(&self.path),
            json_string(&self.service),
            self.status,
            self.bytes_in,
            self.bytes_out,
            self.ms
        )
    }
}

/// Where request logs go.
#[derive(Clone, Default)]
pub enum Log {
    /// One JSON line per request on standard error.
    #[default]
    Stderr,
    /// Nowhere.
    Off,
    /// A function of the caller's (a test collects them).
    With(Arc<dyn Fn(&RequestLog) + Send + Sync>),
}

impl Log {
    pub(crate) fn write(&self, line: &RequestLog) {
        match self {
            Log::Stderr => eprintln!("{}", line.to_json()),
            Log::Off => {}
            Log::With(f) => f(line),
        }
    }
}

impl std::fmt::Debug for Log {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Log::Stderr => "Stderr",
            Log::Off => "Off",
            Log::With(_) => "With(..)",
        })
    }
}

fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_log_line_is_one_json_object() {
        let addr: SocketAddr = "127.0.0.1:8080".parse().unwrap();
        let line = RequestLog {
            at_ms: 1,
            listener: addr,
            conn: ConnId(3),
            peer: addr,
            method: "POST".into(),
            path: "/a\"b\n".into(),
            service: "soap".into(),
            status: 200,
            bytes_in: 10,
            bytes_out: 20,
            ms: 1.5,
        };
        assert_eq!(
            line.to_json(),
            r#"{"event":"request","at":1,"listener":"127.0.0.1:8080","conn":3,"peer":"127.0.0.1:8080","method":"POST","path":"/a\"b\n","service":"soap","status":200,"in":10,"out":20,"ms":1.5}"#
        );
    }
}
