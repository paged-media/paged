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

//! Signed temporary output URLs (engine ADR 1362): a job's output served by
//! paged itself to whoever holds the URL until it expires, so a client
//! without storage of its own gets its results. The signature is
//! HMAC-SHA256 under the server's key over the method, the path and the
//! expiry; it is checked in constant time, and an expired URL is refused
//! even with a good signature.

use ring::hmac;

/// The query keys of a signed URL.
pub const EXPIRES: &str = "expires";
pub const SIGNATURE: &str = "signature";

/// Signs and checks output URLs with one key.
#[derive(Clone)]
pub struct Signer {
    key: hmac::Key,
}

impl std::fmt::Debug for Signer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Signer(..)")
    }
}

/// Why a signed URL is refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignatureError {
    /// No `expires` or `signature`, or one that does not read.
    Missing,
    /// The URL's time is past.
    Expired,
    /// The signature is not the key's for this path and expiry.
    Bad,
}

impl std::fmt::Display for SignatureError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            SignatureError::Missing => "the URL is not signed (expires and signature)",
            SignatureError::Expired => "the URL has expired",
            SignatureError::Bad => "the URL's signature does not match",
        })
    }
}

fn message(method: &str, path: &str, expires: u64) -> Vec<u8> {
    format!("{method}\n{path}\n{expires}").into_bytes()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok())
        .collect()
}

impl Signer {
    /// A signer with `key` (the operator's, at least 32 bytes).
    pub fn new(key: &[u8]) -> Result<Signer, String> {
        if key.len() < 32 {
            return Err(format!(
                "a signing key has at least 32 bytes, this one {}",
                key.len()
            ));
        }
        Ok(Signer {
            key: hmac::Key::new(hmac::HMAC_SHA256, key),
        })
    }

    /// A signer with a random key: the URLs it signs end with the process.
    pub fn random() -> Signer {
        Signer::new(&crate::random_bytes::<32>()).expect("32 bytes")
    }

    /// The query (`expires=…&signature=…`) that lets `method path` be asked
    /// until `expires` (seconds since the Unix epoch).
    pub fn query(&self, method: &str, path: &str, expires: u64) -> String {
        let tag = hmac::sign(&self.key, &message(method, path, expires));
        format!("{EXPIRES}={expires}&{SIGNATURE}={}", hex(tag.as_ref()))
    }

    /// Whether `query` signs `method path` at `now` (seconds since the Unix
    /// epoch).
    pub fn check(
        &self,
        method: &str,
        path: &str,
        query: Option<&str>,
        now: u64,
    ) -> Result<(), SignatureError> {
        let mut expires = None;
        let mut signature = None;
        for pair in query.unwrap_or_default().split('&') {
            match pair.split_once('=') {
                Some((EXPIRES, v)) => expires = v.parse::<u64>().ok(),
                Some((SIGNATURE, v)) => signature = unhex(v),
                _ => {}
            }
        }
        let (Some(expires), Some(signature)) = (expires, signature) else {
            return Err(SignatureError::Missing);
        };
        hmac::verify(&self.key, &message(method, path, expires), &signature)
            .map_err(|_| SignatureError::Bad)?;
        if now > expires {
            return Err(SignatureError::Expired);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_signed_url_holds_until_it_expires_and_only_for_its_path() {
        let signer = Signer::new(&[7u8; 32]).unwrap();
        let q = signer.query("GET", "/jobs/a/outputs/x.pdf", 1_000);
        assert_eq!(
            signer.check("GET", "/jobs/a/outputs/x.pdf", Some(&q), 999),
            Ok(())
        );
        assert_eq!(
            signer.check("GET", "/jobs/a/outputs/x.pdf", Some(&q), 1_000),
            Ok(())
        );
        assert_eq!(
            signer.check("GET", "/jobs/a/outputs/x.pdf", Some(&q), 1_001),
            Err(SignatureError::Expired)
        );
        assert_eq!(
            signer.check("GET", "/jobs/a/outputs/y.pdf", Some(&q), 999),
            Err(SignatureError::Bad)
        );
        // Moving the expiry breaks the signature.
        let later = q.replace("expires=1000", "expires=9000");
        assert_eq!(
            signer.check("GET", "/jobs/a/outputs/x.pdf", Some(&later), 999),
            Err(SignatureError::Bad)
        );
        let other = Signer::new(&[8u8; 32]).unwrap();
        assert_eq!(
            other.check("GET", "/jobs/a/outputs/x.pdf", Some(&q), 999),
            Err(SignatureError::Bad)
        );
        assert_eq!(
            signer.check("GET", "/jobs/a/outputs/x.pdf", None, 999),
            Err(SignatureError::Missing)
        );
        assert_eq!(
            signer.check(
                "GET",
                "/jobs/a/outputs/x.pdf",
                Some("expires=5&signature=zz"),
                1
            ),
            Err(SignatureError::Missing)
        );
        assert!(Signer::new(&[1u8; 16]).is_err());
    }
}
