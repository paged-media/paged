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

//! A blank Word document (doc ADR 633): the `.docx` a new document starts
//! from. It is a real Word file, so it opens, is edited and is saved as any
//! other: the styles a person picks from are in its `styles.xml`, and a save
//! patches this package.
//!
//! It looks as a new document looks in Word: Calibri 11 with 8 pt after a
//! paragraph, an inch of margin all round, and the built-in styles under the
//! names Word knows them by (Word shows `heading 1` in the reader's
//! language). Its pages have an empty header and an empty footer, so that
//! there is one to write in: the writer saves the headers a file has and
//! adds none.

use std::fmt::Write as _;

use paged_ooxml::drawingml::theme;
use paged_ooxml::{ContentTypes, OpcPackage, Relationships, CONTENT_TYPES_PART};
use serde::Deserialize;

/// The paper of a blank document.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Paper {
    /// 210 × 297 mm.
    A4,
    /// 8.5 × 11 in.
    Letter,
}

impl Paper {
    /// The paper used where `language` is spoken (`en-US`: Letter): that of
    /// the region the tag names. English alone is the browsers' name for
    /// American English; any other language without a region has A4.
    pub fn of_language(language: &str) -> Paper {
        const LETTER: [&str; 14] = [
            "US", "CA", "MX", "PH", "CL", "CO", "CR", "DO", "GT", "NI", "PA", "PR", "SV", "VE",
        ];
        let region = language.split(['-', '_']).skip(1).find(|p| p.len() == 2);
        let letter = match region {
            Some(r) => LETTER.iter().any(|l| l.eq_ignore_ascii_case(r)),
            None => language.eq_ignore_ascii_case("en"),
        };
        if letter {
            Paper::Letter
        } else {
            Paper::A4
        }
    }

    /// Width and height, in twips.
    fn twips(self) -> (u32, u32) {
        match self {
            Paper::A4 => (11906, 16838),
            Paper::Letter => (12240, 15840),
        }
    }
}

const NS_W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WML: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const DECL: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;

const BODY_FACE: &str = "Calibri";
const HEADING_FACE: &str = "Calibri Light";
/// The margin on every side, in twips: an inch.
const MARGIN: u32 = 1440;

/// The bytes of a blank `.docx` in `language` (a BCP 47 tag; what is none is
/// read as American English), on `paper`, or the paper of the language's
/// region.
pub fn blank(paper: Option<Paper>, language: &str) -> Result<Vec<u8>, String> {
    let paper = paper.unwrap_or_else(|| Paper::of_language(language));
    let language = paged_ooxml::xml::language_tag(language);

    let mut types = ContentTypes::new();
    types.add_default(
        "rels",
        "application/vnd.openxmlformats-package.relationships+xml",
    );
    types.add_default("xml", "application/xml");
    for (part, kind) in [
        ("/word/document.xml", "document.main"),
        ("/word/styles.xml", "styles"),
        ("/word/settings.xml", "settings"),
        ("/word/header1.xml", "header"),
        ("/word/footer1.xml", "footer"),
    ] {
        types.add_override(part, &format!("{WML}.{kind}+xml"));
    }
    types.add_override(
        "/word/theme/theme1.xml",
        "application/vnd.openxmlformats-officedocument.theme+xml",
    );

    let mut root = Relationships::new();
    root.add_next(&format!("{REL}/officeDocument"), "word/document.xml", false);
    let mut rels = Relationships::new();
    for (kind, target) in [
        ("styles", "styles.xml"),
        ("settings", "settings.xml"),
        ("theme", "theme/theme1.xml"),
    ] {
        rels.add_next(&format!("{REL}/{kind}"), target, false);
    }
    let header = rels.add_next(&format!("{REL}/header"), "header1.xml", false);
    let footer = rels.add_next(&format!("{REL}/footer"), "footer1.xml", false);

    let mut pkg = OpcPackage::default();
    for (name, part) in [
        (CONTENT_TYPES_PART, types.render()),
        ("_rels/.rels", root.render()),
        ("word/document.xml", document(paper, &header, &footer)),
        ("word/header1.xml", band("hdr", "Header")),
        ("word/footer1.xml", band("ftr", "Footer")),
        ("word/_rels/document.xml.rels", rels.render()),
        ("word/styles.xml", styles(paper, &language)),
        ("word/settings.xml", settings(&language)),
        (
            "word/theme/theme1.xml",
            theme::office_part(HEADING_FACE, BODY_FACE),
        ),
    ] {
        pkg.set_part(name, part.into_bytes());
    }
    pkg.write()
        .map_err(|e| format!("write the blank document: {e}"))
}

/// An empty header (`hdr`) or footer (`ftr`), in the style Word sets one in.
fn band(element: &str, style: &str) -> String {
    format!(
        r#"{DECL}<w:{element} xmlns:w="{NS_W}"><w:p><w:pPr><w:pStyle w:val="{style}"/></w:pPr></w:p></w:{element}>"#
    )
}

/// One empty paragraph, in the one section there is, with the relationships
/// of its header and footer.
fn document(paper: Paper, header: &str, footer: &str) -> String {
    let (w, h) = paper.twips();
    format!(
        r#"{DECL}<w:document xmlns:w="{NS_W}" xmlns:r="{REL}"><w:body><w:p/><w:sectPr><w:headerReference w:type="default" r:id="{header}"/><w:footerReference w:type="default" r:id="{footer}"/><w:pgSz w:w="{w}" w:h="{h}"/><w:pgMar w:top="{MARGIN}" w:right="{MARGIN}" w:bottom="{MARGIN}" w:left="{MARGIN}" w:header="720" w:footer="720" w:gutter="0"/><w:cols w:space="720"/></w:sectPr></w:body></w:document>"#
    )
}

