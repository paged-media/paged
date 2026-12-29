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

//! `paged library push`, `pull` and `clone` between two libraries and a
//! server in this process. The exchange itself is held to its recording by
//! `paged-sync`'s own test.

use std::path::Path;
use std::process::{Command, Output};

use paged_sync::testing::{TestServer, TOKEN};

fn library(root: &Path, token: Option<&str>, args: &[&str]) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_paged"));
    cmd.arg("library").args(args).arg("--library").arg(root);
    cmd.env_remove("PAGED_SERVER_TOKEN");
    if let Some(token) = token {
        cmd.env("PAGED_SERVER_TOKEN", token);
    }
    cmd.output().unwrap()
}

fn ok(out: Output) -> String {
    let err = String::from_utf8_lossy(&out.stderr).to_string();
    assert!(out.status.success(), "{err}");
    String::from_utf8(out.stdout).unwrap()
}

fn refused(out: Output) -> String {
    assert!(!out.status.success());
    String::from_utf8(out.stderr).unwrap()
}

#[test]
fn two_libraries_share_a_document_through_a_server() {
    let server = TestServer::start().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let (a, b) = (dir.path().join("a"), dir.path().join("b"));
    let file = dir.path().join("Brochure.idml");
    std::fs::write(&file, paged_gen::fixtures::tagged_template_idml()).unwrap();
    let run = |root: &Path, args: &[&str]| library(root, Some(TOKEN), args);

    ok(run(&a, &["import", file.to_str().unwrap()]));
    let e = refused(run(&a, &["push", "brochure"]));
    assert!(e.contains("has not synced yet: name the --server"), "{e}");
    let e = refused(library(
        &a,
        None,
        &["push", "brochure", "--server", &server.url],
    ));
    assert!(e.contains("$PAGED_SERVER_TOKEN is not set"), "{e}");

    let sent = ok(run(
        &a,
        &[
            "push",
            "brochure",
            "--server",
            &server.url,
            "--repo",
            "studio/brochure",
        ],
    ));
    let head = server.head("studio/brochure", "main").unwrap().to_hex();
    assert!(
        sent.starts_with(&format!("brochure main {head} to ")),
        "{sent}"
    );

    // The document remembers where it went.
    let again = ok(run(&a, &["push", "brochure"]));
    assert!(again.trim_end().ends_with("0 objects, 0 bytes"), "{again}");

    ok(run(
        &b,
        &["clone", "studio/brochure", "--server", &server.url],
    ));
    assert_eq!(ok(run(&b, &["list"])), format!("brochure\t{head}\n"));
    let e = refused(run(
        &b,
        &["clone", "studio/brochure", "--server", &server.url],
    ));
    assert!(e.contains("a document named `brochure` exists"), "{e}");
    let same = ok(run(&b, &["pull", "brochure"]));
    assert!(same.contains("is what"), "{same}");
    ok(run(
        &b,
        &["push", "brochure", "--repo", "copy", "--ref", "main"],
    ));
    assert_eq!(server.head("copy", "main").unwrap().to_hex(), head);
}

#[test]
fn a_token_travels_over_https_only() {
    let dir = tempfile::tempdir().unwrap();
    let clone = |server: &str, repo: &str| {
        refused(library(
            dir.path(),
            Some(TOKEN),
            &["clone", repo, "--server", server],
        ))
    };
    let e = clone("http://paged.example", "brochure");
    assert!(e.contains("is not https"), "{e}");
    let e = clone("https://paged.example", "a/b/c");
    assert!(e.contains("is not a repository"), "{e}");
    assert!(!dir.path().join("repos").exists());
}
