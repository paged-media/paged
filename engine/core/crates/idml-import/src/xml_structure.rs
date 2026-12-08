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

//! D-02 — a document's XML structure, as InDesign 20.0.1 writes it (core
//! `xml-structure-probe`): the tags in `XML/Tags.xml`, the element tree in
//! `XML/BackingStory.xml`, and in each story the element that tags it with
//! the elements tagging its ranges. Read as trees of `<XMLElement Self
//! MarkupTag XMLContent>` with their `<XMLAttribute Name Value>`s; whatever
//! else a part holds is passed over.

use paged_model::{XmlElement, XmlTag};
use quick_xml::events::{BytesStart, Event};

use crate::util::attr;
use crate::ParseError;

/// The `<XMLTag>`s of `XML/Tags.xml`, with their `TagColor`.
pub fn parse_tags(xml: &[u8]) -> Result<Vec<XmlTag>, ParseError> {
    let mut reader = quick_xml::Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut out: Vec<XmlTag> = Vec::new();
    let mut in_color = false;
    loop {
        match reader.read_event_into(&mut buf)? {
            Event::Start(e) | Event::Empty(e) if e.name().as_ref() == b"XMLTag" => {
                out.push(XmlTag {
                    self_id: attr(&e, b"Self").unwrap_or_default(),
                    name: attr(&e, b"Name").unwrap_or_default(),
                    color: None,
                });
            }
            Event::Start(e) if e.name().as_ref() == b"TagColor" => in_color = true,
            Event::End(e) if e.name().as_ref() == b"TagColor" => in_color = false,
            Event::Text(t) if in_color => {
                if let (Some(tag), Ok(text)) = (out.last_mut(), t.decode()) {
                    let text = text.trim();
                    if !text.is_empty() {
                        tag.color = Some(text.to_string());
                    }
                }
            }
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    Ok(out)
}

/// The outermost `<XMLElement>`s of a story part, each with its subtree: the
/// element that tags a story. The story's text is the story's own.
pub fn parse_elements(xml: &[u8]) -> Result<Vec<XmlElement>, ParseError> {
    parse(xml, false)
}

/// The back story's root element and its tree (`XML/BackingStory.xml`),
/// with the text its elements hold there (engine ADR 1358): an element's
/// text before its first child is its `text`, after a child that child's
/// `tail`; a `<Br />` is a paragraph break (`\n`). InDesign's U+FEFF
/// markers are not text.
pub fn parse_backing_story(xml: &[u8]) -> Result<Vec<XmlElement>, ParseError> {
    parse(xml, true)
}

/// Appends `s` to the text the innermost open element holds at this point:
/// its own before its first child, its last child's tail after one.
fn push_text(stack: &mut [XmlElement], s: &str) {
    let Some(el) = stack.last_mut() else {
        return;
    };
    let s: String = s.chars().filter(|c| *c != '\u{FEFF}').collect();
    if s.is_empty() {
        return;
    }
    let slot = match el.children.last_mut() {
        Some(child) => &mut child.tail,
        None => &mut el.text,
    };
    slot.get_or_insert_with(String::new).push_str(&s);
}

fn parse(xml: &[u8], with_text: bool) -> Result<Vec<XmlElement>, ParseError> {
    let mut reader = quick_xml::Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut roots: Vec<XmlElement> = Vec::new();
    let mut stack: Vec<XmlElement> = Vec::new();
    let mut in_content = false;
    let attach =
        |el: XmlElement, stack: &mut Vec<XmlElement>, roots: &mut Vec<XmlElement>| match stack
            .last_mut()
        {
            Some(parent) => parent.children.push(el),
            None => roots.push(el),
        };
    loop {
        match reader.read_event_into(&mut buf)? {
            Event::Start(e) if e.name().as_ref() == b"XMLElement" => stack.push(element(&e)),
            Event::Empty(e) if e.name().as_ref() == b"XMLElement" => {
                attach(element(&e), &mut stack, &mut roots)
            }
            Event::End(e) if e.name().as_ref() == b"XMLElement" => {
                if let Some(el) = stack.pop() {
                    attach(el, &mut stack, &mut roots);
                }
            }
            Event::Start(e) | Event::Empty(e) if e.name().as_ref() == b"XMLAttribute" => {
                if let Some(el) = stack.last_mut() {
                    el.attributes.push((
                        attr(&e, b"Name").unwrap_or_default(),
                        attr(&e, b"Value").unwrap_or_default(),
                    ));
                }
            }
            Event::Start(e) if with_text && e.name().as_ref() == b"Content" => in_content = true,
            Event::End(e) if e.name().as_ref() == b"Content" => in_content = false,
            Event::Start(e) | Event::Empty(e) if with_text && e.name().as_ref() == b"Br" => {
                push_text(&mut stack, "\n")
            }
            Event::Text(t) if in_content => {
                let text = t.decode().map_err(quick_xml::Error::from)?;
                push_text(&mut stack, &text);
            }
            Event::GeneralRef(r) if in_content => {
                // A reference inside `<Content>` (`&#xFEFF;`, `&amp;`):
                // quick-xml reports it apart from the text around it.
                let name = String::from_utf8_lossy(r.as_ref());
                if let Ok(c) = quick_xml::escape::unescape(&format!("&{name};")) {
                    push_text(&mut stack, &c);
                }
            }
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    Ok(roots)
}

fn element(e: &BytesStart) -> XmlElement {
    XmlElement {
        self_id: attr(e, b"Self").unwrap_or_default(),
        tag: attr(e, b"MarkupTag").unwrap_or_default(),
        content: attr(e, b"XMLContent"),
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// InDesign 20.0.1's own parts (core `xml-structure-probe`).
    const TAGS: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<idPkg:Tags xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0">
	<XMLTag Self="XMLTag/Article" Name="Article">
		<Properties>
			<TagColor type="enumeration">Red</TagColor>
		</Properties>
	</XMLTag>
	<XMLTag Self="XMLTag/Root" Name="Root">
		<Properties>
			<TagColor type="enumeration">LightBlue</TagColor>
		</Properties>
	</XMLTag>
</idPkg:Tags>"#;

    const BACKING: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<idPkg:BackingStory xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0">
	<XmlStory Self="ub1" UserText="true">
		<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/$ID/NormalParagraphStyle">
			<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]">
				<XMLElement Self="di2" MarkupTag="XMLTag/Root">
					<XMLElement Self="di2i3" MarkupTag="XMLTag/Article" XMLContent="ue3" />
					<XMLElement Self="di2i5" MarkupTag="XMLTag/Figure" XMLContent="ufb">
						<XMLAttribute Self="di2i5XMLAttributenalt" Name="alt" Value="A grey box" />
					</XMLElement>
				</XMLElement>
				<Content>&#xFEFF;</Content>
			</CharacterStyleRange>
		</ParagraphStyleRange>
	</XmlStory>
</idPkg:BackingStory>"#;

    #[test]
    fn the_back_story_keeps_the_text_of_unplaced_elements() {
        let part = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<idPkg:BackingStory xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0">
	<XmlStory Self="ub1" UserText="true">
		<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/$ID/NormalParagraphStyle">
			<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]">
				<XMLElement Self="di2" MarkupTag="XMLTag/Root">
					<XMLElement Self="di2i3" MarkupTag="XMLTag/title">
						<Content>Spring </Content>
						<XMLElement Self="di2i3i4" MarkupTag="XMLTag/em">
							<Content>sale</Content>
						</XMLElement>
						<Content> &amp; more</Content>
						<Br />
						<Content>today&#xFEFF;</Content>
					</XMLElement>
					<XMLElement Self="di2i5" MarkupTag="XMLTag/Story" XMLContent="ue3" />
				</XMLElement>
				<Content>&#xFEFF;</Content>
			</CharacterStyleRange>
		</ParagraphStyleRange>
	</XmlStory>
</idPkg:BackingStory>"#;
        let root = parse_backing_story(part).unwrap().remove(0);
        let title = &root.children[0];
        assert_eq!(title.text.as_deref(), Some("Spring "));
        assert_eq!(title.children[0].text.as_deref(), Some("sale"));
        assert_eq!(title.children[0].tail.as_deref(), Some(" & more\ntoday"));
        assert_eq!(root.children[1].text, None);
        assert_eq!(root.text, None);
        // A story part's elements carry no text of their own.
        assert_eq!(parse_elements(part).unwrap()[0].children[0].text, None);
    }

    #[test]
    fn tags_are_read_with_their_colours() {
        let tags = parse_tags(TAGS).unwrap();
        assert_eq!(tags.len(), 2);
        assert_eq!(tags[0].self_id, "XMLTag/Article");
        assert_eq!(tags[0].name, "Article");
        assert_eq!(tags[0].color.as_deref(), Some("Red"));
    }

    #[test]
    fn the_back_story_is_the_root_and_its_tree() {
        let roots = parse_elements(BACKING).unwrap();
        assert_eq!(roots.len(), 1);
        let root = &roots[0];
        assert_eq!(root.tag, "XMLTag/Root");
        assert_eq!(root.children.len(), 2);
        assert_eq!(root.children[0].content.as_deref(), Some("ue3"));
        let fig = &root.children[1];
        assert_eq!(fig.tag, "XMLTag/Figure");
        assert_eq!(
            fig.attributes,
            vec![("alt".to_string(), "A grey box".to_string())]
        );
    }
}
