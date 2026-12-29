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

//! The one fetch policy (engine ADR 1361): what paged reads from a URL and
//! writes to one. `paged data apply` fetches the remote images a document's
//! bindings name with it (core ADR 1014, amendment 5, where it began), and a
//! job fetches its inputs and uploads its outputs with it.
//!
//! - **Origins.** An origin is `scheme://host[:port]`, compared exactly
//!   (scheme and host lowercased, the default port the same whether written
//!   or implied). A policy lists the origins it reaches: exact ones, every
//!   subdomain of a domain (`https://*.example.com`), or any https origin
//!   (`*`). Nothing is fetched from an origin the policy does not list, a
//!   redirect included.
//! - **Addresses.** Unless the policy allows private addresses, a host is
//!   reached only when every address it resolves to is a public one: no
//!   loopback, private, link-local, shared, unspecified, multicast,
//!   documentation or reserved address (the cloud metadata address
//!   `169.254.169.254` among them), checked on the addresses the connection
//!   is then made to, so a name cannot resolve to one address for the check
//!   and another for the connection.
//! - **Redirects** are followed for reads only, at most
//!   [`FetchLimits::max_redirects`], each hop checked as the first was.
//! - **Transport.** https for any listed origin; plain http only for the
//!   loopback host. No cookies, no credentials (a URL with user info is
//!   refused), no proxy.
//! - **Limits.** At most [`FetchLimits::max_bytes`] of body and
//!   [`FetchLimits::timeout`] for the whole exchange, redirects included.
//!
//! The policy is compiled into every build; the client only with the
//! `client` feature (default), so a build without it has no network client
//! at all.

use std::fmt;
use std::net::IpAddr;
use std::path::Path;
use std::time::{Duration, Instant};

/// How much and how long one exchange may take.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FetchLimits {
    /// The largest body read (or written).
    pub max_bytes: u64,
    /// The whole exchange, redirects included.
    pub timeout: Duration,
    /// Redirects followed by a read, each to a listed origin.
    pub max_redirects: usize,
}

impl Default for FetchLimits {
    /// What `paged data apply` fetches a picture with: 50 MiB, 30 s, three
    /// redirects.
    fn default() -> Self {
        FetchLimits {
            max_bytes: 50 * 1024 * 1024,
            timeout: Duration::from_secs(30),
            max_redirects: 3,
        }
    }
}

/// `scheme://host:port`, normalised.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Origin {
    scheme: String,
    host: String,
    port: u16,
}

impl Origin {
    fn default_port(scheme: &str) -> u16 {
        if scheme == "https" {
            443
        } else {
            80
        }
    }

    /// An origin as a flag names it (`--allow-origin`): no path, query or
    /// fragment (a lone trailing `/` is accepted).
    pub fn parse_flag(value: &str) -> Result<Self, String> {
        let (origin, rest) = split(value)?;
        if !rest.is_empty() && rest != "/" {
            return Err(format!(
                "{value}: an origin is scheme://host[:port], without a path"
            ));
        }
        Ok(origin)
    }

    /// The origin of `url`.
    pub fn of(url: &str) -> Result<Self, String> {
        split(url).map(|(o, _)| o)
    }

    /// The loopback host, the one host plain http may reach.
    pub fn is_loopback(&self) -> bool {
        matches!(self.host.as_str(), "localhost" | "[::1]")
            || self
                .host
                .parse::<std::net::Ipv4Addr>()
                .is_ok_and(|ip| ip.is_loopback())
    }

    pub fn scheme(&self) -> &str {
        &self.scheme
    }

    pub fn host(&self) -> &str {
        &self.host
    }

    pub fn port(&self) -> u16 {
        self.port
    }
}

impl fmt::Display for Origin {
    /// As a user writes it: the default port left out.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}://{}", self.scheme, self.host)?;
        if self.port != Self::default_port(&self.scheme) {
            write!(f, ":{}", self.port)?;
        }
        Ok(())
    }
}

/// A URL's origin and what follows its authority.
fn split(url: &str) -> Result<(Origin, &str), String> {
    let (scheme, after) = url
        .split_once("://")
        .ok_or_else(|| format!("{url}: not an http or https URL"))?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(format!("{url}: only http and https are fetched"));
    }
    let end = after.find(['/', '?', '#']).unwrap_or(after.len());
    let (authority, rest) = after.split_at(end);
    if authority.contains('@') {
        return Err(format!("{url}: a URL carrying credentials is refused"));
    }
    let (host, port) = if authority.starts_with('[') {
        let close = authority
            .find(']')
            .ok_or_else(|| format!("{url}: an unclosed IPv6 host"))?;
        let (host, tail) = authority.split_at(close + 1);
        match tail {
            "" => (host, None),
            t => match t.strip_prefix(':') {
                Some(p) => (host, Some(p)),
                None => return Err(format!("{url}: not a host[:port]")),
            },
        }
    } else {
        match authority.split_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (authority, None),
        }
    };
    if host.is_empty() {
        return Err(format!("{url}: no host"));
    }
    let port = match port {
        None | Some("") => Origin::default_port(&scheme),
        Some(p) => p
            .parse::<u16>()
            .map_err(|_| format!("{url}: the port {p} is not a number from 0 to 65535"))?,
    };
    let origin = Origin {
        host: host.to_ascii_lowercase(),
        scheme,
        port,
    };
    Ok((origin, rest))
}

