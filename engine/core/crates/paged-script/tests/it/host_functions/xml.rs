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

//! The XML structure (engine ADR 1002): tags, the elements tagging items,
//! stories and ranges, and their attributes. Tagging marks a template's
//! fields, so these rows run as the template's author.

use super::*;

/// The tagged fixture, in an author's session.
fn tagged() -> CanvasModel {
    let bytes = paged_gen::fixtures::tagged_template_idml();
    let mut m = CanvasModel::load("xml", &bytes, CanvasOptions::default()).expect("load");
    m.set_session_policy(paged_template::SessionPolicy {
        role: paged_template::Role::Author,
        overrides: vec![],
    });
    m
}

#[test]
fn create_xml_tag() {
    covers!("script:paged.createXmlTag");
    let mut m = tagged();
    throws(&mut m, "paged.createXmlTag(Symbol('t'))", SYMBOL_TO_STRING);
    refuses(&mut m, "paged.createXmlTag('two words')", "false");
    refuses(&mut m, "paged.createXmlTag('Headline')", "false");
    writes(&mut m, "paged.createXmlTag('Caption', 'Red')", "true");
}

#[test]
fn delete_xml_tag() {
    covers!("script:paged.deleteXmlTag");
    let mut m = tagged();
    refuses(&mut m, "paged.deleteXmlTag('Headline')", "false");
    refuses(&mut m, "paged.deleteXmlTag('Nope')", "false");
    ok(&mut m, "paged.createXmlTag('Caption')");
    writes(&mut m, "paged.deleteXmlTag('Caption')", "true");
}

#[test]
fn tag_item() {
    covers!("script:paged.tagItem");
    let mut m = tagged();
    throws(
        &mut m,
        "paged.tagItem(Symbol('i'), 'Logo')",
        SYMBOL_TO_STRING,
    );
    refuses(&mut m, "paged.tagItem('nope', 'Logo')", "false");
    refuses(&mut m, "paged.tagItem('rPhoto', 'two words')", "false");
    writes(&mut m, "paged.tagItem('rLogo', 'Logo', 'dxLogo')", "true");
}

#[test]
fn untag_item() {
    covers!("script:paged.untagItem");
    let mut m = tagged();
    refuses(&mut m, "paged.untagItem('rLogo')", "false");
    writes(&mut m, "paged.untagItem('tfHead')", "true");
}

#[test]
fn tag_range() {
    covers!("script:paged.tagRange");
    let mut m = tagged();
    refuses(&mut m, "paged.tagRange('sHead', 7, 99, 'Season')", "false");
    refuses(&mut m, "paged.tagRange('nope', 0, 1, 'Season')", "false");
    writes(&mut m, "paged.tagRange('sHead', 7, 11, 'Season')", "true");
}

#[test]
fn untag_range() {
    covers!("script:paged.untagRange");
    let mut m = tagged();
    refuses(&mut m, "paged.untagRange('di2i3')", "false");
    writes(&mut m, "paged.untagRange('di2i5i1')", "true");
}

#[test]
fn set_xml_attribute() {
    covers!("script:paged.setXmlAttribute");
    let mut m = tagged();
    refuses(
        &mut m,
        "paged.setXmlAttribute('nope', 'label', 'x')",
        "false",
    );
    writes(
        &mut m,
        "paged.setXmlAttribute('di2i4', 'label', 'Hero')",
        "true",
    );
    writes(&mut m, "paged.setXmlAttribute('di2i4', 'label')", "true");
}

// ---- engine ADR 1358: the structure as one tree --------------------------

#[test]
fn xml_tags() {
    covers!("script:paged.xmlTags");
    let mut m = tagged();
    let out = reads(&mut m, "JSON.stringify(paged.xmlTags().slice(0, 2))");
    assert_eq!(
        last_line(&out),
        r#"[{"color":"LightBlue","name":"Root"},{"color":"Red","name":"Headline"}]"#
    );
}

#[test]
fn xml_element() {
    covers!("script:paged.xmlElement");
    let mut m = tagged();
    let root = json_of(&reads(&mut m, "JSON.stringify(paged.xmlElement())"));
    assert_eq!(root["tag"], "Root");
    assert_eq!(root["children"][2], "di2i5");
    let letter = json_of(&reads(&mut m, "JSON.stringify(paged.xmlElement('di2i5'))"));
    assert_eq!(letter["text"], "Dear Ada, your price is 9.99 today.");
    assert_eq!(letter["placed"]["kind"], "story");
    assert_eq!(letter["parent"], root["id"]);
    let name = json_of(&reads(
        &mut m,
        "JSON.stringify(paged.xmlElement('di2i5i1'))",
    ));
    assert_eq!(name["placed"]["kind"], "range");
    assert_eq!(name["attributes"][0]["value"], "First name");
    assert_eq!(
        last_line(&reads(&mut m, "paged.xmlElement('nope')")),
        "null"
    );
}

