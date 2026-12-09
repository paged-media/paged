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

//! Keys and secrets, the one implementation every server of paged uses
//! (engine ADR 1366): the keys a service lets callers in with (the job
//! API's, ADR 1362; the admin endpoint's), the comparison of a secret in
//! constant time, random tokens, and whether an address is loopback.
//!
//! A key is kept as its SHA-256 digest and compared digest to digest, so
//! the comparison takes the same time whatever the key's length and
//! wherever the first difference lies.

use std::net::{IpAddr, ToSocketAddrs};
use std::path::Path;

use ring::digest::{digest, SHA256};
use ring::rand::{SecureRandom, SystemRandom};

use crate::Request;

/// A set of keys: who may call a service.
#[derive(Clone, Default)]
pub struct Keys {
    digests: Vec<[u8; 32]>,
}

impl std::fmt::Debug for Keys {
    // Never the keys, nor their digests.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Keys({} configured)", self.digests.len())
    }
}

/// Why a request is not let in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthError {
    /// It carries no key.
    Missing,
    /// It carries a key that is not one of the operator's.
    Unknown,
}

impl std::fmt::Display for AuthError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            AuthError::Missing => {
                "an API key is required: send `Authorization: Bearer <key>` or `x-api-key: <key>`"
            }
            AuthError::Unknown => "the API key is not one of this server's",
        })
    }
}

