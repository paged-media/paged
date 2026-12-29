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

//! paged's asynchronous job API (engine ADRs 1360–1362, PM-0022 phase 6).
//!
//! A client submits a job: an operation ([`ops::OPERATIONS`]: export, data
//! merge, relink, document info, package, a script), the files it reads
//! (fetched from URLs under the one fetch policy, copied from the server's
//! mounts, or sent inline), its parameters, and where its outputs go
//! (presigned PUT URLs, a writable mount). The job waits in a queue, runs on
//! one of `paged-serve`'s instances through the same functions the command
//! line calls, and ends succeeded, failed or cancelled; the client polls its
//! status and fetches its outputs from paged's signed, expiring URLs or from
//! where it sent them. Jobs are kept for a retention period, then removed
//! with their files.
//!
//! - [`spec`]: what a client submits and what the API reports.
//! - [`ops`]: the operations, on an application host.
//! - [`worker`]: what runs on an instance.
//! - [`jobs`]: the queue, the store and the runners.
//! - [`service`]: the HTTP routes, a [`paged_serve::Service`].
//! - [`fetch`]: the one fetch policy (origins, addresses, limits).
//! - [`sign`], [`auth`]: signed output URLs and API keys.
//! - [`client`]: the client `paged jobs submit|status|…` uses.
//! - [`stub`]: a local stand-in for presigned storage URLs, for tests.
//!
//! Native only: nothing here reaches a wasm build.

pub mod auth;
#[cfg(feature = "client")]
pub mod client;
pub mod fetch;
pub mod jobs;
pub mod ops;
pub mod service;
pub mod sign;
pub mod spec;
pub mod stub;
pub mod worker;

pub use auth::Auth;
pub use fetch::{FetchLimits, FetchPolicy};
pub use jobs::{Jobs, JobsConfig, SubmitError};
pub use ops::{ScriptCall, ScriptReply, ScriptRunner, ScriptRunners, OPERATIONS};
pub use service::JobsService;
pub use sign::Signer;
pub use spec::{Input, JobError, JobSpec, JobState, JobStatus, Output, OutputFile};
pub use worker::{WorkerCall, WorkerReply, WorkerSettings};

/// `N` bytes from the system's secure random source.
pub fn random_bytes<const N: usize>() -> [u8; N] {
    use ring::rand::SecureRandom as _;
    let mut out = [0u8; N];
    ring::rand::SystemRandom::new()
        .fill(&mut out)
        .expect("the system's random source");
    out
}

/// A job's id: 128 random bits as a version-4 UUID.
pub fn new_id() -> String {
    let mut b = random_bytes::<16>();
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &h[0..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

/// Whether `id` has the shape [`new_id`] gives.
pub fn is_id(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == '-'
            } else {
                c.is_ascii_hexdigit() && !c.is_ascii_uppercase()
            }
        })
}

/// SHA-256 of a file, hex.
pub fn sha256_file(path: &std::path::Path) -> std::io::Result<String> {
    use std::io::Read as _;
    let mut file = std::fs::File::open(path)?;
    let mut context = ring::digest::Context::new(&ring::digest::SHA256);
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        context.update(&buf[..n]);
    }
    Ok(context
        .finish()
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

/// `path` with every byte but the unreserved ones and `/` percent-encoded:
/// a relative path as a URL's path.
pub fn encode_path(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for b in path.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~' | b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A URL path's percent escapes decoded; `None` when the result is not
/// UTF-8 or an escape is broken.
pub fn decode_path(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = path.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The media type a file's name says.
pub fn content_type(name: &str) -> &'static str {
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    if let Some(image) = paged_host_api::ImageFormat::parse(&ext) {
        return image.mime();
    }
    if let Some(file) = paged_host_api::ExportFormat::parse(&ext) {
        return file.mime();
    }
    match ext.as_str() {
        "json" => "application/json",
        "txt" | "log" => "text/plain; charset=utf-8",
        "csv" => "text/csv",
        "xml" => "application/xml",
        "zip" => "application/zip",
        "indd" | "indt" => "application/x-indesign",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_uuids() {
        let id = new_id();
        assert!(is_id(&id), "{id}");
        assert_eq!(&id[14..15], "4");
        assert_ne!(new_id(), id);
        assert!(!is_id("../../etc"));
        assert!(!is_id("0123456789abcdef0123456789abcdef0123"));
    }

    #[test]
    fn paths_encode_and_decode() {
        assert_eq!(encode_path("a b/ü.pdf"), "a%20b/%C3%BC.pdf");
        assert_eq!(
            decode_path("a%20b/%C3%BC.pdf").as_deref(),
            Some("a b/ü.pdf")
        );
        assert_eq!(decode_path("bad%2"), None);
        assert_eq!(content_type("X.PDF"), "application/pdf");
    }
}
