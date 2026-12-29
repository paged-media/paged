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

//! The protocol a paged.server's clients speak, held to one recorded
//! exchange: `tests/protocol.json` is what this client sends and what the
//! server answers in the scenario below. The editor's client replays the same
//! file (`apps/editor/packages/repository/test/protocol.test.ts`), so the
//! two cannot come to differ. `PAGED_UPDATE_GOLDEN=1` writes it anew.

use std::io::{Cursor, Write};
use std::path::Path;

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use paged_repo::{import, Ctx, MemoryStore, Policy, Repo, Store};
use paged_sync::testing::{Body, Exchange, TestServer, OWNER, TOKEN};
use paged_sync::{Error, Remote};
use serde_json::{json, Value};

const FIXTURE: &str = "tests/protocol.json";

/// A document with one story.
fn document(story: &str) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (path, text) in [
        (
            "mimetype",
            "application/vnd.adobe.indesign-idml-package".to_string(),
        ),
        ("designmap.xml", "<Document/>".into()),
        ("Stories/Story_u1.xml", format!("<Story>{story}</Story>")),
    ] {
        zip.start_file(path, stored).unwrap();
        zip.write_all(text.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// Every version is made at this moment, by the same person, so both clients
/// make the same commits.
fn ctx() -> Ctx {
    Ctx::human(OWNER, 1)
}

fn library() -> Repo<MemoryStore> {
    Repo::new(MemoryStore::default(), Ok(Policy::local(OWNER)))
}

fn save(repo: &mut Repo<MemoryStore>, file: &[u8]) {
    let saved = import(file, "save").unwrap();
    repo.commit(saved.objects, saved.tree, "main", &ctx(), "Save", None)
        .unwrap();
}

fn remote(server: &TestServer, repo: &str, token: &str) -> Remote {
    let agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .build();
    Remote::new(agent.into(), &server.url, repo, token)
}

fn body(body: &Body) -> Value {
    match body {
        Body::None => Value::Null,
        Body::Json(v) => json!({ "json": v }),
        Body::Bytes(b) => json!({ "base64": STANDARD.encode(b) }),
    }
}

fn step(name: &str, exchanges: Vec<Exchange>) -> Value {
    let exchanges: Vec<Value> = exchanges
        .iter()
        .map(|e| {
            json!({
                "method": e.method,
                "path": e.path,
                "request": body(&e.request),
                "status": e.status,
                "answer": body(&e.answer),
            })
        })
        .collect();
    json!({ "step": name, "exchanges": exchanges })
}

#[test]
fn the_exchange_is_the_recorded_one() {
    let server = TestServer::start().unwrap();
    let remote = remote(&server, "studio/brochure", TOKEN);
    let files: Vec<Vec<u8>> = ["", "two", "three", "A four", "B four"]
        .iter()
        .map(|story| document(story))
        .collect();
    let mut steps = Vec::new();
    let mut record = |name: &str| steps.push(step(name, server.exchanges()));

    let mut a = library();
    a.import(&files[0], "brochure.idml", "main", &ctx())
        .unwrap();
    let first = remote.push(&a, "main").unwrap();
    assert_eq!(first.sent, first.offered, "a new repository lacks all");
    record("A pushes a new document");

    save(&mut a, &files[1]);
    // The story, the tree and the commit.
    assert_eq!(remote.push(&a, "main").unwrap().sent, 3);
    record("A pushes an edit");

    let mut b = library();
    remote.pull(&mut b, "main", &ctx()).unwrap();
    assert_eq!(b.log("main").unwrap().len(), 2);
    record("B clones");

    save(&mut a, &files[2]);
    remote.push(&a, "main").unwrap();
    record("A pushes again");

    remote.pull(&mut b, "main", &ctx()).unwrap();
    assert_eq!(b.head("main"), a.head("main"));
    record("B pulls");

    assert!(!remote.fetch(&b, "main").unwrap().changed());
    record("B is up to date");

    save(&mut a, &files[3]);
    remote.push(&a, "main").unwrap();
    record("A pushes first");

    save(&mut b, &files[4]);
    let refused = remote.push(&b, "main");
    assert!(
        matches!(refused, Err(Error::Server(403 | 409, ..))),
        "{refused:?}"
    );
    record("B may not push over it");

    let mine = b.head("main");
    let refused = remote.pull(&mut b, "main", &ctx());
    assert!(matches!(refused, Err(Error::Repo(_))), "{refused:?}");
    assert_eq!(b.head("main"), mine);
    record("nor pull past its own edit");
    assert_eq!(server.head("studio/brochure", "main"), a.head("main"));

    let fixture = json!({
        "owner": OWNER,
        "token": TOKEN,
        "now": 1,
        "repo": "studio/brochure",
        "documents": files.iter().map(|f| STANDARD.encode(f)).collect::<Vec<_>>(),
        "steps": steps,
    });
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(FIXTURE);
    if std::env::var_os("PAGED_UPDATE_GOLDEN").is_some() {
        let text = serde_json::to_string_pretty(&fixture).unwrap() + "\n";
        std::fs::write(&path, text).unwrap();
    }
    let recorded: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    for (ours, theirs) in fixture["steps"]
        .as_array()
        .unwrap()
        .iter()
        .zip(recorded["steps"].as_array().unwrap())
    {
        assert_eq!(ours, theirs, "step {}", ours["step"]);
    }
    assert_eq!(fixture, recorded);
}

#[test]
fn a_token_nobody_has_is_refused() {
    let server = TestServer::start().unwrap();
    let e = remote(&server, "brochure", "none").refs().unwrap_err();
    assert_eq!(e.to_string(), "401 Sign in: no such token");
    let e = remote(&server, "brochure", TOKEN)
        .pull(&mut library(), "main", &ctx())
        .unwrap_err();
    assert_eq!(e.to_string(), "404 Not found: no `main` on the server");
    let empty = library();
    assert!(matches!(
        remote(&server, "brochure", TOKEN).push(&empty, "main"),
        Err(Error::Repo(_))
    ));
    assert!(empty.store.refs().is_empty());
}
