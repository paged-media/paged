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

//! Who may call the job API (engine ADR 1362): the operator's API keys,
//! sent as `Authorization: Bearer <key>` or `x-api-key: <key>`. Keys are
//! compared in constant time. A server without keys answers everyone, and
//! it may only listen on a loopback address: a development server on the
//! operator's own machine.

use std::net::IpAddr;
use std::path::Path;

use paged_serve::Request;

/// The configured credentials.
#[derive(Debug, Clone, Default)]
pub struct Auth {
    keys: Vec<Vec<u8>>,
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

fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

impl Auth {
    /// No keys: every caller is let in (a loopback development server).
    pub fn open() -> Auth {
        Auth::default()
    }

    /// These keys.
    pub fn with_keys(keys: impl IntoIterator<Item = String>) -> Result<Auth, String> {
        let keys: Vec<Vec<u8>> = keys
            .into_iter()
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty())
            .map(String::into_bytes)
            .collect();
        if let Some(short) = keys.iter().find(|k| k.len() < 16) {
            return Err(format!(
                "an API key has at least 16 characters; one has {}",
                short.len()
            ));
        }
        Ok(Auth { keys })
    }

    /// Keys from a file, one a line; blank lines and lines starting with
    /// `#` are skipped.
    pub fn from_file(path: &Path) -> Result<Auth, String> {
        let text = std::fs::read_to_string(path)
            .map_err(|e| format!("the API key file {}: {e}", path.display()))?;
        let keys: Vec<String> = text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .map(str::to_string)
            .collect();
        if keys.is_empty() {
            return Err(format!("the API key file {} holds no key", path.display()));
        }
        Auth::with_keys(keys)
    }

    /// Whether any key is configured.
    pub fn required(&self) -> bool {
        !self.keys.is_empty()
    }

    /// Check a server's exposure: without keys it may only listen on a
    /// loopback address.
    pub fn check_exposure(&self, bind: &str) -> Result<(), String> {
        if self.required() {
            return Ok(());
        }
        let loopback = bind == "localhost"
            || bind
                .trim_matches(['[', ']'])
                .parse::<IpAddr>()
                .is_ok_and(|ip| ip.is_loopback());
        if loopback {
            Ok(())
        } else {
            Err(format!(
                "the job API on {bind} needs API keys (--api-key-file, or PAGED_API_KEYS): \
                 only a server on a loopback address may answer without them"
            ))
        }
    }

    /// Let `request` in, or say why not. Either header may carry the key;
    /// when both do, one of them must be a configured key.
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
        let known = candidates.iter().any(|c| {
            self.keys
                .iter()
                .fold(false, |hit, k| hit | same(k, c.as_bytes()))
        });
        if known {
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
        let auth = Auth::with_keys(["test-key-0123456789".to_string()]).unwrap();
        assert_eq!(auth.check(&with(&[])), Err(AuthError::Missing));
        assert_eq!(
            auth.check(&with(&[("authorization", "Bearer test-key-0123456789")])),
            Ok(())
        );
        assert_eq!(
            auth.check(&with(&[("authorization", "bearer  test-key-0123456789 ")])),
            Ok(())
        );
        assert_eq!(
            auth.check(&with(&[("x-api-key", "test-key-0123456789")])),
            Ok(())
        );
        assert_eq!(
            auth.check(&with(&[
                ("authorization", "Bearer some-other-token-value"),
                ("x-api-key", "test-key-0123456789")
            ])),
            Ok(())
        );
        assert_eq!(
            auth.check(&with(&[("authorization", "Bearer wrong-key-0123456789")])),
            Err(AuthError::Unknown)
        );
        assert_eq!(
            auth.check(&with(&[("authorization", "Basic dGVzdA==")])),
            Err(AuthError::Missing)
        );
        assert!(Auth::open().check(&with(&[])).is_ok());
        assert!(Auth::with_keys(["short".to_string()]).is_err());
    }

    #[test]
    fn a_server_without_keys_listens_on_loopback_only() {
        let open = Auth::open();
        assert!(open.check_exposure("127.0.0.1").is_ok());
        assert!(open.check_exposure("::1").is_ok());
        assert!(open.check_exposure("[::1]").is_ok());
        assert!(open.check_exposure("localhost").is_ok());
        assert!(open.check_exposure("0.0.0.0").is_err());
        assert!(open.check_exposure("192.168.1.10").is_err());
        let keyed = Auth::with_keys(["test-key-0123456789".to_string()]).unwrap();
        assert!(keyed.check_exposure("0.0.0.0").is_ok());
    }
}