/// A redirect's `Location` resolved against the URL that answered it.
fn join(base: &str, location: &str) -> String {
    let absolute = location.find("://").is_some_and(|i| {
        location[..i]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c))
    });
    if absolute {
        return location.to_string();
    }
    let scheme_end = base.find("://").map_or(0, |i| i + 3);
    if let Some(rest) = location.strip_prefix("//") {
        return format!("{}{rest}", &base[..scheme_end]);
    }
    let authority_end = base[scheme_end..]
        .find(['/', '?', '#'])
        .map_or(base.len(), |i| scheme_end + i);
    if location.starts_with('/') {
        return format!("{}{location}", &base[..authority_end]);
    }
    let path = &base[authority_end..];
    let path = &path[..path.find(['?', '#']).unwrap_or(path.len())];
    let dir = &path[..path.rfind('/').map_or(0, |i| i + 1)];
    let dir = if dir.is_empty() { "/" } else { dir };
    format!("{}{dir}{location}", &base[..authority_end])
}

/// One entry of a policy's origin list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OriginRule {
    /// This origin.
    Exact(Origin),
    /// Every subdomain of a domain, with this scheme and port
    /// (`https://*.example.com`).
    Subdomains {
        scheme: String,
        /// `.example.com`.
        suffix: String,
        port: u16,
    },
    /// Any https origin (`*`): what the address rule then lets through.
    AnyHttps,
}

impl OriginRule {
    /// `*`, `https://*.example.com[:port]` or an origin.
    pub fn parse(flag: &str) -> Result<OriginRule, String> {
        let flag = flag.trim();
        if flag == "*" {
            return Ok(OriginRule::AnyHttps);
        }
        if let Some((scheme, rest)) = flag.split_once("://*.") {
            let origin = Origin::parse_flag(&format!("{scheme}://{rest}"))?;
            if origin.host.starts_with('[') || origin.host.parse::<IpAddr>().is_ok() {
                return Err(format!("{flag}: a wildcard names a domain, not an address"));
            }
            return Ok(OriginRule::Subdomains {
                scheme: origin.scheme,
                suffix: format!(".{}", origin.host),
                port: origin.port,
            });
        }
        Origin::parse_flag(flag).map(OriginRule::Exact)
    }

    fn allows(&self, origin: &Origin) -> bool {
        match self {
            OriginRule::Exact(o) => o == origin,
            OriginRule::Subdomains {
                scheme,
                suffix,
                port,
            } => &origin.scheme == scheme && origin.port == *port && origin.host.ends_with(suffix),
            OriginRule::AnyHttps => origin.scheme == "https",
        }
    }
}

impl fmt::Display for OriginRule {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            OriginRule::Exact(o) => o.fmt(f),
            OriginRule::Subdomains {
                scheme,
                suffix,
                port,
            } => {
                write!(f, "{scheme}://*{suffix}")?;
                if *port != Origin::default_port(scheme) {
                    write!(f, ":{port}")?;
                }
                Ok(())
            }
            OriginRule::AnyHttps => f.write_str("*"),
        }
    }
}

/// What one surface may fetch from and upload to (see the module
/// documentation). It travels as JSON to a job's instance.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(try_from = "PolicyWire", into = "PolicyWire")]
pub struct FetchPolicy {
    origins: Vec<OriginRule>,
    /// Whether a host may resolve to a loopback, private or link-local
    /// address.
    pub private_addresses: bool,
    pub limits: FetchLimits,
}

impl Default for FetchPolicy {
    /// Nothing is fetched.
    fn default() -> Self {
        FetchPolicy {
            origins: Vec::new(),
            private_addresses: false,
            limits: FetchLimits::default(),
        }
    }
}

/// A [`FetchPolicy`] as JSON.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PolicyWire {
    origins: Vec<String>,
    private_addresses: bool,
    max_bytes: u64,
    timeout_ms: u64,
    max_redirects: usize,
}

impl From<FetchPolicy> for PolicyWire {
    fn from(p: FetchPolicy) -> PolicyWire {
        PolicyWire {
            origins: p.origins(),
            private_addresses: p.private_addresses,
            max_bytes: p.limits.max_bytes,
            timeout_ms: u64::try_from(p.limits.timeout.as_millis()).unwrap_or(u64::MAX),
            max_redirects: p.limits.max_redirects,
        }
    }
}

impl TryFrom<PolicyWire> for FetchPolicy {
    type Error = String;

    fn try_from(w: PolicyWire) -> Result<FetchPolicy, String> {
        FetchPolicy::new(
            &w.origins,
            w.private_addresses,
            FetchLimits {
                max_bytes: w.max_bytes,
                timeout: Duration::from_millis(w.timeout_ms),
                max_redirects: w.max_redirects,
            },
        )
    }
}

