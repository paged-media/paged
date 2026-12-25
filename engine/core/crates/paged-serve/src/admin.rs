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

//! The admin endpoint (engine ADR 1328): a service on a port of its own
//! that reports a server's instances and restarts them, for paged's own
//! servers and for an adapter's.
//!
//! HTTP, JSON answers:
//!
//! | Request | Answer |
//! |---|---|
//! | `GET /status` | the server (what it says of itself, its start, its last activity) and every pool's instances |
//! | `GET /instances` | the instances of every pool |
//! | `POST /instances/<n>/restart` | restarts instance `n` of the first pool (`/pools/<name>/instances/<n>/restart` names a pool) |
//! | `GET /ping` | the last activity, `YYYY-MM-DD HH:MM:SS` (UTC), as text |
//! | `POST /shutdown` | stops the server (the calls in flight finish) |
//!
//! And line commands on the same port ([`Commands`]): a client that sends
//! `ping` gets the last activity's time stamp, `status` the status as JSON,
//! and `kill` stops the server; the connection closes after the answer.
//!
//! Who may use it (engine ADR 1366, [`AdminAccess`]): the endpoint listens
//! on loopback unless told otherwise (`--admin-bind`), whatever address the
//! server's own listeners bind. On any other address it needs a key
//! (`--admin-key-file`, or `PAGED_ADMIN_KEY`) and refuses to start without
//! one; a keyed endpoint answers HTTP with `Authorization: Bearer <key>`
//! only, and refuses the line commands (they carry no key).

use std::path::Path;
use std::sync::{Arc, OnceLock};

use serde_json::{json, Value};

use crate::auth::Keys;
use crate::events::now_ms;
use crate::pool::{InstanceStatus, Pool};
use crate::server::{Commands, Stopper};
use crate::{ConnectionCtx, Request, Response, Service};

/// The environment variable that holds the admin endpoint's keys
/// (comma-separated) when no key file is named.
pub const ADMIN_KEY_ENV: &str = "PAGED_ADMIN_KEY";

/// Where the admin endpoint listens and who may use it (engine ADR 1366).
#[derive(Clone, Debug, Default)]
pub struct AdminAccess {
    /// The address it binds: loopback (`127.0.0.1`) when none is given.
    pub bind: Option<String>,
    /// The keys a request needs; none, only on loopback.
    pub keys: Keys,
}

impl AdminAccess {
    /// The access an operator asked for: an address (loopback when none),
    /// the keys of `key_file` or else of [`ADMIN_KEY_ENV`]. An address that
    /// is not loopback without a key is refused.
    pub fn new(bind: Option<String>, key_file: Option<&Path>) -> Result<AdminAccess, String> {
        let access = AdminAccess {
            bind,
            keys: Keys::from_file_or_env(key_file, ADMIN_KEY_ENV)?,
        };
        access.check()?;
        Ok(access)
    }

    /// The address the endpoint binds.
    pub fn bind(&self) -> &str {
        self.bind.as_deref().unwrap_or("127.0.0.1")
    }

    /// Refuse an endpoint off loopback without a key.
    pub fn check(&self) -> Result<(), String> {
        self.keys.check_exposure(
            self.bind(),
            "the admin endpoint",
            "--admin-key-file, or PAGED_ADMIN_KEY",
        )
    }
}

/// The admin endpoint of a server.
pub struct Admin {
    about: Value,
    pools: Vec<Pool>,
    started_ms: u64,
    stopper: Arc<OnceLock<Stopper>>,
    keys: Keys,
}

