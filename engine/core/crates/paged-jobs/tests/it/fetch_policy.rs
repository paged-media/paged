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

//! The one fetch policy (engine ADR 1361) against a local stub: loopback,
//! link-local, private and unlisted addresses refused before a byte is
//! asked for, every redirect checked as the first request was, and the
//! size and time limits.

use std::time::{Duration, Instant};

use paged_jobs::fetch::{self, FetchErrorKind, FetchLimits, FetchPolicy};
use paged_jobs::stub::Stub;

fn policy(origins: &[String], private: bool, limits: FetchLimits) -> FetchPolicy {
    FetchPolicy::new(origins, private, limits).expect("the policy")
}

fn get(policy: &FetchPolicy, url: &str) -> Result<Vec<u8>, fetch::FetchError> {
    let mut body = Vec::new();
    fetch::get(policy, url, &mut body).map(|_| body)
}

#[test]
fn a_listed_stub_is_fetched_when_private_addresses_are_allowed() {
    let stub = Stub::start();
    stub.file("/a.txt", "hello");
    let p = policy(&[stub.origin()], true, FetchLimits::default());
    assert_eq!(get(&p, &stub.url("/a.txt")).unwrap(), b"hello");
}

#[test]
fn loopback_is_refused_without_a_request() {
    let stub = Stub::start();
    stub.file("/a.txt", "hello");
    let p = policy(&[stub.origin()], false, FetchLimits::default());
    let e = get(&p, &stub.url("/a.txt")).unwrap_err();
    assert_eq!(e.kind, FetchErrorKind::Refused, "{e}");
    assert!(e.message.contains("loopback"), "{e}");
    // A name that resolves to the loopback address too.
    let named = policy(
        &[format!(
            "http://localhost:{}",
            stub.origin().rsplit(':').next().unwrap()
        )],
        false,
        FetchLimits::default(),
    );
    let e = get(&named, &stub.named_url("/a.txt")).unwrap_err();
    assert_eq!(e.kind, FetchErrorKind::Refused, "{e}");
    assert!(
        stub.seen().is_empty(),
        "nothing reached the stub: {:?}",
        stub.seen()
    );
}

#[test]
fn link_local_and_private_addresses_are_refused() {
    let limits = FetchLimits {
        timeout: Duration::from_secs(5),
        ..FetchLimits::default()
    };
    for (origin, what) in [
        ("https://169.254.169.254", "link-local"),
        ("https://10.0.0.1", "private"),
        ("https://192.168.0.1", "private"),
        ("https://[fd00::1]", "private"),
    ] {
        let p = policy(&[origin.to_string()], false, limits);
        let e = get(&p, &format!("{origin}/latest/meta-data")).unwrap_err();
        assert_eq!(e.kind, FetchErrorKind::Refused, "{origin}: {e}");
        assert!(e.message.contains(what), "{origin}: {e}");
    }
    // Plain http goes to the loopback host only.
    let p = policy(&["http://169.254.169.254".into()], true, limits);
    let e = get(&p, "http://169.254.169.254/").unwrap_err();
    assert_eq!(e.kind, FetchErrorKind::Refused, "{e}");
}

#[test]
fn an_unlisted_origin_is_never_asked() {
    let stub = Stub::start();
    stub.file("/a.txt", "hello");
    let p = policy(
        &["https://cdn.example".into()],
        true,
        FetchLimits::default(),
    );
    let e = get(&p, &stub.url("/a.txt")).unwrap_err();
    assert_eq!(e.kind, FetchErrorKind::NotListed, "{e}");
    assert!(stub.seen().is_empty());
}