/// Word 2013 and later, so that Word opens the file in no compatibility mode.
fn settings(language: &str) -> String {
    format!(
        r#"{DECL}<w:settings xmlns:w="{NS_W}"><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat><w:themeFontLang w:val="{language}"/></w:settings>"#
    )
}

const DARK: &str = "1F3864";
const BLUE: &str = "2F5496";
const GREY: &str = "404040";

/// The headings, from level 1: half points, colour, italic, and the space
/// above in twips.
const HEADINGS: [(u32, &str, bool, u32); 9] = [
    (32, BLUE, false, 360),
    (26, BLUE, false, 240),
    (24, DARK, false, 200),
    (22, BLUE, true, 160),
    (22, BLUE, false, 120),
    (22, DARK, false, 120),
    (22, DARK, true, 120),
    (21, GREY, false, 80),
    (21, GREY, true, 80),
];

fn styles(paper: Paper, language: &str) -> String {
    let mut s = format!(r#"{DECL}<w:styles xmlns:w="{NS_W}">"#);
    let _ = write!(
        s,
        r#"<w:docDefaults><w:rPrDefault><w:rPr>{}{}<w:lang w:val="{language}" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>"#,
        face(BODY_FACE),
        size(22),
    );
    // What every document has: the defaults of the four kinds of style.
    s.push_str(r#"<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>"#);
    s.push_str(r#"<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>"#);
    s.push_str(r#"<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>"#);
    s.push_str(r#"<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/></w:style>"#);

    for (i, (half_points, color, italic, before)) in HEADINGS.into_iter().enumerate() {
        let level = i + 1;
        let after = if level == 1 { 120 } else { 60 };
        paragraph(
            &mut s,
            (&format!("Heading{level}"), &format!("heading {level}"), 9),
            true,
            &format!(
                r#"<w:keepNext/><w:keepLines/><w:spacing w:before="{before}" w:after="{after}"/><w:outlineLvl w:val="{i}"/>"#
            ),
            &format!(
                r#"{}{}<w:color w:val="{color}"/>{}"#,
                face(HEADING_FACE),
                if italic { "<w:i/><w:iCs/>" } else { "" },
                size(half_points),
            ),
        );
    }
    paragraph(
        &mut s,
        ("Title", "Title", 10),
        true,
        r#"<w:spacing w:after="80" w:line="240" w:lineRule="auto"/><w:contextualSpacing/>"#,
        &format!("{}{}", face(HEADING_FACE), size(56)),
    );
    paragraph(
        &mut s,
        ("Subtitle", "Subtitle", 11),
        true,
        "",
        &format!(r#"<w:color w:val="595959"/>{}"#, size(28)),
    );
    paragraph(
        &mut s,
        ("Quote", "Quote", 29),
        true,
        r#"<w:spacing w:before="160"/><w:ind w:left="720" w:right="720"/>"#,
        &format!(r#"<w:i/><w:iCs/><w:color w:val="{GREY}"/>"#),
    );
    paragraph(
        &mut s,
        ("ListParagraph", "List Paragraph", 34),
        false,
        r#"<w:ind w:left="720"/><w:contextualSpacing/>"#,
        "",
    );
    // A header and a footer: text at the left, in the middle and at the
    // right, on tabs measured to the paper.
    let text = paper.twips().0 - 2 * MARGIN;
    let tabs = format!(
        r#"<w:tabs><w:tab w:val="center" w:pos="{}"/><w:tab w:val="right" w:pos="{text}"/></w:tabs><w:spacing w:after="0" w:line="240" w:lineRule="auto"/>"#,
        text / 2
    );
    for (id, name) in [("Header", "header"), ("Footer", "footer")] {
        paragraph(&mut s, (id, name, 99), false, &tabs, "");
    }
    s.push_str(r#"<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>"#);
    s.push_str(r#"<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:uiPriority w:val="39"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders>"#);
    for side in ["top", "left", "bottom", "right", "insideH", "insideV"] {
        let _ = write!(
            s,
            r#"<w:{side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>"#
        );
    }
    s.push_str("</w:tblBorders></w:tblPr></w:style></w:styles>");
    s
}

/// A paragraph style based on Normal: its id, Word's name for it and its
/// place in Word's list; a style with `text_follows` is one Enter leaves for
/// Normal, and one Word's gallery shows.
fn paragraph(
    s: &mut String,
    (id, name, place): (&str, &str, u32),
    text_follows: bool,
    ppr: &str,
    rpr: &str,
) {
    let _ = write!(
        s,
        r#"<w:style w:type="paragraph" w:styleId="{id}"><w:name w:val="{name}"/><w:basedOn w:val="Normal"/>{}<w:uiPriority w:val="{place}"/>{}"#,
        if text_follows {
            r#"<w:next w:val="Normal"/>"#
        } else {
            ""
        },
        // A header's style is offered once the document has one.
        if place == 99 {
            "<w:unhideWhenUsed/>"
        } else {
            "<w:qFormat/>"
        },
    );
    if !ppr.is_empty() {
        let _ = write!(s, "<w:pPr>{ppr}</w:pPr>");
    }
    if !rpr.is_empty() {
        let _ = write!(s, "<w:rPr>{rpr}</w:rPr>");
    }
    s.push_str("</w:style>");
}

fn face(name: &str) -> String {
    format!(r#"<w:rFonts w:ascii="{name}" w:hAnsi="{name}" w:cs="{name}"/>"#)
}

fn size(half_points: u32) -> String {
    format!(r#"<w:sz w:val="{half_points}"/><w:szCs w:val="{half_points}"/>"#)
}