#[test]
fn insert_xml_element() {
    covers!("script:paged.insertXmlElement");
    let mut m = tagged();
    throws(
        &mut m,
        "paged.insertXmlElement('nope', 'item')",
        "xmlRefused",
    );
    throws(
        &mut m,
        "paged.insertXmlElement(null, 'two words')",
        "not a tag name",
    );
    writes(
        &mut m,
        "typeof paged.insertXmlElement('di2i5', 'Note', ' PS')",
        "string",
    );
    writes(
        &mut m,
        "typeof paged.insertXmlElement(null, 'aside', 'kept', 0)",
        "string",
    );
}

#[test]
fn set_xml_text() {
    covers!("script:paged.setXmlText");
    let mut m = tagged();
    throws(&mut m, "paged.setXmlText('di2i4', 'x')", "page item");
    writes(&mut m, "paged.setXmlText('di2i5i1', 'Grace')", "true");
    ok(&mut m, "paged.setXmlText('di2i5i1', 'Grace')");
    let letter = json_of(&reads(&mut m, "JSON.stringify(paged.xmlElement('di2i5'))"));
    assert_eq!(letter["text"], "Dear Grace, your price is 9.99 today.");
}

#[test]
fn retag_xml_element() {
    covers!("script:paged.retagXmlElement");
    let mut m = tagged();
    throws(&mut m, "paged.retagXmlElement('nope', 'X')", "xmlRefused");
    writes(
        &mut m,
        "paged.retagXmlElement('di2i5i1', 'Recipient')",
        "true",
    );
}

#[test]
fn remove_xml_element() {
    covers!("script:paged.removeXmlElement");
    let mut m = tagged();
    throws(
        &mut m,
        "paged.removeXmlElement(paged.xmlElement().id)",
        "root",
    );
    writes(&mut m, "paged.removeXmlElement('di2i5i2')", "true");
}

#[test]
fn untag_xml_element() {
    covers!("script:paged.untagXmlElement");
    let mut m = tagged();
    throws(&mut m, "paged.untagXmlElement('nope')", "xmlRefused");
    writes(&mut m, "paged.untagXmlElement('di2i5i1')", "true");
}

#[test]
fn markup_item() {
    covers!("script:paged.markupItem");
    let mut m = tagged();
    throws(&mut m, "paged.markupItem('rPhoto', 'di2i5i1')", "tagged by");
    ok(&mut m, "paged.untagItem('rLogo')");
    let id = ok(&mut m, "paged.insertXmlElement(null, 'Logo')");
    writes(
        &mut m,
        &format!("paged.markupItem('rectangle:rLogo', '{}')", last_line(&id)),
        "true",
    );
}

#[test]
fn place_xml() {
    covers!("script:paged.placeXml");
    let mut m = tagged();
    throws(&mut m, "paged.placeXml('di2i5i1', 'tfBody')", "tagged by");
    ok(&mut m, "paged.untagItem('tfHead')");
    let id = ok(
        &mut m,
        "paged.insertXmlElement(null, 'item', 'Placed text')",
    );
    writes(
        &mut m,
        &format!(
            "paged.placeXml('{}', 'textFrame:tfHead').picture",
            last_line(&id)
        ),
        "false",
    );
}

/// Import, export and XPath read and write files: a document host's
/// (`paged-host`'s tests run them on the application host).
#[test]
fn import_export_and_xpath_need_a_host() {
    covers!("script:paged.importXml");
    covers!("script:paged.exportXml");
    covers!("script:paged.evaluateXPath");
    let mut m = tagged();
    for call in [
        "paged.importXml('<Root/>')",
        "paged.exportXml('/out/a.xml')",
        "paged.evaluateXPath('//Name')",
    ] {
        let e = err(&mut m, call);
        assert!(e.contains("noDocumentHost"), "{call}: {e}");
    }
    throws(
        &mut m,
        "paged.importXml('<Root/>', { mode: 'replace' })",
        "invalidOptions",
    );
}
