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

//! A page item's alternative text (engine ADR 1532): InDesign's
//! `<ObjectExportOption AltTextSourceType="SourceCustom" CustomAltText="…">`,
//! a child of the item in a spread and of an anchored one in a story. An
//! item whose text comes from its XML element or its picture's metadata has
//! none of its own.

use std::collections::HashMap;

use quick_xml::events::{BytesStart, Event};

use crate::util::{attr, attr_unescaped, decode_aid_escapes, NAMED_ITEM_KINDS};

/// The items of a spread or story part that carry an `<ObjectExportOption>`,
/// by `Self`, with the text it gives; `None` where it gives none.
pub fn item_alt_texts(xml: &[u8]) -> Result<HashMap<String, Option<String>>, quick_xml::Error> {
    let mut texts = HashMap::new();
    let mut reader = quick_xml::Reader::from_reader(xml);
    let mut buf = Vec::new();
    // Per open element, the `Self` of a page item.
    let mut open: Vec<Option<String>> = Vec::new();
    loop {
        let event = reader.read_event_into(&mut buf)?;
        if let Event::Start(e) | Event::Empty(e) = &event {
            if e.name().as_ref() == b"ObjectExportOption" {
                if let Some(Some(item)) = open.last() {
                    texts.insert(item.clone(), custom_text(e));
                }
            }
        }
        match &event {
            Event::Start(e) => open.push(
                (NAMED_ITEM_KINDS.contains(&e.name().as_ref())
                    || e.name().as_ref() == b"EndnoteTextFrame")
                    .then(|| attr(e, b"Self"))
                    .flatten(),
            ),
            Event::End(_) => {
                open.pop();
            }
            Event::Eof => return Ok(texts),
            _ => {}
        }
        buf.clear();
    }
}

fn custom_text(e: &BytesStart) -> Option<String> {
    if attr(e, b"AltTextSourceType").as_deref() != Some("SourceCustom") {
        return None;
    }
    let text = attr_unescaped(e, b"CustomAltText")?;
    let text = decode_aid_escapes(&text).into_owned();
    (!text.is_empty() && text != "$ID/").then_some(text)
}

/// The texts of a part that has any: [`item_alt_texts`] reads the part a
/// second time, which InDesign's usual options do not need.
pub(crate) fn texts(xml: &[u8]) -> Result<HashMap<String, String>, quick_xml::Error> {
    const CUSTOM: &[u8] = b"SourceCustom";
    if !xml.windows(CUSTOM.len()).any(|w| w == CUSTOM) {
        return Ok(HashMap::new());
    }
    let all = item_alt_texts(xml)?;
    Ok(all.into_iter().filter_map(|(k, v)| Some((k, v?))).collect())
}
