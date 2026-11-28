/*
 * This file is part of paged (https://paged.media): paged.server, the optional
 * remote for paged repositories.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! Rate limits and storage quotas (ADR 955).
//!
//! One primitive, a token bucket, held in the SQLite storage of a Durable
//! Object that already exists, so taking from it is atomic and needs no new
//! binding:
//!
//! - whoever is not signed in is known by network address, and their buckets
//!   live in the `AuthObject` the sign-in routes go through anyway;
//! - whoever is signed in is known by identity, and their buckets live in
//!   their home directory (`WorkspaceObject` `home:<identity>`), one hop from
//!   the Worker, whichever repository the request is for.
//!
//! A bucket counts requests or bytes. Quotas bound what is stored: one object,
//! one repository, and the personal repositories of one identity.
//!
//! The arithmetic is here, free of the platform, and tested natively; the
//! storage and the calls are the thin part at the end.

use serde_json::{json, Value};
use worker::{
    Env, Method, Request, RequestInit, Response, Result, SqlStorage, SqlStorageValue as V,
};

use crate::ROUTE_HEADER;

/// `refill` units flow back every `per_ms`, up to `capacity`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rate {
    pub capacity: u64,
    pub refill: u64,
    pub per_ms: u64,
}

/// What a bucket holds, and the instant that level was true.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Bucket {
    pub level: u64,
    pub at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Allowed,
    /// Refused; the cost fits after this many milliseconds.
    RetryAfterMs(u64),
    /// Refused, and waiting does not help: the cost exceeds the capacity.
    Never,
}

const MINUTE: u64 = 60_000;
const HOUR: u64 = 60 * MINUTE;
const MIB: u64 = 1024 * 1024;
const GIB: u64 = 1024 * MIB;

/// A bucket nobody has touched for this long is full again, whatever its
/// rate (`every_rate_refills_within_the_horizon`), so its row can go.
pub const HORIZON_MS: u64 = HOUR;

impl Rate {
    /// The time `capacity` units take to flow back.
    #[cfg(test)]
    pub fn full_after_ms(&self) -> u64 {
        (self.capacity as u128 * self.per_ms as u128).div_ceil(self.refill.max(1) as u128) as u64
    }

    /// The bucket at `now`: what flowed back since `bucket.at` is added. A
    /// bucket never seen is full. Time that did not yet make a whole unit is
    /// kept (`at` advances only by the time the added units took), so slow
    /// rates are exact however often the bucket is read.
    pub fn refilled(&self, bucket: Option<Bucket>, now: i64) -> Bucket {
        let Some(b) = bucket else {
            return Bucket {
                level: self.capacity,
                at: now,
            };
        };
        // A clock that went backwards refills nothing.
        let elapsed = now.saturating_sub(b.at).max(0) as u128;
        let level = b.level.min(self.capacity);
        if self.refill == 0 || self.per_ms == 0 {
            return Bucket { level, at: b.at };
        }
        let added = elapsed * self.refill as u128 / self.per_ms as u128;
        if level as u128 + added >= self.capacity as u128 {
            return Bucket {
                level: self.capacity,
                at: now,
            };
        }
        let used = added * self.per_ms as u128 / self.refill as u128;
        Bucket {
            level: level + added as u64,
            at: b.at.saturating_add(used as i64),
        }
    }

    /// Takes `cost` from the bucket at `now`: the bucket to store, and the
    /// verdict. A refusal takes nothing.
    pub fn take(&self, bucket: Option<Bucket>, cost: u64, now: i64) -> (Bucket, Verdict) {
        let b = self.refilled(bucket, now);
        if cost <= b.level {
            return (
                Bucket {
                    level: b.level - cost,
                    at: b.at,
                },
                Verdict::Allowed,
            );
        }
        if cost > self.capacity || self.refill == 0 || self.per_ms == 0 {
            return (b, Verdict::Never);
        }
        let deficit = (cost - b.level) as u128;
        let needed = (deficit * self.per_ms as u128).div_ceil(self.refill as u128);
        let waited = now.saturating_sub(b.at).max(0) as u128;
        (
            b,
            Verdict::RetryAfterMs(needed.saturating_sub(waited).max(1) as u64),
        )
    }
}

/// The buckets this server keeps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Limit {
    /// `POST /oauth/register`, by network address: a registration is stored
    /// for a year, so it is the scarce one.
    Register,
    /// Every other sign-in route, by network address.
    SignIn,
    /// A signed-in identity's writes: every request that is not a GET.
    Write,
    /// The bytes a signed-in identity sends in those requests.
    Bytes,
    /// A signed-in identity's MCP messages.
    Mcp,
    /// Downloads through signed links, charged to whoever the link is for.
    Download,
}

impl Limit {
    pub const ALL: [Limit; 6] = [
        Limit::Register,
        Limit::SignIn,
        Limit::Write,
        Limit::Bytes,
        Limit::Mcp,
        Limit::Download,
    ];

    pub const fn name(self) -> &'static str {
        match self {
            Limit::Register => "register",
            Limit::SignIn => "sign-in",
            Limit::Write => "write",
            Limit::Bytes => "bytes",
            Limit::Mcp => "mcp",
            Limit::Download => "download",
        }
    }

    pub fn named(name: &str) -> Option<Limit> {
        Limit::ALL.into_iter().find(|l| l.name() == name)
    }

    pub const fn rate(self) -> Rate {
        match self {
            Limit::Register => Rate {
                capacity: 20,
                refill: 20,
                per_ms: HOUR,
            },
            Limit::SignIn => Rate {
                capacity: 60,
                refill: 60,
                per_ms: MINUTE,
            },
            Limit::Write => Rate {
                capacity: 600,
                refill: 300,
                per_ms: MINUTE,
            },
            Limit::Bytes => Rate {
                capacity: 2 * GIB,
                refill: 2 * GIB,
                per_ms: HOUR,
            },
            Limit::Mcp => Rate {
                capacity: 240,
                refill: 120,
                per_ms: MINUTE,
            },
            Limit::Download => Rate {
                capacity: 30,
                refill: 30,
                per_ms: MINUTE,
            },
        }
    }
}

/// Takes every charge or none: a request that one bucket refuses costs
/// nothing in the others. `stored` reads a bucket; the answer is the buckets
/// to write back, or the first refusal with the limit that made it.
pub fn take_all(
    charges: &[(Limit, u64)],
    stored: impl Fn(Limit) -> Option<Bucket>,
    now: i64,
) -> std::result::Result<Vec<(Limit, Bucket)>, (Limit, Verdict)> {
    let mut out: Vec<(Limit, Bucket)> = Vec::new();
    for &(limit, cost) in charges {
        // A limit charged twice takes from what the first charge left.
        let seen = out.iter().position(|(l, _)| *l == limit);
        let current = match seen {
            Some(i) => Some(out[i].1),
            None => stored(limit),
        };
        match limit.rate().take(current, cost, now) {
            (b, Verdict::Allowed) => match seen {
                Some(i) => out[i].1 = b,
                None => out.push((limit, b)),
            },
            (_, refused) => return Err((limit, refused)),
        }
    }
    Ok(out)
}

/// Seconds for a `Retry-After` header: whole, at least one.
pub fn retry_after_s(ms: u64) -> u64 {
    ms.div_ceil(1000).max(1)
}

/// The key someone who is not signed in is limited by: an IPv4 address, or an
/// IPv6 address's /64 (one subscriber holds at least that many addresses).
/// An address that does not parse, or none, shares one bucket.
pub fn client_key(address: Option<&str>) -> String {
    use std::net::IpAddr;
    match address.and_then(|a| a.trim().parse::<IpAddr>().ok()) {
        Some(IpAddr::V4(v4)) => v4.to_string(),
        Some(IpAddr::V6(v6)) => match v6.to_ipv4_mapped() {
            Some(v4) => v4.to_string(),
            None => {
                let s = v6.segments();
                format!("{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3])
            }
        },
        None => "unknown".into(),
    }
}

/// What may be stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Quota {
    /// One object.
    pub object: u64,
    /// Everything one repository holds.
    pub repository: u64,
    /// Everything the repositories in one directory hold: a person's own
    /// repositories, as their home directory last heard of them.
    pub identity: u64,
}

impl Default for Quota {
    fn default() -> Self {
        Quota {
            object: 64 * MIB,
            repository: 5 * GIB,
            identity: 20 * GIB,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Over {
    Object { size: u64, max: u64 },
    Repository { used: u64, adding: u64, max: u64 },
}

impl std::fmt::Display for Over {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Over::Object { size, max } => {
                write!(f, "an object of {size} bytes; the largest stored is {max}")
            }
            Over::Repository { used, adding, max } => write!(
                f,
                "{adding} more bytes on {used} stored; the repository holds at most {max}"
            ),
        }
    }
}

impl Quota {
    /// The quota from its configuration (`PAGED_QUOTA_OBJECT_BYTES`,
    /// `PAGED_QUOTA_REPO_BYTES`, `PAGED_QUOTA_IDENTITY_BYTES`): a value that
    /// is not a whole number of bytes leaves the default, never no quota.
    pub fn configured(
        object: Option<&str>,
        repository: Option<&str>,
        identity: Option<&str>,
    ) -> Quota {
        let d = Quota::default();
        let read = |v: Option<&str>, default: u64| {
            v.and_then(|s| s.trim().parse::<u64>().ok())
                .unwrap_or(default)
        };
        Quota {
            object: read(object, d.object),
            repository: read(repository, d.repository),
            identity: read(identity, d.identity),
        }
    }

    pub fn from(env: &Env) -> Quota {
        let var = |k: &str| env.var(k).ok().map(|v| v.to_string());
        Quota::configured(
            var("PAGED_QUOTA_OBJECT_BYTES").as_deref(),
            var("PAGED_QUOTA_REPO_BYTES").as_deref(),
            var("PAGED_QUOTA_IDENTITY_BYTES").as_deref(),
        )
    }

    /// Whether a repository holding `used` bytes takes these new objects:
    /// what it holds afterwards, or the first reason not. Nothing is stored
    /// before every object was admitted.
    pub fn admit(
        &self,
        used: u64,
        incoming: impl IntoIterator<Item = u64>,
    ) -> std::result::Result<u64, Over> {
        let mut adding: u64 = 0;
        for size in incoming {
            if size > self.object {
                return Err(Over::Object {
                    size,
                    max: self.object,
                });
            }
            adding = adding.saturating_add(size);
        }
        // An upload that adds nothing is never refused: a repository over a
        // quota that was lowered still answers a push of what it has.
        if adding == 0 {
            return Ok(used);
        }
        let total = used.saturating_add(adding);
        if total > self.repository {
            return Err(Over::Repository {
                used,
                adding,
                max: self.repository,
            });
        }
        Ok(total)
    }

    /// Whether an identity whose repositories hold `stored` bytes may send
    /// `adding` more.
    pub fn identity_admits(&self, stored: u64, adding: u64) -> bool {
        stored.saturating_add(adding) <= self.identity
    }
}

/// A repository's byte count after an object arrives or goes. It never wraps:
/// a count that drifted is corrected at zero, not at 2^64.
pub fn grown(used: u64, size: u64) -> u64 {
    used.saturating_add(size)
}

pub fn shrunk(used: u64, size: u64) -> u64 {
    used.saturating_sub(size)
}

// ── Storage and calls ───────────────────────────────────────────────────

pub const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS limits (k TEXT PRIMARY KEY,
  level INTEGER NOT NULL, at INTEGER NOT NULL);";

fn key(limit: Limit, who: &str) -> String {
    format!("{}\n{who}", limit.name())
}

fn stored(sql: &SqlStorage, k: &str) -> Option<Bucket> {
    let rows: Vec<Vec<V>> = sql
        .exec(
            "SELECT level, at FROM limits WHERE k = ?",
            vec![V::String(k.into())],
        )
        .ok()?
        .raw()
        .filter_map(|r| r.ok())
        .collect();
    let int = |v: &V| match v {
        V::Integer(i) => Some(*i),
        V::Float(f) => Some(*f as i64),
        _ => None,
    };
    let row = rows.first()?;
    Some(Bucket {
        level: int(&row[0])?.max(0) as u64,
        at: int(&row[1])?,
    })
}

/// Takes `charges` for `who` from the buckets in `sql`, all or none. Runs
/// inside a Durable Object's synchronous section, so it is atomic.
pub fn charge(
    sql: &SqlStorage,
    who: &str,
    charges: &[(Limit, u64)],
    now: i64,
) -> Result<std::result::Result<(), (Limit, Verdict)>> {
    sql.exec(
        "DELETE FROM limits WHERE at < ?",
        vec![V::Integer(now.saturating_sub(HORIZON_MS as i64))],
    )?;
    match take_all(charges, |l| stored(sql, &key(l, who)), now) {
        Ok(buckets) => {
            for (limit, b) in buckets {
                sql.exec(
                    "INSERT OR REPLACE INTO limits (k, level, at) VALUES (?, ?, ?)",
                    vec![
                        V::String(key(limit, who)),
                        V::Integer(b.level.min(i64::MAX as u64) as i64),
                        V::Integer(b.at),
                    ],
                )?;
            }
            Ok(Ok(()))
        }
        Err(refused) => Ok(Err(refused)),
    }
}

/// The charges of a limiter call's body: `[["write", 1], ["bytes", 4096]]`.
/// An unknown limit is an error, not a free pass.
pub fn charges_of(body: &Value) -> Option<Vec<(Limit, u64)>> {
    body["charges"]
        .as_array()?
        .iter()
        .map(|c| Some((Limit::named(c[0].as_str()?)?, c[1].as_u64()?)))
        .collect()
}

fn charges_json(charges: &[(Limit, u64)]) -> Value {
    Value::Array(charges.iter().map(|(l, c)| json!([l.name(), c])).collect())
}

/// A limiter's answer, as the Durable Object gives it.
pub fn answer(verdict: std::result::Result<(), (Limit, Verdict)>) -> Value {
    match verdict {
        Ok(()) => json!({ "ok": true }),
        Err((limit, Verdict::RetryAfterMs(ms))) => {
            json!({ "ok": false, "limit": limit.name(), "retry_after": retry_after_s(ms) })
        }
        Err((limit, _)) => json!({ "ok": false, "limit": limit.name() }),
    }
}

/// The response a refused request gets, or None when the limiter allowed it.
pub fn refusal(answer: &Value) -> Result<Option<Response>> {
    if answer["ok"] == true {
        return Ok(None);
    }
    if answer["quota"] == true {
        return crate::problem::problem(
            413,
            "Storage quota reached",
            "your repositories hold as much as one account may; erase or collect some",
        )
        .map(Some);
    }
    let limit = answer["limit"].as_str().unwrap_or("rate");
    let Some(wait) = answer["retry_after"].as_u64() else {
        return crate::problem::problem(
            413,
            "Too large",
            &format!("more than the `{limit}` limit admits at once"),
        )
        .map(Some);
    };
    let mut r = crate::problem::problem(
        429,
        "Too many requests",
        &format!("the `{limit}` limit is spent; try again in {wait} s"),
    )?;
    r.headers_mut().set("retry-after", &wait.to_string())?;
    Ok(Some(r))
}

/// Whether this deployment limits at all: `PAGED_RATE_LIMITS=off` is for a
/// local server under test, where every request comes from one address.
fn enabled(env: &Env) -> bool {
    !env.var("PAGED_RATE_LIMITS")
        .is_ok_and(|v| v.to_string() == "off")
}

/// Charges a caller who is not signed in, by network address. Some(response)
/// is the refusal to answer with.
pub async fn client(env: &Env, req: &Request, limit: Limit) -> Result<Option<Response>> {
    if !enabled(env) {
        return Ok(None);
    }
    let who = client_key(req.headers().get("cf-connecting-ip")?.as_deref());
    let verdict =
        crate::auth_object::call(env, "limit", "", &who, charges_json(&[(limit, 1)]), 0).await?;
    refusal(&verdict)
}

/// The route of a directory's limiter. The Worker never forwards a client
/// path under `internal/`.
pub const INTERNAL_LIMIT: &str = "internal/limit";

/// Charges a signed-in identity, in its home directory.
pub async fn identity(
    env: &Env,
    principal: &str,
    charges: &[(Limit, u64)],
) -> Result<Option<Response>> {
    if !enabled(env) {
        return Ok(None);
    }
    let headers = worker::Headers::new();
    headers.set(ROUTE_HEADER, INTERNAL_LIMIT)?;
    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(headers)
        .with_body(Some(
            json!({ "charges": charges_json(charges) })
                .to_string()
                .into(),
        ));
    let stub = env
        .durable_object("WORKSPACE")?
        .id_from_name(&format!("home:{principal}"))?
        .get_stub()?;
    let mut resp = stub
        .fetch_with_request(Request::new_with_init("https://workspace/limit", &init)?)
        .await?;
    let verdict: Value = resp.json().await?;
    refusal(&verdict)
}

#[cfg(test)]
mod tests {
    use super::*;

    const T0: i64 = 1_800_000_000_000;
    const PER_SECOND: Rate = Rate {
        capacity: 5,
        refill: 1,
        per_ms: 1000,
    };

    #[test]
    fn a_new_bucket_is_full_and_empties_by_what_is_taken() {
        let mut b = None;
        for left in (0..5).rev() {
            let (next, v) = PER_SECOND.take(b, 1, T0);
            assert_eq!(v, Verdict::Allowed);
            assert_eq!(next.level, left);
            b = Some(next);
        }
        let (kept, v) = PER_SECOND.take(b, 1, T0);
        assert_eq!(v, Verdict::RetryAfterMs(1000));
        // A refusal takes nothing and moves nothing.
        assert_eq!(Some(kept), b);
    }

    #[test]
    fn a_bucket_refills_at_its_rate_and_no_further_than_its_capacity() {
        let empty = Some(Bucket { level: 0, at: T0 });
        assert_eq!(PER_SECOND.refilled(empty, T0 + 999).level, 0);
        assert_eq!(PER_SECOND.refilled(empty, T0 + 1000).level, 1);
        assert_eq!(PER_SECOND.refilled(empty, T0 + 3500).level, 3);
        assert_eq!(PER_SECOND.refilled(empty, T0 + 5000).level, 5);
        assert_eq!(PER_SECOND.refilled(empty, T0 + 3_600_000).level, 5);
        // A stored level above the capacity (a rate that was lowered) is cut.
        let over = Some(Bucket { level: 99, at: T0 });
        assert_eq!(PER_SECOND.refilled(over, T0).level, 5);
    }

    #[test]
    fn reading_often_loses_no_time() {
        // 1 unit per second, read every 400 ms: after 4 s exactly 4 units.
        let mut b = Bucket { level: 0, at: T0 };
        for step in 1..=10 {
            b = PER_SECOND.refilled(Some(b), T0 + step * 400);
        }
        assert_eq!(b.level, 4);
        // And taking in between keeps the remainder too.
        let mut b = Bucket { level: 0, at: T0 };
        let mut allowed = 0;
        for step in 1..=25 {
            let (next, v) = PER_SECOND.take(Some(b), 1, T0 + step * 400);
            b = next;
            allowed += usize::from(v == Verdict::Allowed);
        }
        assert_eq!(allowed, 10);
    }

    #[test]
    fn a_refusal_says_when_the_cost_fits() {
        let b = Some(Bucket { level: 1, at: T0 });
        let (_, v) = PER_SECOND.take(b, 3, T0);
        assert_eq!(v, Verdict::RetryAfterMs(2000));
        // 300 ms already went by towards the next unit.
        let (_, v) = PER_SECOND.take(b, 3, T0 + 300);
        assert_eq!(v, Verdict::RetryAfterMs(1700));
        // Waiting that long is enough.
        let (_, v) = PER_SECOND.take(b, 3, T0 + 2000);
        assert_eq!(v, Verdict::Allowed);
        assert_eq!(retry_after_s(1), 1);
        assert_eq!(retry_after_s(1000), 1);
        assert_eq!(retry_after_s(1001), 2);
    }

    #[test]
    fn a_cost_above_the_capacity_never_fits() {
        assert_eq!(PER_SECOND.take(None, 6, T0).1, Verdict::Never);
        assert_eq!(PER_SECOND.take(None, 5, T0).1, Verdict::Allowed);
        let frozen = Rate {
            capacity: 2,
            refill: 0,
            per_ms: 1000,
        };
        let b = Some(Bucket { level: 0, at: T0 });
        assert_eq!(frozen.take(b, 1, T0 + 1_000_000).1, Verdict::Never);
    }

    #[test]
    fn a_clock_that_goes_backwards_refills_nothing() {
        let b = Some(Bucket { level: 2, at: T0 });
        assert_eq!(PER_SECOND.refilled(b, T0 - 60_000).level, 2);
        assert_eq!(
            PER_SECOND.take(b, 3, T0 - 60_000).1,
            Verdict::RetryAfterMs(1000)
        );
    }

    #[test]
    fn large_buckets_do_not_overflow() {
        let bytes = Limit::Bytes.rate();
        let b = Some(Bucket { level: 0, at: 0 });
        assert_eq!(bytes.refilled(b, i64::MAX).level, bytes.capacity);
        let (_, v) = bytes.take(Some(Bucket { level: 0, at: T0 }), bytes.capacity, T0);
        assert_eq!(v, Verdict::RetryAfterMs(HOUR));
        let huge = Rate {
            capacity: u64::MAX,
            refill: u64::MAX,
            per_ms: u64::MAX,
        };
        assert_eq!(huge.take(None, u64::MAX, T0).1, Verdict::Allowed);
    }

    #[test]
    fn every_rate_refills_within_the_horizon() {
        for l in Limit::ALL {
            let r = l.rate();
            assert!(r.capacity > 0 && r.refill > 0 && r.per_ms > 0, "{l:?}");
            assert!(r.full_after_ms() <= HORIZON_MS, "{l:?}");
            assert_eq!(Limit::named(l.name()), Some(l));
        }
        assert_eq!(Limit::named("nothing"), None);
    }

    #[test]
    fn charges_are_taken_together_or_not_at_all() {
        let none = |_: Limit| None;
        let ok = take_all(&[(Limit::Write, 1), (Limit::Bytes, 4096)], none, T0).unwrap();
        assert_eq!(ok.len(), 2);
        assert_eq!(ok[0].1.level, Limit::Write.rate().capacity - 1);
        assert_eq!(ok[1].1.level, Limit::Bytes.rate().capacity - 4096);

        // The byte bucket is spent: the write is not charged either.
        let spent = |l: Limit| (l == Limit::Bytes).then_some(Bucket { level: 10, at: T0 });
        let refused = take_all(&[(Limit::Write, 1), (Limit::Bytes, 4096)], spent, T0);
        assert!(matches!(
            refused,
            Err((Limit::Bytes, Verdict::RetryAfterMs(_)))
        ));

        // The same limit twice takes twice.
        let twice = take_all(&[(Limit::Mcp, 100), (Limit::Mcp, 100)], none, T0).unwrap();
        assert_eq!(twice.len(), 1);
        assert_eq!(twice[0].1.level, Limit::Mcp.rate().capacity - 200);
        let thrice = take_all(
            &[(Limit::Mcp, 100), (Limit::Mcp, 100), (Limit::Mcp, 100)],
            none,
            T0,
        );
        assert!(thrice.is_err());
    }

    #[test]
    fn a_limiter_call_names_known_limits_only() {
        assert_eq!(
            charges_of(&json!({ "charges": [["write", 1], ["bytes", 7]] })),
            Some(vec![(Limit::Write, 1), (Limit::Bytes, 7)])
        );
        assert_eq!(
            charges_of(&json!({ "charges": charges_json(&[(Limit::Download, 1)]) })),
            Some(vec![(Limit::Download, 1)])
        );
        for bad in [
            json!({}),
            json!({ "charges": "write" }),
            json!({ "charges": [["unlimited", 1]] }),
            json!({ "charges": [["write", -1]] }),
            json!({ "charges": [["write"]] }),
            json!({ "charges": [["write", 1], ["nothing", 1]] }),
        ] {
            assert_eq!(charges_of(&bad), None, "{bad}");
        }
    }

    #[test]
    fn an_answer_carries_the_limit_and_the_wait() {
        assert_eq!(answer(Ok(())), json!({ "ok": true }));
        assert_eq!(
            answer(Err((Limit::Write, Verdict::RetryAfterMs(1500)))),
            json!({ "ok": false, "limit": "write", "retry_after": 2 })
        );
        assert_eq!(
            answer(Err((Limit::Bytes, Verdict::Never))),
            json!({ "ok": false, "limit": "bytes" })
        );
    }

    #[test]
    fn a_network_address_is_one_key_per_subscriber() {
        assert_eq!(client_key(Some("203.0.113.7")), "203.0.113.7");
        assert_eq!(client_key(Some(" 203.0.113.7 ")), "203.0.113.7");
        // A /64 is one key, the next /64 another.
        assert_eq!(
            client_key(Some("2001:db8:1:2:aaaa:bbbb:cccc:dddd")),
            "2001:db8:1:2::/64"
        );
        assert_eq!(
            client_key(Some("2001:db8:1:2::1")),
            client_key(Some("2001:db8:1:2:ffff:ffff:ffff:ffff"))
        );
        assert_ne!(
            client_key(Some("2001:db8:1:2::1")),
            client_key(Some("2001:db8:1:3::1"))
        );
        // An IPv4 address written as IPv6 is that IPv4 address.
        assert_eq!(client_key(Some("::ffff:203.0.113.7")), "203.0.113.7");
        for odd in [
            None,
            Some(""),
            Some("not an address"),
            Some("203.0.113.7, 10.0.0.1"),
        ] {
            assert_eq!(client_key(odd), "unknown");
        }
    }

    #[test]
    fn a_quota_admits_objects_until_the_repository_is_full() {
        let q = Quota {
            object: 100,
            repository: 250,
            identity: 1000,
        };
        assert_eq!(q.admit(0, [100, 100]), Ok(200));
        assert_eq!(q.admit(200, [50]), Ok(250));
        assert_eq!(q.admit(200, []), Ok(200));
        assert_eq!(
            q.admit(200, [51]),
            Err(Over::Repository {
                used: 200,
                adding: 51,
                max: 250
            })
        );
        // One object too large refuses the whole upload, wherever it stands.
        assert_eq!(
            q.admit(0, [1, 101, 1]),
            Err(Over::Object {
                size: 101,
                max: 100
            })
        );
        // A repository already over (a quota that was lowered) takes nothing
        // more, and is not refused an upload that adds nothing.
        assert!(q.admit(300, [1]).is_err());
        assert_eq!(q.admit(300, []), Ok(300));
        assert_eq!(q.admit(300, [0]), Ok(300));
        // No sum wraps.
        let wide = Quota {
            object: u64::MAX,
            repository: u64::MAX,
            identity: u64::MAX,
        };
        assert_eq!(wide.admit(u64::MAX, [u64::MAX, u64::MAX]), Ok(u64::MAX));
        assert!(q.identity_admits(900, 100));
        assert!(!q.identity_admits(900, 101));
        assert!(!q.identity_admits(u64::MAX, u64::MAX));
    }

    #[test]
    fn a_quota_reads_its_configuration_or_keeps_the_default() {
        let d = Quota::default();
        assert_eq!(Quota::configured(None, None, None), d);
        assert_eq!(
            Quota::configured(Some("1024"), Some(" 4096 "), Some("0")),
            Quota {
                object: 1024,
                repository: 4096,
                identity: 0
            }
        );
        // Nothing that fails to parse lifts a quota.
        for bad in ["", "unlimited", "-1", "1e9", "10 MB"] {
            assert_eq!(
                Quota::configured(Some(bad), Some(bad), Some(bad)),
                d,
                "{bad}"
            );
        }
        assert!(d.object <= d.repository && d.repository <= d.identity);
    }

    #[test]
    fn a_byte_count_never_wraps() {
        assert_eq!(grown(10, 5), 15);
        assert_eq!(grown(u64::MAX, 5), u64::MAX);
        assert_eq!(shrunk(10, 4), 6);
        assert_eq!(shrunk(3, 4), 0);
    }
}
