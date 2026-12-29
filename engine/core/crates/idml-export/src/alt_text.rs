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

//! Alternative texts (engine ADR 1532), as InDesign spells them: an item's
//! `<ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="…">`.
//! An item whose text the model did not change keeps its source bytes, and
//! so does everything else such an element says.

use std::collections::HashMap;
use std::io::Cursor;

use quick_xml::events::{BytesEnd, BytesStart, Event};
use quick_xml::{Reader, Writer};

use idml_import::{AnchoredFrame, Paragraph, Spread};

use crate::rewrite::{attr_value, emit_empty_with_attrs, is_page_item_name, patch_start, Patch};

const ELEMENT: &str = "ObjectExportOption";

/// Every item of a part, by `Self`, with its text.
pub(crate) type Texts<'a> = HashMap<&'a str, Option<&'a str>>;

pub(crate) fn of_spread(spread: &Spread) -> Texts<'_> {
    let ids = (spread.text_frames.iter().map(|f| &f.self_id))
        .chain(spread.rectangles.iter().map(|f| &f.self_id))
        .chain(spread.ovals.iter().map(|f| &f.self_id))
        .chain(spread.polygons.iter().map(|f| &f.self_id))
        .chain(spread.graphic_lines.iter().map(|f| &f.self_id))
        .chain(spread.groups.iter().map(|g| &g.self_id));
    ids.flatten()
        .map(|id| (id.as_str(), spread.alt_texts.get(id).map(String::as_str)))
        .collect()
}

pub(crate) fn of_story(paragraphs: &[Paragraph]) -> Texts<'_> {
    fn frames<'a>(list: &'a [AnchoredFrame], out: &mut Texts<'a>) {
        for f in list {
            if let Some(id) = &f.self_id {
                out.insert(id, f.alt_text.as_deref());
            }
            frames(&f.children, out);
        }
    }
    fn walk<'a>(paragraphs: &'a [Paragraph], out: &mut Texts<'a>) {
        for p in paragraphs {
            frames(&p.anchored_frames, out);
            for cell in p.table.iter().flat_map(|t| &t.cells) {
                walk(&cell.paragraphs, out);
            }
            for note in &p.footnotes {
                walk(&note.paragraphs, out);
            }
        }
    }
    let mut out = Texts::new();
    walk(paragraphs, &mut out);
    out
}

/// `part` with the model's texts; `None` when it says them already.
pub(crate) fn rewrite(part: &[u8], texts: &Texts) -> Result<Option<Vec<u8>>, quick_xml::Error> {
    const CUSTOM: &[u8] = b"SourceCustom";
    if texts.values().all(Option::is_none) && !part.windows(CUSTOM.len()).any(|w| w == CUSTOM) {
        return Ok(None);
    }
    let source = idml_import::item_alt_texts(part)?;
    let changed: Texts = texts
        .iter()
        .filter(|(id, text)| source.get(**id).and_then(Option::as_deref) != **text)
        .map(|(id, text)| (*id, *text))
        .collect();
    if changed.is_empty() {
        return Ok(None);
    }

    let mut reader = Reader::from_reader(part);
    let mut writer = Writer::new(Cursor::new(Vec::new()));
    let mut buf = Vec::new();
    // Per open element: an item's new text, and whether it is still to be
    // written (its source has no element to patch).
    let mut open: Vec<Option<(Option<&str>, bool)>> = Vec::new();
    loop {
        let event = reader.read_event_into(&mut buf)?;
        let item = match &event {
            Event::Start(e) | Event::Empty(e) if is_page_item_name(e.name().as_ref()) => {
                attr_value(e, b"Self").and_then(|id| {
                    let text = *changed.get(id.as_str())?;
                    Some((text, text.is_some() && !source.contains_key(&id)))
                })
            }
            _ => None,
        };
        // The element goes after the item's `<Properties>`, or first.
        let is_properties = matches!(&event, Event::Start(e) | Event::Empty(e)
            if e.name().as_ref() == b"Properties");
        let first_child = matches!(event, Event::Start(_) | Event::Empty(_) | Event::End(_));
        if let Some(Some((Some(text), due @ true))) = open.last_mut() {
            if first_child && !is_properties {
                write(&mut writer, text)?;
                *due = false;
            }
        }
        match &event {
            Event::Eof => break,
            Event::Start(e) => {
                match open.last() {
                    Some(Some((text, _))) if e.name().as_ref() == ELEMENT.as_bytes() => {
                        writer.write_event(Event::Start(patch(e, *text)?))?;
                    }
                    _ => writer.write_event(event.borrow())?,
                }
                open.push(item);
            }
            Event::Empty(e) => match (item, open.last()) {
                (Some((Some(text), true)), _) => {
                    let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                    writer.write_event(Event::Start(e.borrow()))?;
                    write(&mut writer, text)?;
                    writer.write_event(Event::End(BytesEnd::new(name)))?;
                }
                (_, Some(Some((text, _)))) if e.name().as_ref() == ELEMENT.as_bytes() => {
                    writer.write_event(Event::Empty(patch(e, *text)?))?;
                }
                _ => writer.write_event(event.borrow())?,
            },
            Event::End(_) => {
                open.pop();
                writer.write_event(event.borrow())?;
            }
            _ => writer.write_event(event.borrow())?,
        }
        buf.clear();
    }
    Ok(Some(writer.into_inner().into_inner()))
}