/// Lowers [`FetchLimits::max_bytes`] of `paged data apply` for a run
/// (tests use it to reach the cap without serving 50 MiB). It can only
/// lower the cap, never raise it.
const MAX_BYTES_ENV: &str = "PAGED_FETCH_MAX_BYTES";

impl FetchPolicy {
    /// A policy over `origins` (each as [`OriginRule::parse`] reads it).
    pub fn new(
        origins: &[String],
        private_addresses: bool,
        limits: FetchLimits,
    ) -> Result<Self, String> {
        Ok(FetchPolicy {
            origins: origins
                .iter()
                .map(|o| OriginRule::parse(o))
                .collect::<Result<_, _>>()?,
            private_addresses,
            limits,
        })
    }

    /// `paged data apply --allow-origin` (core ADR 1014, amendment 5): the
    /// origins a run lists, a picture's limits, and no address rule: the
    /// run is its user's own, on their machine, and the origins it lists
    /// are its consent (a loopback server among them).
    pub fn from_flags(flags: &[String]) -> Result<Self, String> {
        let mut limits = FetchLimits::default();
        if let Some(cap) = std::env::var(MAX_BYTES_ENV)
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
        {
            limits.max_bytes = limits.max_bytes.min(cap);
        }
        let origins = flags
            .iter()
            .map(|f| {
                Origin::parse_flag(f)
                    .map(OriginRule::Exact)
                    .map_err(|e| format!("--allow-origin {e}"))
            })
            .collect::<Result<_, _>>()?;
        Ok(FetchPolicy {
            origins,
            private_addresses: true,
            limits,
        })
    }

    /// The listed origins, as a flag spells them.
    pub fn origins(&self) -> Vec<String> {
        self.origins.iter().map(ToString::to_string).collect()
    }

    /// Whether the policy lists `origin`.
    pub fn allows(&self, origin: &Origin) -> bool {
        self.origins.iter().any(|r| r.allows(origin))
    }

    /// Whether `url` may be asked at all: a listed origin over https, or
    /// plain http to the loopback host. The addresses are checked when the
    /// connection is made.
    pub fn check_url(&self, url: &str) -> Result<Origin, FetchError> {
        let origin = Origin::of(url).map_err(|e| FetchError::new(FetchErrorKind::Refused, e))?;
        if !self.allows(&origin) {
            return Err(FetchError::new(
                FetchErrorKind::NotListed,
                format!("the origin {origin} is not listed (allow it with --allow-origin); nothing was fetched from it"),
            ));
        }
        if origin.scheme == "http" && !origin.is_loopback() {
            return Err(FetchError::new(
                FetchErrorKind::Refused,
                format!("{origin}: plain http is refused except for localhost; use https"),
            ));
        }
        Ok(origin)
    }
}

/// Why an address is not a public one, or `None` for a public address.
pub fn non_public(ip: IpAddr) -> Option<&'static str> {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _] = v4.octets();
            if v4.is_loopback() {
                Some("loopback")
            } else if v4.is_private() {
                Some("private")
            } else if v4.is_link_local() {
                Some("link-local")
            } else if v4.is_unspecified() || a == 0 {
                Some("unspecified")
            } else if v4.is_broadcast() || v4.is_multicast() {
                Some("multicast or broadcast")
            } else if a == 100 && (64..128).contains(&b) {
                Some("shared (carrier-grade NAT)")
            } else if (a, b, c) == (192, 0, 0) {
                Some("reserved (IETF protocol assignments)")
            } else if (a, b, c) == (192, 0, 2)
                || (a, b, c) == (198, 51, 100)
                || (a, b, c) == (203, 0, 113)
            {
                Some("documentation")
            } else if a == 198 && (b == 18 || b == 19) {
                Some("benchmarking")
            } else if a >= 240 {
                Some("reserved")
            } else {
                None
            }
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return non_public(IpAddr::V4(v4));
            }
            let s = v6.segments();
            if v6.is_loopback() {
                Some("loopback")
            } else if v6.is_unspecified() {
                Some("unspecified")
            } else if v6.is_multicast() {
                Some("multicast")
            } else if s[0] & 0xfe00 == 0xfc00 {
                Some("private (unique local)")
            } else if s[0] & 0xffc0 == 0xfe80 {
                Some("link-local")
            } else if s[0] & 0xffc0 == 0xfec0 {
                Some("site-local")
            } else if s[0] == 0x2001 && s[1] == 0x0db8 {
                Some("documentation")
            } else if s[0] == 0x0064 && s[1] == 0xff9b && s[2..6] == [0, 0, 0, 0] {
                // NAT64: the IPv4 address it carries decides.
                let v4 = std::net::Ipv4Addr::new(
                    (s[6] >> 8) as u8,
                    s[6] as u8,
                    (s[7] >> 8) as u8,
                    s[7] as u8,
                );
                non_public(IpAddr::V4(v4))
            } else if s[0] == 0x0064 && s[1] == 0xff9b {
                // Engine ADR 1366: a network's own translator (64:ff9b:1::/48).
                Some("local-use NAT64")
            } else if s[0] == 0x2002 {
                // 6to4 carries an IPv4 address a relay reaches (RFC 7526
                // retired it): which one is the relay's to say.
                Some("6to4")
            } else if s[0] == 0x2001 && s[1] == 0x0000 {
                Some("Teredo")
            } else if s[0] == 0x2001 && s[1] == 0x0002 && s[2] == 0 {
                Some("benchmarking")
            } else if s[0] == 0x0100 && s[1..4] == [0, 0, 0] {
                Some("discard-only")
            } else if s[0..6] == [0, 0, 0, 0, 0, 0] {
                Some("reserved (IPv4-compatible)")
            } else {
                None
            }
        }
    }
}

