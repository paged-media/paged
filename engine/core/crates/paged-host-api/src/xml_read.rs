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

//! Engine ADR 1358 — an XML file read for import, and the text of an
//! ExtendScript `XML` object (engine ADR 1371): its root element, its
//! elements, attributes and text in order. Names lose their namespace
//! prefix; comments, processing instructions and the DOCTYPE are not kept
//! (entities it declares are expanded); CDATA is text.

/// An element of an imported file.
#[derive(Debug, Clone, PartialEq)]
pub struct Element {
    pub name: String,
    pub attributes: Vec<(String, String)>,
    pub parts: Vec<Part>,
}

/// A piece of an element's content.
#[derive(Debug, Clone, PartialEq)]
pub enum Part {
    Text(String),
    Element(Element),
}

impl Element {
    pub fn attribute(&self, name: &str) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }

    /// Its child elements, in order.
    pub fn children(&self) -> impl Iterator<Item = &Element> {
        self.parts.iter().filter_map(|p| match p {
            Part::Element(e) => Some(e),
            Part::Text(_) => None,
        })
    }

    /// Its own text, its children's left out.
    pub fn own_text(&self) -> String {
        self.parts
            .iter()
            .filter_map(|p| match p {
                Part::Text(t) => Some(t.as_str()),
                Part::Element(_) => None,
            })
            .collect()
    }
}

/// The root element of `xml`; a file that is not well-formed is refused
/// with the line and column where it breaks. With `ignore_whitespace`,
/// text that is only white space is dropped.
pub fn parse(xml: &str, ignore_whitespace: bool) -> Result<Element, String> {
    let options = roxmltree::ParsingOptions {
        allow_dtd: true,
        ..Default::default()
    };
    let doc = roxmltree::Document::parse_with_options(xml, options).map_err(|e| {
        let pos = e.pos();
        format!(
            "the XML is not well-formed: line {}, column {}: {e}",
            pos.row, pos.col
        )
    })?;
    Ok(element(doc.root_element(), ignore_whitespace))
}

fn element(node: roxmltree::Node, ignore_whitespace: bool) -> Element {
    let attributes = node
        .attributes()
        .map(|a| (a.name().to_string(), a.value().to_string()))
        .collect();
    let mut parts: Vec<Part> = Vec::new();
    for child in node.children() {
        if child.is_element() {
            parts.push(Part::Element(element(child, ignore_whitespace)));
        } else if child.is_text() {
            let text = child.text().unwrap_or_default();
            if text.is_empty() || (ignore_whitespace && text.trim().is_empty()) {
                continue;
            }
            match parts.last_mut() {
                Some(Part::Text(t)) => t.push_str(text),
                _ => parts.push(Part::Text(text.to_string())),
            }
        }
    }
    Element {
        name: node.tag_name().name().to_string(),
        attributes,
        parts,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elements_attributes_and_text_are_read_in_order() {
        let xml = "<?xml version=\"1.0\"?>\n<!DOCTYPE catalog [<!ENTITY co \"Acme &amp; Co\">]>\n\
<catalog xmlns:x=\"urn:x\"><!-- a note --><?pi data?><item sku=\"A1\" x:id=\"7\">Chair &co;</item>\n\
<item><![CDATA[<b>]]></item></catalog>";
        let root = parse(xml, false).unwrap();
        assert_eq!(root.name, "catalog");
        let items: Vec<&Element> = root.children().collect();
        assert_eq!(items[0].attribute("sku"), Some("A1"));
        assert_eq!(items[0].attribute("id"), Some("7"));
        assert_eq!(items[0].own_text(), "Chair Acme & Co");
        assert_eq!(items[1].own_text(), "<b>");
        assert_eq!(
            root.parts.len(),
            3,
            "the line break between the items is text"
        );
        assert_eq!(parse(xml, true).unwrap().parts.len(), 2);
    }

    #[test]
    fn a_malformed_file_is_refused_with_its_line_and_column() {
        let err = parse("<list>\n  <item>\n  </list>", false).unwrap_err();
        assert!(err.contains("line 3, column"), "{err}");
    }
}