fn sha256(bytes: &[u8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    out.copy_from_slice(digest(&SHA256, bytes).as_ref());
    out
}

fn same_digest(a: &[u8; 32], b: &[u8; 32]) -> bool {
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Whether two secrets are equal, in time that tells nothing of either:
/// not their lengths, not where they first differ.
pub fn same_secret(a: &[u8], b: &[u8]) -> bool {
    same_digest(&sha256(a), &sha256(b))
}

/// `bytes` random bytes from the operating system, as lower-case hex.
pub fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    // The system's generator fails only where nothing would run.
    SystemRandom::new()
        .fill(&mut buf)
        .expect("the operating system's random source");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// Whether a listener's address is loopback only: `localhost`, an IP
/// literal (bracketed or not) on loopback, or a name that resolves to
/// loopback addresses alone. An unspecified address (`0.0.0.0`, `::`) is
/// every interface, not loopback.
pub fn is_loopback(bind: &str) -> bool {
    let bare = bind.trim().trim_matches(['[', ']']);
    if bare.eq_ignore_ascii_case("localhost") {
        return true;
    }
    if let Ok(ip) = bare.parse::<IpAddr>() {
        return ip.is_loopback();
    }
    match (bare, 0u16).to_socket_addrs() {
        Ok(addrs) => {
            let addrs: Vec<_> = addrs.collect();
            !addrs.is_empty() && addrs.iter().all(|a| a.ip().is_loopback())
        }
        Err(_) => false,
    }
}

impl Keys {
    /// No keys: every caller is let in (a loopback development server).
    pub fn open() -> Keys {
        Keys::default()
    }

    /// These keys, each at least 16 characters (blank ones are skipped).
    pub fn with_keys(keys: impl IntoIterator<Item = String>) -> Result<Keys, String> {
        let keys: Vec<String> = keys
            .into_iter()
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty())
            .collect();
        if let Some(short) = keys.iter().find(|k| k.len() < 16) {
            return Err(format!(
                "a key has at least 16 characters; one has {}",
                short.len()
            ));
        }
        Ok(Keys {
            digests: keys.iter().map(|k| sha256(k.as_bytes())).collect(),
        })
    }

    /// Keys from a file, one a line; blank lines and lines starting with
    /// `#` are skipped.
    pub fn from_file(path: &Path) -> Result<Keys, String> {
        let text = std::fs::read_to_string(path)
            .map_err(|e| format!("the key file {}: {e}", path.display()))?;
        let keys: Vec<String> = text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .map(str::to_string)
            .collect();
        if keys.is_empty() {
            return Err(format!("the key file {} holds no key", path.display()));
        }
        Keys::with_keys(keys)
    }

    /// The keys of a file when one is named, else of the comma-separated
    /// environment variable `env` when it is set, else none.
    pub fn from_file_or_env(file: Option<&Path>, env: &str) -> Result<Keys, String> {
        if let Some(file) = file {
            return Keys::from_file(file);
        }
        match std::env::var(env) {
            Ok(v) if !v.trim().is_empty() => {
                Keys::with_keys(v.split(',').map(str::to_string)).map_err(|e| format!("{env}: {e}"))
            }
            _ => Ok(Keys::open()),
        }
    }

    /// Whether any key is configured.
    pub fn required(&self) -> bool {
        !self.digests.is_empty()
    }

    /// Check a listener's exposure: without keys, `what` may only listen
    /// on a loopback address; `how` says how keys are given.
    pub fn check_exposure(&self, bind: &str, what: &str, how: &str) -> Result<(), String> {
        if self.required() || is_loopback(bind) {
            Ok(())
        } else {
            Err(format!(
                "{what} on {bind} needs keys ({how}): only a server on a loopback \
                 address may answer without them"
            ))
        }
    }

    /// Whether `key` is one of these keys (every key is compared).
    pub fn knows(&self, key: &[u8]) -> bool {
        let d = sha256(key);
        self.digests
            .iter()
            .fold(false, |hit, k| hit | same_digest(k, &d))
    }

    /// Let `request` in, or say why not. `Authorization: Bearer <key>` or
    /// `x-api-key: <key>` carries the key; when both do, one of them must
    /// be a configured key.
    pub fn check(&self, request: &Request) -> Result<(), AuthError> {
        if !self.required() {
            return Ok(());
        }
        let candidates: Vec<&str> = [
            request.header("authorization").and_then(|v| {
                let (scheme, token) = v.trim().split_once(' ')?;
                scheme
                    .eq_ignore_ascii_case("bearer")
                    .then_some(token.trim())
            }),
            request.header("x-api-key").map(str::trim),
        ]
        .into_iter()
        .flatten()
        .filter(|k| !k.is_empty())
        .collect();
        if candidates.is_empty() {
            return Err(AuthError::Missing);
        }
        if candidates
            .iter()
            .fold(false, |hit, c| hit | self.knows(c.as_bytes()))
        {
            Ok(())
        } else {
            Err(AuthError::Unknown)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(headers: &[(&str, &str)]) -> Request {
        let mut r = Request::new("GET", "/jobs");
        r.headers = headers
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        r
    }

    #[test]
    fn a_key_is_read_from_either_header() {
        let keys = Keys::with_keys(["test-key-0123456789".to_string()]).unwrap();
        assert_eq!(keys.check(&with(&[])), Err(AuthError::Missing));
        assert_eq!(
            keys.check(&with(&[("authorization", "Bearer test-key-0123456789")])),
            Ok(())
        );
        assert_eq!(
            keys.check(&with(&[("authorization", "bearer  test-key-0123456789 ")])),
            Ok(())
        );
        assert_eq!(
            keys.check(&with(&[("x-api-key", "test-key-0123456789")])),
            Ok(())
        );
        assert_eq!(
            keys.check(&with(&[
                ("authorization", "Bearer some-other-token-value"),
                ("x-api-key", "test-key-0123456789")
            ])),
            Ok(())
        );
        assert_eq!(
            keys.check(&with(&[("authorization", "Bearer wrong-key-0123456789")])),
            Err(AuthError::Unknown)
        );
        // A prefix of the key, or the key with more after it, is another key.
        assert_eq!(
            keys.check(&with(&[("x-api-key", "test-key-012345678")])),
            Err(AuthError::Unknown)
        );
        assert_eq!(
            keys.check(&with(&[("x-api-key", "test-key-01234567890")])),
            Err(AuthError::Unknown)
        );
        assert_eq!(
            keys.check(&with(&[("authorization", "Basic dGVzdA==")])),
            Err(AuthError::Missing)
        );
        assert!(Keys::open().check(&with(&[])).is_ok());
        assert!(Keys::with_keys(["short".to_string()]).is_err());
    }

    #[test]
    fn keys_are_never_printed() {
        let keys = Keys::with_keys(["test-key-0123456789".to_string()]).unwrap();
        assert_eq!(format!("{keys:?}"), "Keys(1 configured)");
    }

    #[test]
    fn secrets_compare_whole() {
        assert!(same_secret(b"abc", b"abc"));
        assert!(!same_secret(b"abc", b"abd"));
        assert!(!same_secret(b"abc", b"abcd"));
        assert!(!same_secret(b"", b"a"));
        let a = random_hex(16);
        assert_eq!(a.len(), 32);
        assert_ne!(a, random_hex(16));
    }

    #[test]
    fn a_server_without_keys_listens_on_loopback_only() {
        let open = Keys::open();
        let check = |k: &Keys, bind: &str| k.check_exposure(bind, "the job API", "--api-key-file");
        assert!(check(&open, "127.0.0.1").is_ok());
        assert!(check(&open, "127.0.0.2").is_ok());
        assert!(check(&open, "::1").is_ok());
        assert!(check(&open, "[::1]").is_ok());
        assert!(check(&open, "localhost").is_ok());
        assert!(check(&open, "0.0.0.0").is_err());
        assert!(check(&open, "::").is_err());
        assert!(check(&open, "192.168.1.10").is_err());
        let refused = check(&open, "0.0.0.0").unwrap_err();
        assert!(
            refused.contains("the job API on 0.0.0.0 needs keys (--api-key-file)"),
            "{refused}"
        );
        let keyed = Keys::with_keys(["test-key-0123456789".to_string()]).unwrap();
        assert!(check(&keyed, "0.0.0.0").is_ok());
    }
}