/// What kind of failure an exchange came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchErrorKind {
    /// The URL's origin (or a redirect's) is not listed: nothing was asked.
    NotListed,
    /// Refused by the policy: a scheme, credentials, plain http, an
    /// address that is not public.
    Refused,
    /// Larger than the limit.
    TooLarge,
    /// Past the time limit.
    TimedOut,
    /// The server answered with an error status, or the exchange failed.
    Failed,
    /// This build has no network client.
    NoClient,
}

impl FetchErrorKind {
    /// The kind as a job's error code spells it.
    pub fn code(self) -> &'static str {
        match self {
            FetchErrorKind::NotListed => "origin-not-allowed",
            FetchErrorKind::Refused => "address-refused",
            FetchErrorKind::TooLarge => "too-large",
            FetchErrorKind::TimedOut => "timed-out",
            FetchErrorKind::Failed => "transfer-failed",
            FetchErrorKind::NoClient => "no-client",
        }
    }
}

/// Why an exchange did not happen or did not finish.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchError {
    pub kind: FetchErrorKind,
    pub message: String,
}

impl FetchError {
    /// An error of `kind`; every URL in `message` is shown without its
    /// query ([`redact_urls`]).
    pub fn new(kind: FetchErrorKind, message: impl Into<String>) -> FetchError {
        FetchError {
            kind,
            message: redact_urls(&message.into()),
        }
    }
}

/// `text` with every `http:` or `https:` URL in it cut before its query
/// and fragment (engine ADR 1366): a presigned URL's signature, a token in
/// a query, is a secret, and an error reaches the job's status, which any
/// caller with a key reads, and the logs.
pub fn redact_urls(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = ["http://", "https://"]
        .iter()
        .filter_map(|s| rest.find(s))
        .min()
    {
        out.push_str(&rest[..at]);
        let url = &rest[at..];
        let end = url
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '`'))
            .unwrap_or(url.len());
        let (token, after) = url.split_at(end);
        match token.find(['?', '#']) {
            Some(cut) => {
                out.push_str(&token[..cut]);
                out.push_str("?…");
                // The colon a message puts after the URL stays.
                if token.ends_with(':') {
                    out.push(':');
                }
            }
            None => out.push_str(token),
        }
        rest = after;
    }
    out.push_str(rest);
    out
}

impl fmt::Display for FetchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for FetchError {}

/// What a fetch into memory came to (`paged data apply`'s pictures).
#[derive(Debug)]
pub enum Fetched {
    /// The body, at most the cap.
    Bytes(Vec<u8>),
    /// The URL's origin is not listed: nothing was fetched.
    NotListed(Origin),
    /// This binary has no network client (built without `client`).
    NoClient,
    /// Refused or failed, with the reason.
    Failed(String),
}

/// GET `url` under `policy` into memory.
pub fn fetch(policy: &FetchPolicy, url: &str) -> Fetched {
    let mut body = Vec::new();
    match get(policy, url, &mut body) {
        Ok(_) => Fetched::Bytes(body),
        Err(e) => match e.kind {
            FetchErrorKind::NotListed => match Origin::of(url) {
                Ok(origin) if !policy.allows(&origin) => Fetched::NotListed(origin),
                _ => Fetched::Failed(e.message),
            },
            FetchErrorKind::NoClient => Fetched::NoClient,
            _ => Fetched::Failed(e.message),
        },
    }
}

/// A data apply's remote pictures (core ADR 1014, amendment 5) through the
/// one policy.
impl paged_host::data::Fetch for FetchPolicy {
    fn fetch(&self, uri: &str) -> paged_host::data::Fetched {
        use paged_host::data::Fetched as Host;
        match fetch(self, uri) {
            Fetched::Bytes(b) => Host::Bytes(b),
            Fetched::NotListed(origin) => Host::NotListed(origin.to_string()),
            Fetched::NoClient => Host::NoClient,
            Fetched::Failed(why) => Host::Failed(why),
        }
    }
}

