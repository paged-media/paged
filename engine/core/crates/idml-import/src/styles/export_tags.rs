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

//! Export tagging (core ADR 182, engine ADR 1394): a style's
//! `<StyleExportTagMap>`s — a paragraph style's PDF tag, a character
//! style's tag and class for each export type.

use paged_model::export_tag::ExportTagMap;
use quick_xml::events::BytesStart;

use super::{CurrentStyle, StyleSheet};
use crate::util::attr;

/// One `<StyleExportTagMap>` of the style being read: a paragraph style
/// keeps its PDF one (the structure type a tagged PDF role-maps it to), a
/// character style every one.
pub(super) fn read_style_export_tag_map(
    e: &BytesStart,
    current: Option<CurrentStyle>,
    paragraph: Option<&str>,
    character: Option<&str>,
    out: &mut StyleSheet,
) {
    let export_type = attr(e, b"ExportType").unwrap_or_default();
    let tag = attr(e, b"ExportTag").filter(|t| !t.is_empty());
    match current {
        Some(CurrentStyle::Paragraph) if export_type == "PDF" => {
            if let Some(p) = paragraph.and_then(|id| out.paragraph_styles.get_mut(id)) {
                p.pdf_export_tag = tag;
            }
        }
        Some(CurrentStyle::Character) => {
            if let Some(c) = character.and_then(|id| out.character_styles.get_mut(id)) {
                c.export_tags.push(ExportTagMap {
                    export_type,
                    tag: tag.unwrap_or_default(),
                    class: attr(e, b"ExportClass").filter(|c| !c.is_empty()),
                });
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::super::parse_stylesheet;

    /// A paragraph style's PDF export tag, as InDesign 20.0.1 writes it
    /// (core `tagged-styles-probe`); the EPUB/HTML maps are not PDF's.
    #[test]
    fn a_paragraph_styles_pdf_export_tag_is_read() {
        let xml = br#"<idPkg:Styles xmlns:idPkg="x"><RootParagraphStyleGroup>
<ParagraphStyle Self="ParagraphStyle/Heading" Name="Heading" PointSize="16">
<StyleExportTagMap Self="udeStyleExportTagMapnEPUB" ExportType="EPUB" ExportTag="h2" ExportClass="" ExportAttributes="" SplitDocument="false" EmitCss="true" />
<StyleExportTagMap Self="udeStyleExportTagMapnPDF" ExportType="PDF" ExportTag="H1" ExportClass="" ExportAttributes="" SplitDocument="false" EmitCss="true" />
</ParagraphStyle>
<ParagraphStyle Self="ParagraphStyle/Body" Name="Body"><Properties><BasedOn type="string">$ID/[No paragraph style]</BasedOn></Properties></ParagraphStyle>
</RootParagraphStyleGroup></idPkg:Styles>"#;
        let sheet = parse_stylesheet(xml).expect("styles");
        assert_eq!(
            sheet.paragraph_styles["ParagraphStyle/Heading"]
                .pdf_export_tag
                .as_deref(),
            Some("H1")
        );
        assert_eq!(
            sheet.paragraph_styles["ParagraphStyle/Body"].pdf_export_tag,
            None
        );
    }

    /// A character style's maps, each export type with its tag and class.
    #[test]
    fn a_character_styles_export_tags_are_read() {
        let xml = br#"<idPkg:Styles xmlns:idPkg="x"><RootCharacterStyleGroup>
<CharacterStyle Self="CharacterStyle/Emph" Name="Emph">
<StyleExportTagMap Self="a" ExportType="EPUB" ExportTag="em" ExportClass="stress" ExportAttributes="" />
<StyleExportTagMap Self="b" ExportType="PDF" ExportTag="Span" ExportClass="" ExportAttributes="" />
</CharacterStyle>
</RootCharacterStyleGroup></idPkg:Styles>"#;
        let sheet = parse_stylesheet(xml).expect("styles");
        let tags = &sheet.character_styles["CharacterStyle/Emph"].export_tags;
        let got: Vec<_> = tags
            .iter()
            .map(|t| (t.export_type.as_str(), t.tag.as_str(), t.class.as_deref()))
            .collect();
        assert_eq!(got, [("EPUB", "em", Some("stress")), ("PDF", "Span", None)]);
    }
}