fn attributes(text: Option<&str>) -> [(&'static str, String); 2] {
    let (source, text) = match text {
        Some(text) => ("SourceCustom", text),
        None => ("SourceXMLStructure", "$ID/"),
    };
    [
        ("AltTextSourceType", source.to_string()),
        ("CustomAltText", text.to_string()),
    ]
}

fn patch(e: &BytesStart, text: Option<&str>) -> Result<BytesStart<'static>, quick_xml::Error> {
    let attributes = attributes(text);
    let of = |key: &[u8]| {
        let (_, v) = attributes.iter().find(|(k, _)| k.as_bytes() == key)?;
        Some(Patch::Set(v.clone()))
    };
    patch_start(e, |key, _| of(key), &attributes)
}

fn write(writer: &mut Writer<Cursor<Vec<u8>>>, text: &str) -> Result<(), quick_xml::Error> {
    emit_empty_with_attrs(writer, ELEMENT, &attributes(Some(text)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rewritten(part: &str, texts: &[(&str, Option<&str>)]) -> Option<String> {
        let texts = texts.iter().copied().collect();
        let out = rewrite(part.as_bytes(), &texts).unwrap()?;
        Some(String::from_utf8(out).unwrap())
    }

    #[test]
    fn a_new_text_stands_after_the_items_properties() {
        let part = r#"<Spread><Rectangle Self="a"><Properties><Label/></Properties><Image Self="i"/></Rectangle><Oval Self="b"/><Group Self="g"><Oval Self="c"></Oval></Group></Spread>"#;
        let texts = [
            ("a", Some("A \"mill\"")),
            ("b", Some("B")),
            ("c", Some("C")),
            ("g", Some("G")),
        ];
        assert_eq!(
            rewritten(part, &texts).unwrap(),
            r#"<Spread><Rectangle Self="a"><Properties><Label/></Properties><ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="A &quot;mill&quot;"/><Image Self="i"/></Rectangle><Oval Self="b"><ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="B"/></Oval><Group Self="g"><ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="G"/><Oval Self="c"><ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="C"/></Oval></Group></Spread>"#
        );
    }

    #[test]
    fn a_changed_text_keeps_what_else_the_element_says() {
        let part = r#"<Spread><Oval Self="a"><Properties/><ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="old" ApplyTagType="TagArtifact"><Properties/></ObjectExportOption></Oval><Oval Self="b"><ObjectExportOption AltTextSourceType="SourceXMLStructure" CustomAltText="$ID/"/></Oval></Spread>"#;
        assert_eq!(rewritten(part, &[("a", Some("old")), ("b", None)]), None);
        assert_eq!(
            rewritten(part, &[("a", None), ("b", Some("new"))]).unwrap(),
            r#"<Spread><Oval Self="a"><Properties/><ObjectExportOption AltTextSourceType="SourceXMLStructure" CustomAltText="$ID/" ApplyTagType="TagArtifact"><Properties/></ObjectExportOption></Oval><Oval Self="b"><ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="new"/></Oval></Spread>"#
        );
        // An item the model does not hold (an inactive state's) is left alone.
        assert_eq!(rewritten(part, &[("c", None)]), None);
    }
}
