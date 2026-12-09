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

//! Goldens of `paged xml` (engine ADR 1358): a file merged into a tagged
//! template, an element placed, the structure exported, XPath.

use paged_test_resources::covers;

use crate::golden::Fx;

const DATA: &str = "<Root><Headline>Autumn Sale</Headline>\
<Letter>Dear <Name>Grace</Name>, now only <Price>5.00</Price>!</Letter>\
<Extra a=\"1\">more</Extra></Root>";

/// The tagged template at `t.idml` and the data at `data.xml`.
fn tagged(fx: &Fx) {
    fx.write("t.idml", paged_gen::fixtures::tagged_template_idml());
    fx.write("data.xml", DATA);
}

#[test]
fn xml_group() {
    covers!("cli:paged xml");
    let fx = Fx::new("xml");
    fx.help("paged xml");
    fx.run(&["xml"])
        .code(2)
        .golden("paged xml", "usage-no-subcommand");
}

#[test]
fn xml_import() {
    covers!("cli:paged xml import");
    let fx = Fx::new("xml-import");
    tagged(&fx);
    fx.write("bad.xml", "<Root>\n  <Headline>x</Root>\n");
    fx.help("paged xml import");
    fx.run(&["xml", "import", "t.idml", "data.xml"])
        .code(2)
        .golden("paged xml import", "usage-no-out");
    fx.run(&["xml", "import", "t.idml", "bad.xml", "-o", "out.paged"])
        .code(1)
        .golden("paged xml import", "input-malformed");
    fx.run(&["xml", "import", "t.idml", "data.xml", "-o", "out.paged"])
        .code(0)
        .golden("paged xml import", "merged");
    fx.run(&["xml", "export", "out.paged", "-o", "out.xml"])
        .code(0);
    assert_eq!(
        String::from_utf8(fx.read("out.xml")).unwrap(),
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Root>\
<Headline label=\"Headline\" maxLength=\"40\" required=\"true\">Autumn Sale</Headline>\
<Photo label=\"Product photo\"></Photo>\
<Letter>Dear <Name label=\"First name\">Grace</Name>, now only <Price maxLength=\"8\">5.00</Price>!</Letter>\
<Folio>Folio</Folio><Extra a=\"1\">more</Extra></Root>\n"
    );
}

#[test]
fn xml_place() {
    covers!("cli:paged xml place");
    let fx = Fx::new("xml-place");
    tagged(&fx);
    fx.help("paged xml place");
    fx.run(&["xml", "place", "t.idml", "di2i5i1", "textFrame:tfHead"])
        .code(2)
        .golden("paged xml place", "usage-no-out");
    fx.run(&[
        "xml",
        "place",
        "t.idml",
        "di2i5i1",
        "textFrame:tfHead",
        "-o",
        "out.paged",
    ])
    .code(1)
    .golden("paged xml place", "input-frame-tagged");
    fx.run(&[
        "xml",
        "place",
        "t.idml",
        "di2i4",
        "rectangle:rLogo",
        "-o",
        "out.paged",
    ])
    .code(0)
    .golden("paged xml place", "placed");
}

#[test]
fn xml_export() {
    covers!("cli:paged xml export");
    let fx = Fx::new("xml-export");
    tagged(&fx);
    fx.help("paged xml export");
    fx.run(&["xml", "export", "t.idml"])
        .code(2)
        .golden("paged xml export", "usage-no-out");
    fx.run(&["xml", "export", "t.idml", "--from", "nope", "-o", "out.xml"])
        .code(1)
        .golden("paged xml export", "input-no-such-element");
    fx.run(&[
        "xml", "export", "t.idml", "--from", "di2i5", "-o", "out.xml",
    ])
    .code(0)
    .golden("paged xml export", "letter");
    assert_eq!(
        String::from_utf8(fx.read("out.xml")).unwrap(),
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Letter>Dear \
<Name label=\"First name\">Ada</Name>, your price is <Price maxLength=\"8\">9.99</Price> today.\
</Letter>\n"
    );
}

#[test]
fn xml_xpath() {
    covers!("cli:paged xml xpath");
    let fx = Fx::new("xml-xpath");
    tagged(&fx);
    fx.help("paged xml xpath");
    fx.run(&["xml", "xpath", "t.idml"])
        .code(2)
        .golden("paged xml xpath", "usage-no-expression");
    fx.run(&["xml", "xpath", "t.idml", "count(//Name)"])
        .code(1)
        .golden("paged xml xpath", "input-outside-the-subset");
    fx.run(&[
        "xml",
        "xpath",
        "t.idml",
        "//Letter/*[@label] | //Price/text()",
    ])
    .code(0)
    .golden("paged xml xpath", "text");
    fx.run(&[
        "xml",
        "xpath",
        "t.idml",
        "@*",
        "--context",
        "di2i3",
        "--json",
    ])
    .code(0)
    .golden("paged xml xpath", "json");
}