/// The fetch of a host whose operator lists the origins (`paged mcp
/// --allow-origin`, `paged session --allow-origin`): a run's consent
/// (`allowOrigins`) is granted for those only, and refused by name for any
/// other.
pub fn within(operator: FetchPolicy) -> paged_host::data::FetchFactory {
    std::sync::Arc::new(move |asked: &[String]| {
        let mut run = operator.clone();
        run.origins.clear();
        for flag in asked {
            let origin = Origin::parse_flag(flag)?;
            if !operator.allows(&origin) {
                return Err(format!(
                    "the origin {origin} is not one this host was started with (--allow-origin)"
                ));
            }
            run.origins.push(OriginRule::Exact(origin));
        }
        Ok(Box::new(run) as Box<dyn paged_host::data::Fetch>)
    })
}

/// GET `url` under `policy` into the file `to` (made or replaced).
/// Answers the bytes written; a failure leaves no file.
pub fn fetch_to_file(policy: &FetchPolicy, url: &str, to: &Path) -> Result<u64, FetchError> {
    let io = |e: std::io::Error| {
        FetchError::new(FetchErrorKind::Failed, format!("{}: {e}", to.display()))
    };
    let mut file = std::fs::File::create(to).map_err(io)?;
    let out = get(policy, url, &mut file);
    if out.is_err() {
        drop(file);
        let _ = std::fs::remove_file(to);
    }
    out
}

/// GET `url` under `policy`, its body into `sink`: every hop's origin
/// listed, http only for the loopback host, the addresses checked, at most
/// the limits.
pub fn get(
    policy: &FetchPolicy,
    url: &str,
    sink: &mut dyn std::io::Write,
) -> Result<u64, FetchError> {
    policy.check_url(url)?;
    if !client::AVAILABLE {
        return Err(FetchError::new(
            FetchErrorKind::NoClient,
            "this build has no network client",
        ));
    }
    let limits = policy.limits;
    let deadline = Instant::now() + limits.timeout;
    let mut current = url.to_string();
    for hop in 0..=limits.max_redirects {
        if hop > 0 {
            policy.check_url(&current).map_err(|e| {
                FetchError::new(e.kind, format!("redirected to {current}: {}", e.message))
            })?;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(timed_out(limits.timeout));
        }
        match client::get(policy, &current, left, limits.max_bytes, sink)? {
            client::Hop::Body(n) => return Ok(n),
            client::Hop::Redirect(location) if hop < limits.max_redirects => {
                current = join(&current, &location);
            }
            client::Hop::Redirect(_) => break,
            client::Hop::Status(code) => {
                return Err(FetchError::new(
                    FetchErrorKind::Failed,
                    format!("{current}: the server answered HTTP {code}"),
                ))
            }
        }
    }
    Err(FetchError::new(
        FetchErrorKind::Failed,
        format!("more than {} redirects", limits.max_redirects),
    ))
}

/// PUT the file `from` to `url` (a presigned upload URL) under `policy`:
/// the origin listed, http only for the loopback host, the addresses
/// checked, at most the limits; a redirect is not followed.
pub fn put_file(
    policy: &FetchPolicy,
    url: &str,
    from: &Path,
    content_type: &str,
) -> Result<(), FetchError> {
    policy.check_url(url)?;
    if !client::AVAILABLE {
        return Err(FetchError::new(
            FetchErrorKind::NoClient,
            "this build has no network client",
        ));
    }
    let size = std::fs::metadata(from)
        .map_err(|e| FetchError::new(FetchErrorKind::Failed, format!("{}: {e}", from.display())))?
        .len();
    if size > policy.limits.max_bytes {
        return Err(FetchError::new(
            FetchErrorKind::TooLarge,
            format!(
                "{} is {size} bytes, more than the {}-byte limit",
                from.display(),
                policy.limits.max_bytes
            ),
        ));
    }
    client::put(policy, url, policy.limits.timeout, from, content_type)
}

fn timed_out(limit: Duration) -> FetchError {
    FetchError::new(
        FetchErrorKind::TimedOut,
        format!("timed out after {} s", limit.as_secs_f64()),
    )
}

#[cfg(feature = "client")]
pub use client::server_agent;

#[cfg(feature = "client")]
mod client {
    use std::io::Write;
    use std::net::SocketAddr;
    use std::path::Path;
    use std::sync::Arc;
    use std::time::Duration;

    use ureq::config::Config;
    use ureq::http::Uri;
    use ureq::tls::{Certificate, RootCerts, TlsConfig, TlsProvider};
    use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
    use ureq::unversioned::transport::{DefaultConnector, NextTimeout};

    use super::{non_public, timed_out, FetchError, FetchErrorKind, FetchPolicy};

    pub const AVAILABLE: bool = true;

    pub enum Hop {
        /// The body was written whole: its size.
        Body(u64),
        Redirect(String),
        Status(u16),
    }

    /// The system's resolver, and the address rule on what it answers: the
    /// connection is made to the addresses checked here, never to a second
    /// lookup's.
    #[derive(Debug)]
    struct Checked {
        private_addresses: bool,
    }