/// `ms` since the Unix epoch as `YYYY-MM-DD HH:MM:SS`, in UTC.
pub fn timestamp(ms: u64) -> String {
    let secs = ms / 1000;
    let (days, rem) = (secs / 86_400, secs % 86_400);
    // Howard Hinnant's civil-from-days.
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

fn instance_json(s: &InstanceStatus) -> Value {
    json!({
        "index": s.index,
        "state": s.state.as_str(),
        "isolation": s.isolation,
        "pid": s.pid,
        "generation": s.generation,
        "restarts": s.generation.saturating_sub(1),
        "calls": s.calls,
        "panics": s.panics,
        "crashes": s.crashes,
        "timeouts": s.timeouts,
        "sessions": s.sessions,
        "queued": s.queued,
        "lastCall": s.last_call_ms,
        "spares": s.spares,
    })
}

fn json_response(status: u16, body: &Value) -> Response {
    Response::with_body(status, "application/json", body.to_string())
}

impl Admin {
    /// The endpoint over `pools`; `about` is what the server says of itself
    /// (its command, its ports, its configuration home).
    pub fn new(about: Value, pools: Vec<Pool>) -> Admin {
        Admin {
            about,
            pools,
            started_ms: now_ms(),
            stopper: Arc::new(OnceLock::new()),
            keys: Keys::open(),
        }
    }

    /// The endpoint asks every HTTP request for one of `keys`.
    pub fn with_keys(mut self, keys: Keys) -> Admin {
        self.keys = keys;
        self
    }

    /// Whether the endpoint asks for a key.
    pub fn keyed(&self) -> bool {
        self.keys.required()
    }

    /// How `kill` and `POST /shutdown` stop the server: given once it runs
    /// ([`crate::ServerHandle::stopper`]).
    pub fn stop_with(&self, stopper: Stopper) {
        let _ = self.stopper.set(stopper);
    }

    /// The latest activity of any instance.
    pub fn last_activity_ms(&self) -> u64 {
        self.pools
            .iter()
            .map(Pool::last_activity_ms)
            .max()
            .unwrap_or(self.started_ms)
    }

    fn pools_json(&self) -> Value {
        Value::Array(
            self.pools
                .iter()
                .map(|p| {
                    json!({
                        "name": p.name(),
                        "isolation": p.isolation(),
                        "instances": p.status().iter().map(instance_json).collect::<Vec<_>>(),
                    })
                })
                .collect(),
        )
    }

    /// The status as `GET /status` answers it.
    pub fn status(&self) -> Value {
        json!({
            "server": self.about,
            "started": self.started_ms,
            "lastActivity": self.last_activity_ms(),
            "pools": self.pools_json(),
        })
    }

    fn stop(&self) -> bool {
        match self.stopper.get() {
            Some(s) => {
                s.stop();
                true
            }
            None => false,
        }
    }

    fn restart(&self, pool: Option<&str>, n: &str) -> Response {
        let pool = match pool {
            None => self.pools.first(),
            Some(name) => self.pools.iter().find(|p| p.name() == name),
        };
        let Some(pool) = pool else {
            return json_response(404, &json!({ "error": "no such pool" }));
        };
        let Ok(n) = n.parse::<usize>() else {
            return json_response(
                404,
                &json!({ "error": format!("`{n}` is not an instance") }),
            );
        };
        match pool.restart(n) {
            Ok(()) => json_response(202, &json!({ "restarting": n, "pool": pool.name() })),
            Err(e) => json_response(409, &json!({ "error": e })),
        }
    }
}

impl Service for Admin {
    fn name(&self) -> &str {
        "admin"
    }

    fn max_body(&self) -> usize {
        // Nothing it answers reads a body.
        64 * 1024
    }

    fn authorize(&self, head: &Request) -> Option<Response> {
        let e = self.keys.check(head).err()?;
        Some(
            json_response(401, &json!({ "error": e.to_string() }))
                .header("www-authenticate", "Bearer"),
        )
    }

    fn call(&self, request: Request, _: &mut ConnectionCtx) -> Response {
        if let Some(refusal) = self.authorize(&request) {
            return refusal;
        }
        let parts: Vec<&str> = request.path.split('/').filter(|p| !p.is_empty()).collect();
        match (request.method.as_str(), parts.as_slice()) {
            ("GET", ["status"]) | ("GET", []) => json_response(200, &self.status()),
            ("GET", ["instances"]) => json_response(200, &self.pools_json()),
            ("GET", ["ping"]) => Response::text(200, timestamp(self.last_activity_ms())),
            ("POST", ["instances", n, "restart"]) => self.restart(None, n),
            ("POST", ["pools", pool, "instances", n, "restart"]) => self.restart(Some(pool), n),
            ("POST", ["shutdown"]) => {
                if self.stop() {
                    json_response(202, &json!({ "stopping": true })).closing()
                } else {
                    json_response(
                        503,
                        &json!({ "error": "the server cannot be stopped from here" }),
                    )
                }
            }
            _ => json_response(
                404,
                &json!({ "error": "GET /status, /instances or /ping; POST /instances/<n>/restart or /shutdown" }),
            ),
        }
    }
}

impl Commands for Admin {
    fn words(&self) -> &[&'static str] {
        &["ping", "kill", "status"]
    }

    fn command(&self, word: &str) -> Option<String> {
        if self.keyed() {
            // A line carries no key.
            return Some(
                "refused: this admin endpoint needs a key; send HTTP with \
                 `Authorization: Bearer <key>`"
                    .into(),
            );
        }
        match word {
            "ping" => Some(timestamp(self.last_activity_ms())),
            "status" => Some(self.status().to_string()),
            "kill" => {
                self.stop();
                None
            }
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_timestamp_is_utc_to_the_second() {
        assert_eq!(timestamp(0), "1970-01-01 00:00:00");
        assert_eq!(timestamp(1_704_968_856_000), "2024-01-11 10:27:36");
        assert_eq!(timestamp(951_782_400_000 + 1_500), "2000-02-29 00:00:01");
    }
}
