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

//! Goldens of `paged links`, `paged fonts` and `paged ids converter`
//! (engine ADRs 1330, 1331, 1332).

use paged_test_resources::covers;

use crate::golden::Fx;

/// The seeded document with `picture.png` LINKED (not embedded) in
/// `rectangle:u5`, at `linked.paged`.
pub fn linked(fx: &Fx) {
    fx.seeded("seed.paged");
    fx.run(&["render", "seed.paged", "--dpi", "18", "-o", "picture.png"])
        .code(0);
    fx.run(&[
        "invoke",
        "seed.paged",
        "placeImage",
        r#"{"elementId":"u5","uri":"picture.png"}"#,
        "-o",
        "linked.paged",
    ])
    .code(0);
}

#[test]
fn links_group() {
    covers!("cli:paged links");
    let fx = Fx::new("links");
    fx.help("paged links");
    fx.run(&["links"])
        .code(2)
        .golden("paged links", "usage-no-subcommand");
}

#[test]
fn links_list() {
    covers!("cli:paged links list");
    let fx = Fx::new("links-list");
    linked(&fx);
    fx.help("paged links list");
    fx.run(&["links", "list"])
        .code(2)
        .golden("paged links list", "usage-no-document");
    fx.run(&["links", "list", "missing.paged"])
        .code(1)
        .golden("paged links list", "input-missing-file");
    fx.run(&["links", "list", "linked.paged"])
        .code(0)
        .golden("paged links list", "text");
    fx.run(&["links", "list", "seed.paged"])
        .code(0)
        .golden("paged links list", "no-links");
    std::fs::remove_file(fx.path("picture.png")).unwrap();
    fx.run(&["links", "list", "linked.paged", "--json"])
        .code(0)
        .golden("paged links list", "json-missing");
}

#[test]
fn links_relink() {
    covers!("cli:paged links relink");
    let fx = Fx::new("links-relink");
    linked(&fx);
    fx.write("other.png", fx.read("picture.png"));
    fx.help("paged links relink");
    fx.run(&[
        "links",
        "relink",
        "linked.paged",
        "rectangle:u5",
        "other.png",
    ])
    .code(2)
    .golden("paged links relink", "usage-no-out");
    fx.run(&[
        "links",
        "relink",
        "linked.paged",
        "rectangle:u9",
        "other.png",
        "-o",
        "out.paged",
    ])
    .code(1)
    .golden("paged links relink", "input-no-such-link");
    fx.run(&[
        "links",
        "relink",
        "linked.paged",
        "rectangle:u5",
        "other.png",
        "-o",
        "out.paged",
    ])
    .code(0)
    .golden("paged links relink", "relinked");
}

#[test]
fn links_embed() {
    covers!("cli:paged links embed");
    let fx = Fx::new("links-embed");
    linked(&fx);
    fx.help("paged links embed");
    fx.run(&["links", "embed", "linked.paged"])
        .code(2)
        .golden("paged links embed", "usage-no-out");
    fx.run(&["links", "embed", "missing.paged", "-o", "out.paged"])
        .code(1)
        .golden("paged links embed", "input-missing-file");
    fx.run(&["links", "embed", "linked.paged", "-o", "out.paged"])
        .code(0)
        .golden("paged links embed", "embedded");
    fx.run(&["links", "list", "out.paged"])
        .code(0)
        .golden("paged links embed", "listed-after");
}

#[test]
fn fonts() {
    covers!("cli:paged fonts");
    let fx = Fx::new("fonts");
    fx.seeded("seed.paged");
    fx.help("paged fonts");
    fx.run(&["fonts"])
        .code(2)
        .golden("paged fonts", "usage-no-document");
    fx.run(&["fonts", "missing.paged"])
        .code(1)
        .golden("paged fonts", "input-missing-file");
    fx.run(&["fonts", "seed.paged", "--no-system-fonts"])
        .code(0)
        .golden("paged fonts", "text");
    fx.run(&[
        "fonts",
        "seed.paged",
        "--no-system-fonts",
        "--no-default-font",
        "--json",
    ])
    .code(0)
    .golden("paged fonts", "json-missing");
}

#[test]
fn ids_converter() {
    covers!("cli:paged ids converter");
    let fx = Fx::new("ids-converter");
    fx.help("paged ids converter");
    fx.run(&["ids", "converter", "--port", "1"])
        .code(2)
        .golden("paged ids converter", "usage-unknown-flag");
    fx.run(&["ids", "converter", "-o", "no-such-folder/converter.jsx"])
        .code(1)
        .golden("paged ids converter", "input-unwritable");
    fx.run(&[
        "ids",
        "converter",
        "--source",
        "/jobs/templates",
        "--recursive",
        "-o",
        "converter.jsx",
    ])
    .code(0)
    .golden("paged ids converter", "written");
    let script = String::from_utf8(fx.read("converter.jsx")).unwrap();
    assert!(script.contains(r#""source":"/jobs/templates""#), "{script}");
    assert!(script.contains("conversion-report.json"));
}
