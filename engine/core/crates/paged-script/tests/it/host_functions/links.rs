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

//! A document's links and fonts (engine ADRs 1330, 1331): on a host that
//! does not report them they throw `unsupported` (`paged-host`'s `App`
//! reports them, in its own tests); inside one document the reads answer
//! from the model and the operations need a host.

use paged_host_api::TestHost;
use paged_script::run_on_host;

use super::*;

/// The first line a run on a test host printed, with `/in/a.idml` open.
fn on_test_host(call: &str) -> String {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("in")).unwrap();
    let sample = paged_gen::samples::build("text").unwrap();
    std::fs::write(
        dir.path().join("in/a.idml"),
        paged_gen::write_idml(&sample).unwrap(),
    )
    .unwrap();
    let mut host = TestHost::new(dir.path());
    let source = format!(
        r#"const d = paged.open("/in/a.idml");
           try {{ {call} }} catch (e) {{ console.log(e.code) }}"#
    );
    let clock = || 0.0;
    let r = run_on_host(
        &mut host,
        &source,
        paged_script::ScriptBudget::default(),
        &clock,
    );
    assert_eq!(r.error, None, "{source}: {:?}", r.output);
    r.output.join("\n")
}

/// A blank document with a frame linked to a file no host reads.
fn linked() -> CanvasModel {
    let mut m = blank();
    let pid = page_id(&mut m);
    ok(
        &mut m,
        &format!(
            r#"const f = paged.insertFrame({pid:?}, [10, 10, 100, 100]);
               paged.placeImage(f, "photo.png");"#
        ),
    );
    m
}

#[test]
fn document_links() {
    covers!("script:paged.documentLinks");
    assert_eq!(on_test_host("d.links"), "[log] unsupported");
    let mut m = linked();
    let out = ok(
        &mut m,
        r#"const l = paged.documentLinks()[0];
           console.log(l.name, l.status, l.drawn, l.path, l.id.startsWith("rectangle:"));"#,
    );
    assert_eq!(out, "[log] photo.png missing false null true");
}

#[test]
fn relink_link() {
    covers!("script:paged.relinkLink");
    assert_eq!(
        on_test_host(r#"paged.relinkLink(d.handle, "rectangle:u1", "/in/x.png")"#),
        "[log] unsupported"
    );
    let mut m = linked();
    let e = err(
        &mut m,
        r#"paged.documentLinks().forEach((l) => paged.relinkLink(0, l, "/x.png"))"#,
    );
    assert!(e.contains("noDocumentHost"), "{e}");
}

#[test]
fn update_link() {
    covers!("script:paged.updateLink");
    assert_eq!(
        on_test_host(r#"paged.updateLink(d.handle, "rectangle:u1")"#),
        "[log] unsupported"
    );
    let mut m = linked();
    let e = err(
        &mut m,
        r#"paged.updateLink(0, paged.documentLinks()[0].id)"#,
    );
    assert!(e.contains("noDocumentHost"), "{e}");
}

#[test]
fn embed_link() {
    covers!("script:paged.embedLink");
    assert_eq!(
        on_test_host(r#"paged.embedLink(d.handle, "rectangle:u1")"#),
        "[log] unsupported"
    );
    let mut m = linked();
    let e = err(&mut m, r#"paged.embedLink(0, paged.documentLinks()[0])"#);
    assert!(e.contains("noDocumentHost"), "{e}");
}

#[test]
fn document_fonts() {
    covers!("script:paged.documentFonts");
    assert_eq!(on_test_host("d.fonts"), "[log] unsupported");
    let mut m = sample("text");
    let out = ok(
        &mut m,
        r#"const f = paged.documentFonts().find((r) => r.family === "Open Sans");
           console.log(f.family, typeof f.status, f.runs > 0, f.origin);"#,
    );
    assert_eq!(out, "[log] Open Sans string true null");
}