#[test]
fn every_redirect_is_checked_like_the_first_request() {
    let stub = Stub::start();
    let other = Stub::start();
    other.file("/b.txt", "elsewhere");
    stub.file("/b.txt", "here");
    // To a listed origin: followed.
    stub.redirect("/same", &stub.url("/b.txt"));
    // To an origin the policy does not list: refused, never asked.
    stub.redirect("/away", &other.url("/b.txt"));
    let p = policy(&[stub.origin()], true, FetchLimits::default());
    assert_eq!(get(&p, &stub.url("/same")).unwrap(), b"here");
    let e = get(&p, &stub.url("/away")).unwrap_err();
    assert_eq!(e.kind, FetchErrorKind::NotListed, "{e}");
    assert!(e.message.contains("redirected to"), "{e}");
    assert!(other.seen().is_empty(), "the unlisted origin was not asked");
    // A redirect to the metadata address, its origin even listed: the
    // second hop's transport and address rules hold as the first's did.
    stub.redirect("/meta", "http://169.254.169.254/latest/meta-data");
    let listed = policy(
        &[stub.origin(), "http://169.254.169.254".into()],
        true,
        FetchLimits::default(),
    );
    let e = get(&listed, &stub.url("/meta")).unwrap_err();
    assert_eq!(e.kind, FetchErrorKind::Refused, "{e}");
    assert!(e.message.contains("redirected to"), "{e}");
    // A loop ends at the redirect limit.
    stub.redirect("/loop", &stub.url("/loop"));
    let e = get(&p, &stub.url("/loop")).unwrap_err();
    assert!(e.message.contains("redirects"), "{e}");
}

#[test]
fn a_body_past_the_size_limit_is_cut_off() {
    let stub = Stub::start();
    stub.file("/big", vec![7u8; 4096]);
    let p = policy(
        &[stub.origin()],
        true,
        FetchLimits {
            max_bytes: 1000,
            ..FetchLimits::default()
        },
    );
    let e = get(&p, &stub.url("/big")).unwrap_err();
    assert_eq!(e.kind, FetchErrorKind::TooLarge, "{e}");
    // Into a file: no partial file is left.
    let dir = tempfile::tempdir().unwrap();
    let to = dir.path().join("big");
    assert!(fetch::fetch_to_file(&p, &stub.url("/big"), &to).is_err());
    assert!(!to.exists());
}

#[test]
fn an_exchange_past_the_time_limit_ends() {
    let stub = Stub::start();
    stub.file("/slow", "late");
    stub.stall("/slow", Duration::from_secs(5));
    let p = policy(
        &[stub.origin()],
        true,
        FetchLimits {
            timeout: Duration::from_millis(500),
            ..FetchLimits::default()
        },
    );
    let start = Instant::now();
    let e = get(&p, &stub.url("/slow")).unwrap_err();
    assert_eq!(e.kind, FetchErrorKind::TimedOut, "{e}");
    assert!(start.elapsed() < Duration::from_secs(4));
}

#[test]
fn an_upload_sends_its_length_and_is_never_redirected() {
    let stub = Stub::start();
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("out.pdf");
    std::fs::write(&file, b"%PDF-1.7 test").unwrap();
    let p = policy(&[stub.origin()], true, FetchLimits::default());
    fetch::put_file(
        &p,
        &stub.url("/bucket/out.pdf?sig=x"),
        &file,
        "application/pdf",
    )
    .unwrap();
    assert_eq!(stub.uploaded("/bucket/out.pdf").unwrap(), b"%PDF-1.7 test");
    let put = stub.seen().into_iter().find(|s| s.method == "PUT").unwrap();
    assert_eq!(put.header("content-length"), Some("13"));
    assert_eq!(put.header("content-type"), Some("application/pdf"));
    assert!(put.header("transfer-encoding").is_none());
    // A redirect answer is a failure, not a second upload.
    stub.redirect("/moved", &stub.url("/bucket/x"));
    assert!(fetch::put_file(&p, &stub.url("/moved"), &file, "application/pdf").is_err());
    assert!(stub.uploaded("/bucket/x").is_none());
    // An unlisted or refused destination is never sent to.
    let strict = policy(&[stub.origin()], false, FetchLimits::default());
    let e = fetch::put_file(&strict, &stub.url("/bucket/y"), &file, "application/pdf").unwrap_err();
    assert_eq!(e.kind, FetchErrorKind::Refused, "{e}");
    assert!(stub.uploaded("/bucket/y").is_none());
}