    impl Resolver for Checked {
        fn resolve(
            &self,
            uri: &Uri,
            config: &Config,
            timeout: NextTimeout,
        ) -> Result<ResolvedSocketAddrs, ureq::Error> {
            let addrs = DefaultResolver::default().resolve(uri, config, timeout)?;
            if !self.private_addresses {
                let host = uri.host().unwrap_or_default();
                if let Some((addr, why)) = addrs
                    .iter()
                    .find_map(|a: &SocketAddr| non_public(a.ip()).map(|why| (a, why)))
                {
                    return Err(ureq::Error::Io(std::io::Error::new(
                        std::io::ErrorKind::PermissionDenied,
                        format!(
                            "{host} resolves to {}, a {why} address: refused (the server does not reach private addresses)",
                            addr.ip()
                        ),
                    )));
                }
            }
            Ok(addrs)
        }
    }

    /// The platform's trust store (the system keychain, the OS bundle, or
    /// `SSL_CERT_FILE` / `SSL_CERT_DIR`): the roots a browser on the same
    /// machine trusts, without a bundled root set to go stale.
    fn roots() -> Result<Vec<Certificate<'static>>, String> {
        let found = rustls_native_certs::load_native_certs();
        let roots: Vec<_> = found
            .certs
            .iter()
            .map(|der| Certificate::from_der(der.as_ref()).to_owned())
            .collect();
        if roots.is_empty() {
            return Err(format!(
                "no root certificates in the platform's trust store ({} errors)",
                found.errors.len()
            ));
        }
        Ok(roots)
    }

    /// The `ring` provider (core ADR 1014, amendment 5). rustls 0.23.48 deprecates
    /// it for having no post-quantum key exchange; aws-lc-rs, which has
    /// one, needs cmake and a larger C toolchain.
    #[allow(deprecated)]
    fn ring_provider() -> rustls::crypto::CryptoProvider {
        rustls::crypto::ring::default_provider()
    }

    /// rustls on `ring` with the platform's roots (none for plain http,
    /// which needs no trust store).
    fn tls_config(url: &str) -> Result<TlsConfig, String> {
        let roots = if url
            .get(..8)
            .is_some_and(|s| s.eq_ignore_ascii_case("https://"))
        {
            roots()?
        } else {
            Vec::new()
        };
        Ok(TlsConfig::builder()
            .provider(TlsProvider::Rustls)
            .root_certs(RootCerts::Specific(Arc::new(roots)))
            .unversioned_rustls_crypto_provider(Arc::new(ring_provider()))
            .build())
    }

    /// The agent a client command reaches the server `base` with, which the
    /// person named: no policy, and an error status is an answer to read.
    pub fn server_agent(base: &str, timeout: Duration) -> Result<ureq::Agent, String> {
        let config = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .user_agent(format!("paged/{}", env!("CARGO_PKG_VERSION")))
            .timeout_global(Some(timeout))
            .tls_config(tls_config(base)?)
            .build();
        Ok(ureq::Agent::new_with_config(config))
    }

    fn agent(
        policy: &FetchPolicy,
        url: &str,
        timeout: Duration,
    ) -> Result<ureq::Agent, FetchError> {
        let tls = tls_config(url).map_err(|e| FetchError::new(FetchErrorKind::Failed, e))?;
        let config = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .max_redirects_will_error(false)
            // Explicitly none: ureq would otherwise read the *_PROXY
            // variables, and a proxy is a host the policy did not list.
            .proxy(None)
            .user_agent(format!("paged/{}", env!("CARGO_PKG_VERSION")))
            .timeout_global(Some(timeout))
            .tls_config(tls)
            .build();
        Ok(ureq::Agent::with_parts(
            config,
            DefaultConnector::default(),
            Checked {
                private_addresses: policy.private_addresses,
            },
        ))
    }

    /// One request, no redirect followed: the caller checks each hop's
    /// origin before it is asked.
    pub fn get(
        policy: &FetchPolicy,
        url: &str,
        timeout: Duration,
        cap: u64,
        sink: &mut dyn Write,
    ) -> Result<Hop, FetchError> {
        let agent = agent(policy, url, timeout)?;
        let mut response = agent
            .get(url)
            .call()
            .map_err(|e| describe(e, url, timeout, cap))?;
        let status = response.status().as_u16();
        if (300..400).contains(&status) {
            return Ok(
                match response
                    .headers()
                    .get("location")
                    .and_then(|v| v.to_str().ok())
                {
                    Some(location) => Hop::Redirect(location.to_string()),
                    None => Hop::Status(status),
                },
            );
        }
        if !(200..300).contains(&status) {
            return Ok(Hop::Status(status));
        }
        let mut reader = response.body_mut().with_config().limit(cap).reader();
        let n = std::io::copy(&mut reader, sink).map_err(|e| {
            // The reader reports the cap and the deadline as I/O errors
            // carrying ureq's own.
            let text = e.to_string();
            match e
                .into_inner()
                .and_then(|inner| inner.downcast::<ureq::Error>().ok())
            {
                Some(inner) => describe(*inner, url, timeout, cap),
                None => FetchError::new(FetchErrorKind::Failed, format!("{url}: {text}")),
            }
        })?;
        Ok(Hop::Body(n))
    }

    /// PUT the file `from` to `url` with its length (ureq sends a file's
    /// size as `content-length`): a presigned upload takes no chunked body.
    pub fn put(
        policy: &FetchPolicy,
        url: &str,
        timeout: Duration,
        from: &Path,
        content_type: &str,
    ) -> Result<(), FetchError> {
        let agent = agent(policy, url, timeout)?;
        let file = std::fs::File::open(from).map_err(|e| {
            FetchError::new(FetchErrorKind::Failed, format!("{}: {e}", from.display()))
        })?;
        let response = agent
            .put(url)
            .header("content-type", content_type)
            .send(file)
            .map_err(|e| describe(e, url, timeout, policy.limits.max_bytes))?;
        let status = response.status().as_u16();
        if (200..300).contains(&status) {
            Ok(())
        } else {
            Err(FetchError::new(
                FetchErrorKind::Failed,
                format!("{url}: the upload was answered HTTP {status}"),
            ))
        }
    }

    fn describe(e: ureq::Error, url: &str, timeout: Duration, cap: u64) -> FetchError {
        match e {
            ureq::Error::BodyExceedsLimit(_) => FetchError::new(
                FetchErrorKind::TooLarge,
                format!("{url}: the body is larger than the {cap}-byte cap; aborted"),
            ),
            ureq::Error::Timeout(_) => timed_out(timeout),
            ureq::Error::Io(io) if io.kind() == std::io::ErrorKind::PermissionDenied => {
                FetchError::new(FetchErrorKind::Refused, io.to_string())
            }
            ureq::Error::Io(io) if io.kind() == std::io::ErrorKind::TimedOut => timed_out(timeout),
            e => FetchError::new(FetchErrorKind::Failed, format!("{url}: {e}")),
        }
    }
}

