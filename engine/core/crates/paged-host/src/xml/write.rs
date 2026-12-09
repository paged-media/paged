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

//! Engine ADR 1358 — the structure written as an XML file: the
//! declaration, then the element exported with its attributes and its
//! content in order, the text of placed stories included (paragraph ends
//! as `\n`); an element tagging a placed picture carries the picture's
//! link as `href`. UTF-8; `characterReferences` writes what is not ASCII
//! as character references.

use paged_canvas::xml_view::{Placed, XmlNode, XmlPart};
use paged_host_api::XmlExportOptions;

use crate::link::link_path;

/// The XML file of `node` and what it holds.
pub fn write(node: &XmlNode, options: &XmlExportOptions) -> String {
    let mut out = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n");
    element(&mut out, node, options);
    out.push('\n');
    out
}

/// A picture's link as a `file:` URL (`file:///…`), a link that is no
/// file path as it is.
fn href(link: &str) -> String {
    match link_path(link) {
        Some(path) if path.is_absolute() => {
            format!("file://{}", path.to_string_lossy().replace('\\', "/"))
        }
        _ => link.to_string(),
    }
}

fn element(out: &mut String, node: &XmlNode, options: &XmlExportOptions) {
    let link = match &node.placed {
        Placed::Item {
            href: Some(link), ..
        } => Some(href(link)),
        _ => None,
    };
    out.push('<');
    out.push_str(&node.tag);
    for (k, v) in &node.attributes {
        if k == "href" && link.is_some() {
            continue;
        }
        attribute(out, k, v, options);
    }
    if let Some(link) = &link {
        attribute(out, "href", link, options);
    }
    out.push('>');
    for part in &node.parts {
        match part {
            XmlPart::Text(t) => escape(out, t, false, options),
            XmlPart::Element(e) => element(out, e, options),
        }
    }
    out.push_str("</");
    out.push_str(&node.tag);
    out.push('>');
}

fn attribute(out: &mut String, name: &str, value: &str, options: &XmlExportOptions) {
    out.push(' ');
    out.push_str(name);
    out.push_str("=\"");
    escape(out, value, true, options);
    out.push('"');
}

/// `text` escaped by the one owner of XML escaping (`paged_fmt::xml`): an
/// attribute keeps its line breaks as references; InDesign's marker of an
/// element's place in the text is dropped; with `characterReferences`, every
/// character past ASCII is written as a reference.
fn escape(out: &mut String, text: &str, attribute: bool, options: &XmlExportOptions) {
    let text: String = text.chars().filter(|c| *c != '\u{FEFF}').collect();
    let escaped = if attribute {
        let e = paged_fmt::xml::AttrEscape {
            whitespace_refs: true,
            ..Default::default()
        };
        paged_fmt::xml::escape_attr_with(&text, e).into_owned()
    } else {
        paged_fmt::xml::escape_text(&text)
    };
    for c in escaped.chars() {
        if options.character_references && !c.is_ascii() {
            out.push_str(&format!("&#x{:X};", c as u32));
        } else {
            out.push(c);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elements_text_and_links_are_written() {
        let mut photo = XmlNode::new("photo");
        photo.placed = Placed::Item {
            item: "r1".into(),
            kind: "rectangle".into(),
            href: Some("file:/pictures/a%20b.png".into()),
        };
        photo.attributes.push(("href".into(), "old.png".into()));
        let mut item = XmlNode::new("item");
        item.attributes.push(("note".into(), "a \"b\" & c".into()));
        item.parts = vec![
            XmlPart::Text("Chair <1>\nnext ".into()),
            XmlPart::Element(photo),
            XmlPart::Text("Größe".into()),
        ];
        let out = write(&item, &XmlExportOptions::default());
        assert_eq!(
            out,
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n\
<item note=\"a &quot;b&quot; &amp; c\">Chair &lt;1&gt;\nnext \
<photo href=\"file:///pictures/a b.png\"></photo>Größe</item>\n"
        );
        let refs = XmlExportOptions {
            character_references: true,
            ..Default::default()
        };
        assert!(write(&item, &refs).contains("Gr&#xF6;&#xDF;e"));
    }
}
