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

//! Engine ADR 1500 — the fonts a document declares (`Resources/Fonts.xml`):
//! per `<FontFamily>` each `<Font>` InDesign recorded, with its style, its
//! PostScript name and its status (`Installed`, `NotAvailable`, `Fauxed`,
//! `Substituted`, `Unknown`) as the document last saw it. Composite fonts
//! and anything else the part holds are passed over.

use quick_xml::events::Event;

use crate::util::{attr, attr_unescaped};
use crate::ParseError;

/// One `<Font>` of `Resources/Fonts.xml`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DeclaredFont {
    /// Its `<FontFamily Name>` (or its own `FontFamily`).
    pub family: String,
    /// `FontStyleName`.
    pub style: Option<String>,
    /// `PostScriptName`.
    pub post_script_name: Option<String>,
    /// `Status`, as InDesign wrote it.
    pub status: Option<String>,
    /// `FontType` (`OpenTypeCFF`, `TrueType`, …).
    pub font_type: Option<String>,
}

/// The `<Font>`s of `Resources/Fonts.xml`, in document order.
pub fn parse_fonts_part(xml: &[u8]) -> Result<Vec<DeclaredFont>, ParseError> {
    let mut reader = quick_xml::Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut out = Vec::new();
    let mut family: Option<String> = None;
    loop {
        match reader.read_event_into(&mut buf)? {
            Event::Start(e) if e.name().as_ref() == b"FontFamily" => {
                family = attr_unescaped(&e, b"Name");
            }
            Event::End(e) if e.name().as_ref() == b"FontFamily" => family = None,
            Event::Start(e) | Event::Empty(e) if e.name().as_ref() == b"Font" => {
                let Some(name) = family.clone().or_else(|| attr_unescaped(&e, b"FontFamily"))
                else {
                    continue;
                };
                out.push(DeclaredFont {
                    family: name,
                    style: attr_unescaped(&e, b"FontStyleName"),
                    post_script_name: attr(&e, b"PostScriptName"),
                    status: attr(&e, b"Status"),
                    font_type: attr(&e, b"FontType"),
                });
            }
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_each_font_of_each_family_with_its_status() {
        let xml = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<idPkg:Fonts xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="20.0">
  <FontFamily Self="di1" Name="Minion Pro">
    <Font Self="di1a" FontFamily="Minion Pro" Name="Minion Pro Regular" PostScriptName="MinionPro-Regular" Status="Installed" FontStyleName="Regular" FontType="OpenTypeCFF"/>
    <Font Self="di1b" FontFamily="Minion Pro" Name="Minion Pro Bold" PostScriptName="MinionPro-Bold" Status="NotAvailable" FontStyleName="Bold" FontType="OpenTypeCFF"/>
  </FontFamily>
  <CompositeFont Self="cf1" Name="Mixed"><CompositeFontEntry Self="cf1a" Name="$ID/Alphabetic" FontStyle="Regular"/></CompositeFont>
</idPkg:Fonts>"#;
        let fonts = parse_fonts_part(xml).expect("parse");
        assert_eq!(fonts.len(), 2);
        assert_eq!(fonts[0].family, "Minion Pro");
        assert_eq!(fonts[0].style.as_deref(), Some("Regular"));
        assert_eq!(
            fonts[0].post_script_name.as_deref(),
            Some("MinionPro-Regular")
        );
        assert_eq!(fonts[0].status.as_deref(), Some("Installed"));
        assert_eq!(fonts[1].status.as_deref(), Some("NotAvailable"));
        assert_eq!(fonts[1].font_type.as_deref(), Some("OpenTypeCFF"));
    }
}