#[cfg(not(feature = "client"))]
mod client {
    use std::io::Write;
    use std::path::Path;
    use std::time::Duration;

    use super::{FetchError, FetchErrorKind, FetchPolicy};

    pub const AVAILABLE: bool = false;

    #[allow(dead_code)] // the shape `get` matches; never built without a client
    pub enum Hop {
        Body(u64),
        Redirect(String),
        Status(u16),
    }

    pub fn get(
        _: &FetchPolicy,
        _: &str,
        _: Duration,
        _: u64,
        _: &mut dyn Write,
    ) -> Result<Hop, FetchError> {
        Err(FetchError::new(
            FetchErrorKind::NoClient,
            "this build has no network client",
        ))
    }

    pub fn put(_: &FetchPolicy, _: &str, _: Duration, _: &Path, _: &str) -> Result<(), FetchError> {
        Err(FetchError::new(
            FetchErrorKind::NoClient,
            "this build has no network client",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins_compare_after_normalising() {
        let a = Origin::parse_flag("HTTPS://Example.COM").unwrap();
        let b = Origin::parse_flag("https://example.com:443/").unwrap();
        assert_eq!(a, b);
        assert_eq!(a.to_string(), "https://example.com");
        assert_ne!(a, Origin::parse_flag("http://example.com").unwrap());
        assert_ne!(a, Origin::parse_flag("https://example.com:8443").unwrap());
        let v6 = Origin::parse_flag("http://[::1]:8080").unwrap();
        assert!(v6.is_loopback());
        assert_eq!(v6.to_string(), "http://[::1]:8080");
        assert!(Origin::parse_flag("https://example.com/images").is_err());
        assert!(Origin::parse_flag("ftp://example.com").is_err());
        assert!(Origin::parse_flag("https://user:pw@example.com").is_err());
    }

    #[test]
    fn origin_rules_list_exact_subdomain_and_any_https() {
        let policy = FetchPolicy::new(
            &[
                "https://cdn.example".into(),
                "https://*.bucket.example".into(),
            ],
            false,
            FetchLimits::default(),
        )
        .unwrap();
        let o = |u: &str| Origin::of(u).unwrap();
        assert!(policy.allows(&o("https://cdn.example/a.png")));
        assert!(policy.allows(&o("https://eu.bucket.example/k?sig=1")));
        assert!(!policy.allows(&o("https://bucket.example/k")));
        assert!(!policy.allows(&o("http://eu.bucket.example/k")));
        assert!(!policy.allows(&o("https://evilbucket.example/k")));
        let any = FetchPolicy::new(&["*".into()], false, FetchLimits::default()).unwrap();
        assert!(any.allows(&o("https://anything.example")));
        assert!(!any.allows(&o("http://anything.example")));
        assert_eq!(
            policy.origins(),
            ["https://cdn.example", "https://*.bucket.example"]
        );
        assert!(OriginRule::parse("https://*.10.0.0.1").is_err());
    }

    #[test]
    fn a_location_resolves_against_the_url_that_answered() {
        let base = "http://127.0.0.1:9/a/b.png?x=1";
        assert_eq!(
            join(base, "https://cdn.example/c.png"),
            "https://cdn.example/c.png"
        );
        assert_eq!(
            join(base, "//cdn.example/c.png"),
            "http://cdn.example/c.png"
        );
        assert_eq!(join(base, "/c.png"), "http://127.0.0.1:9/c.png");
        assert_eq!(join(base, "c.png"), "http://127.0.0.1:9/a/c.png");
        assert_eq!(join("http://h", "c.png"), "http://h/c.png");
    }

    #[test]
    fn an_unlisted_origin_is_never_asked() {
        let policy = FetchPolicy::from_flags(&["https://example.com".into()]).unwrap();
        assert!(matches!(
            fetch(&policy, "https://example.org/a.png"),
            Fetched::NotListed(o) if o.to_string() == "https://example.org"
        ));
    }

    #[test]
    fn plain_http_reaches_only_the_loopback_host() {
        let policy = FetchPolicy::from_flags(&["http://example.com".into()]).unwrap();
        match fetch(&policy, "http://example.com/a.png") {
            Fetched::Failed(m) => assert!(
                m.contains("plain http is refused except for localhost"),
                "{m}"
            ),
            other => panic!("{other:?}"),
        }
    }

    /// Engine ADR 1366: a presigned URL's query is a secret; no error
    /// carries it.
    #[test]
    fn an_error_shows_a_url_without_its_query() {
        let e = FetchError::new(
            FetchErrorKind::Failed,
            "https://bucket.example.com/out/a.pdf?X-Amz-Signature=abc&X-Amz-Credential=k: \
             the upload was answered HTTP 403",
        );
        assert_eq!(
            e.message,
            "https://bucket.example.com/out/a.pdf?…: the upload was answered HTTP 403"
        );
        assert_eq!(
            redact_urls("fetching \"http://h/x?token=t#f\" and https://h/y failed"),
            "fetching \"http://h/x?…\" and https://h/y failed"
        );
        assert_eq!(redact_urls("no url here"), "no url here");
    }

    #[test]
    fn addresses_that_are_not_public_are_named() {
        let cases = [
            ("127.0.0.1", Some("loopback")),
            ("10.1.2.3", Some("private")),
            ("172.16.0.1", Some("private")),
            ("192.168.1.1", Some("private")),
            ("169.254.169.254", Some("link-local")),
            ("0.0.0.0", Some("unspecified")),
            ("100.64.0.1", Some("shared (carrier-grade NAT)")),
            ("224.0.0.1", Some("multicast or broadcast")),
            ("198.18.0.1", Some("benchmarking")),
            ("240.0.0.1", Some("reserved")),
            ("::1", Some("loopback")),
            ("::", Some("unspecified")),
            ("fd00::1", Some("private (unique local)")),
            ("fe80::1", Some("link-local")),
            ("::ffff:127.0.0.1", Some("loopback")),
            ("::ffff:169.254.169.254", Some("link-local")),
            ("64:ff9b::a00:1", Some("private")),
            ("2001:db8::1", Some("documentation")),
            // Engine ADR 1366: the tunnels and translators that carry an
            // IPv4 address the check would not see.
            ("2002:7f00:1::1", Some("6to4")),
            ("2002:5db8:d70e::1", Some("6to4")),
            ("2001:0:4136:e378::1", Some("Teredo")),
            ("64:ff9b:1::a00:1", Some("local-use NAT64")),
            ("64:ff9b::5db8:d70e", None),
            ("2001:2::1", Some("benchmarking")),
            ("100::1", Some("discard-only")),
            ("93.184.215.14", None),
            ("2606:4700::1111", None),
        ];
        for (ip, want) in cases {
            assert_eq!(non_public(ip.parse().unwrap()), want, "{ip}");
        }
    }

    /// A host's operator lists the origins; a run is granted those it asks
    /// for among them, and nothing it does not ask for.
    #[test]
    fn a_run_is_granted_what_its_operator_lists() {
        let operator = FetchPolicy::new(
            &["https://*.example.com".into(), "https://img.test".into()],
            false,
            FetchLimits::default(),
        )
        .unwrap();
        let text = serde_json::to_string(&operator).unwrap();
        assert_eq!(
            serde_json::from_str::<FetchPolicy>(&text).unwrap(),
            operator,
            "the policy a job's instance gets is the server's"
        );
        let grant = within(operator);
        assert!(grant(&["https://img.test".into()]).is_ok());
        assert!(grant(&["https://a.example.com".into()]).is_ok());
        let refused = grant(&["https://other.test".into()]).err().unwrap();
        assert!(refused.contains("https://other.test"), "{refused}");
        assert!(grant(&["*".into()]).is_err(), "a run names its origins");
        let none = grant(&[]).unwrap();
        assert!(matches!(
            none.fetch("https://img.test/a.png"),
            paged_host::data::Fetched::NotListed(_)
        ));
    }
}
