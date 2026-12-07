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

//! InDesign's `Link`, `Font` and `app.open` of an InDesign document on
//! paged's application host (engine ADRs 1332, 1333), through `paged ids
//! run`: a script reads a document's links and fonts as paged reports them,
//! relinks and embeds, and opens an `.indd` through the IDML the converter
//! wrote beside it.

use crate::golden::Fx;

/// The result line of a `paged ids run`.
fn result(fx: &Fx, script: &str) -> String {
    fx.write("probe.jsx", script);
    let run = fx
        .run(&["ids", "run", "probe.jsx", "--no-system-fonts"])
        .code(0);
    run.stdout
        .trim_end()
        .lines()
        .last()
        .unwrap_or_default()
        .to_string()
}

#[test]
fn a_documents_links_and_fonts_read_as_paged_reports_them() {
    let fx = Fx::new("ids-links");
    crate::golden_links::linked(&fx);
    let out = result(
        &fx,
        r#"var doc = app.open(File("linked.paged"));
           var l = doc.links[0];
           var f = doc.fonts[0];
           [doc.links.length, l.name, String(l.status), l.linkType, l.isValid,
            l.linkResourceModified, l.status == LinkStatus.NORMAL,
            doc.fonts.length, f.fontFamily, f.fontStyleName, String(f.status)].join("|");"#,
    );
    assert_eq!(
        out,
        "1|picture.png|NORMAL|PNG|true|false|true|1|Inter|Regular|INSTALLED"
    );

    std::fs::remove_file(fx.path("picture.png")).unwrap();
    let out = result(
        &fx,
        r#"var doc = app.open(File("linked.paged"));
           var l = doc.links[0];
           [String(l.status), l.filePath, l.size].join("|");"#,
    );
    assert_eq!(out, "LINK_MISSING|picture.png|0");
}

#[test]
fn relink_and_unlink_act_on_the_document() {
    let fx = Fx::new("ids-relink");
    crate::golden_links::linked(&fx);
    fx.write("replacement.png", fx.read("picture.png"));
    let out = result(
        &fx,
        r#"var doc = app.open(File("linked.paged"));
           doc.links[0].relink(File("replacement.png"));
           var relinked = doc.links[0].name;
           doc.links[0].unlink();
           [relinked, String(doc.links[0].status)].join("|");"#,
    );
    assert_eq!(out, "replacement.png|LINK_EMBEDDED");
}

#[test]
fn an_indesign_document_opens_through_its_idml_and_saves_as_paged() {
    let fx = Fx::new("ids-indd");
    crate::golden_links::linked(&fx);
    fx.run(&[
        "export",
        "linked.paged",
        "--format",
        "idml",
        "-o",
        "job.indd.idml",
    ])
    .code(0);
    // What an InDesign document is to paged: bytes it does not read.
    fx.write(
        "job.indd",
        b"\x06\x06\xed\xf5\xd8\x1d\x46\xe5\xbd\x31\xef\xe7",
    );
    fx.write(
        "lone.indd",
        b"\x06\x06\xed\xf5\xd8\x1d\x46\xe5\xbd\x31\xef\xe7",
    );
    let out = result(
        &fx,
        r#"var doc = app.open(File("job.indd"));
           var row = [doc.name, doc.links.length, String(doc.links[0].status)];
           doc.save();
           doc.close();
           var again = app.open(File("job.indd"));
           row.push(again.name, again.links.length);
           var refused = "";
           try { app.open(File("lone.indd")); } catch (e) { refused = e.message; }
           row.push(refused.indexOf("paged ids converter") >= 0);
           row.join("|");"#,
    );
    assert_eq!(out, "job.indd|1|NORMAL|job.indd|1|true");
    assert!(
        fx.read("job.indd").starts_with(b"PK"),
        "saving under the .indd name writes paged's own bytes"
    );
}
