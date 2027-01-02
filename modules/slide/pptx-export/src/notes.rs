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

//! Speaker notes: the text of a notes slide, and the notes master a deck
//! without one gets with its first notes, as PowerPoint makes it.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use paged_ooxml::drawingml::theme::office_part;
use paged_ooxml::opc::OpcPackage;
use paged_ooxml::rels::{rels_part_name, Relationship, Relationships};
use paged_ooxml::xml::escape_attr as escape;
use pptx_core::Emu;

use crate::slide::relative;
use crate::{part_number, write_rels};

pub(crate) const REL_NOTES_MASTER: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster";
const REL_THEME: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme";
const CT_NOTES_MASTER: &str =
    "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml";
const CT_THEME: &str = "application/vnd.openxmlformats-officedocument.theme+xml";

const HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
"#;
const NS: &str = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main""#;
const TREE: &str = r#"<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>"#;

/// Notes as DrawingML paragraphs: one per line.
fn notes_paragraphs(notes: &str) -> String {
    notes
        .split('\n')
        .map(|line| {
            if line.is_empty() {
                r#"<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>"#.to_string()
            } else {
                format!(
                    r#"<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>{}</a:t></a:r></a:p>"#,
                    escape(line)
                )
            }
        })
        .collect()
}

/// Replace the paragraphs of the notes slide's body placeholder.
pub(crate) fn set_notes_body(notes_xml: &str, notes: &str) -> Option<String> {
    // The body placeholder: the `p:sp` whose `p:ph` has type="body".
    let mut at = 0;
    while let Some(i) = notes_xml[at..]
        .find("<p:sp>")
        .or_else(|| notes_xml[at..].find("<p:sp "))
    {
        let sp_start = at + i;
        let sp_end = sp_start + notes_xml[sp_start..].find("</p:sp>")? + "</p:sp>".len();
        let sp = &notes_xml[sp_start..sp_end];
        if sp.contains(r#"<p:ph type="body""#) {
            let body_start = sp.find("<p:txBody>")?;
            let body_end = sp.find("</p:txBody>")?;
            let body = &sp[body_start..body_end];
            // Keep bodyPr and lstStyle, replace the paragraphs.
            let first_p = body
                .find("<a:p>")
                .or_else(|| body.find("<a:p/>"))
                .unwrap_or(body.len());
            let head = &body[..first_p];
            let new_sp = format!(
                "{}{}{}{}",
                &sp[..body_start],
                head,
                notes_paragraphs(notes),
                &sp[body_end..]
            );
            return Some(format!(
                "{}{}{}",
                &notes_xml[..sp_start],
                new_sp,
                &notes_xml[sp_end..]
            ));
        }
        at = sp_end;
    }
    None
}

/// A notes slide for a slide that had none: the slide image and the body,
/// from the notes master's placeholders.
pub(crate) fn new_notes_xml(notes: &str) -> String {
    let text = notes_paragraphs(notes);
    format!(
        r#"{HEAD}<p:notes {NS}><p:cSld><p:spTree>{TREE}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{text}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"#
    )
}

/// The notes master a deck gets: its parts, and what names them.
pub(crate) struct Master {
    pub part: String,
    pub parts: BTreeMap<String, Vec<u8>>,
    pub types: Vec<(String, &'static str)>,
    /// The presentation's relationship to it.
    pub rel: Relationship,
    /// The presentation part with the master in its list.
    pub presentation: String,
}

impl Master {
    /// One for the deck `pkg`, whose slides and notes pages have `sizes`.
    /// `None` where the presentation part has no place for it.
    pub fn make(
        pkg: &OpcPackage,
        dir: &str,
        presentation: &str,
        rels: &Relationships,
        sizes: ((Emu, Emu), (Emu, Emu)),
    ) -> Option<Master> {
        if presentation.contains("<p:notesMasterIdLst") {
            return None;
        }
        const BEFORE: &str = "</p:sldMasterIdLst>";
        let at = presentation.find(BEFORE)? + BEFORE.len();
        let id = (1..)
            .map(|n| format!("rId{n}"))
            .find(|id| rels.by_id(id).is_none())?;
        let mut pres = presentation.to_string();
        pres.insert_str(
            at,
            &format!(r#"<p:notesMasterIdLst><p:notesMasterId r:id="{id}"/></p:notesMasterIdLst>"#),
        );
        let free = |stem: &str| {
            let taken = pkg.file_names().filter_map(|n| part_number(n, stem)).max();
            taken.unwrap_or(0) + 1
        };
        let part = format!("{dir}/notesMasters/notesMaster{}.xml", free("notesMaster"));
        // A master's theme is its own part.
        let theme = format!("{dir}/theme/theme{}.xml", free("theme"));
        let to_theme = Relationships {
            items: vec![Relationship {
                id: "rId1".into(),
                rel_type: REL_THEME.into(),
                target: format!("../theme/{}", theme.rsplit('/').next()?),
                target_mode: None,
            }],
        };
        let parts = BTreeMap::from([
            (part.clone(), master_xml(sizes.0, sizes.1).into_bytes()),
            (rels_part_name(&part), write_rels(&to_theme)),
            (
                theme.clone(),
                office_part("Calibri Light", "Calibri").into_bytes(),
            ),
        ]);
        Some(Master {
            rel: Relationship {
                id,
                rel_type: REL_NOTES_MASTER.into(),
                target: relative(dir, &part),
                target_mode: None,
            },
            types: vec![(part.clone(), CT_NOTES_MASTER), (theme, CT_THEME)],
            part,
            parts,
            presentation: pres,
        })
    }
}

/// PowerPoint's notes page: the slide above the notes, a header, a date, a
/// footer and the number in the corners.
fn master_xml((cx, cy): (Emu, Emu), (width, height): (Emu, Emu)) -> String {
    // PowerPoint's places are those of a page of 7.5 by 10 inches.
    let x = |v: i64| v * width / 6_858_000;
    let y = |v: i64| v * height / 9_144_000;
    let (wide, high) = (x(5_486_400), y(3_086_100));
    let (cx, cy) = (cx.max(1), cy.max(1));
    let (w, h) = if wide * cy <= high * cx {
        (wide, wide * cy / cx)
    } else {
        (high * cx / cy, high)
    };
    let mut shapes = String::new();
    let mut shape = |id: u32, name: &str, ph: &str, rect: [i64; 4], rest: &str| {
        let [l, t, w, h] = rect;
        let image = ph.contains("sldImg");
        let locks = if image {
            r#"<a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/>"#
        } else {
            r#"<a:spLocks noGrp="1"/>"#
        };
        let _ = write!(
            shapes,
            r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{name}"/><p:cNvSpPr>{locks}</p:cNvSpPr><p:nvPr><p:ph {ph}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="{l}" y="{t}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{rest}</p:sp>"#
        );
    };
    let corner = |anchor: &str, align: &str, text: &str| {
        format!(
            r#"</p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="{anchor}"/><a:lstStyle><a:lvl1pPr algn="{align}"><a:defRPr sz="1200"/></a:lvl1pPr></a:lstStyle><a:p>{text}<a:endParaRPr lang="en-US"/></a:p></p:txBody>"#
        )
    };
    let (half, line) = (x(2_971_800), y(458_788));
    let (right, foot) = (x(3_884_613), y(8_685_213));
    shape(
        2,
        "Header Placeholder 1",
        r#"type="hdr" sz="quarter""#,
        [0, 0, half, line],
        &corner("t", "l", ""),
    );
    shape(
        3,
        "Date Placeholder 2",
        r#"type="dt" idx="1""#,
        [right, 0, half, line],
        &corner("t", "r", ""),
    );
    shape(
        4,
        "Slide Image Placeholder 3",
        r#"type="sldImg" idx="2""#,
        [(width - w) / 2, y(1_143_000) + (high - h) / 2, w, h],
        r#"<a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr>"#,
    );
    let levels: String = [
        "Click to edit Master text styles",
        "Second level",
        "Third level",
        "Fourth level",
        "Fifth level",
    ]
    .iter()
    .enumerate()
    .map(|(level, text)| {
        let level = match level {
            0 => String::new(),
            n => format!(r#"<a:pPr lvl="{n}"/>"#),
        };
        format!(r#"<a:p>{level}<a:r><a:rPr lang="en-US"/><a:t>{text}</a:t></a:r></a:p>"#)
    })
    .collect();
    shape(
        5,
        "Notes Placeholder 4",
        r#"type="body" sz="quarter" idx="3""#,
        [x(685_800), y(4_400_550), wide, y(3_600_450)],
        &format!(
            r#"</p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/>{levels}</p:txBody>"#
        ),
    );
    shape(
        6,
        "Footer Placeholder 5",
        r#"type="ftr" sz="quarter" idx="4""#,
        [0, foot, half, line],
        &corner("b", "l", ""),
    );
    shape(
        7,
        "Slide Number Placeholder 6",
        r#"type="sldNum" sz="quarter" idx="5""#,
        [right, foot, half, line],
        &corner(
            "b",
            "r",
            r#"<a:fld id="{5B1E0E4C-6E0B-4B57-9C55-7D0B1C2A9F31}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld>"#,
        ),
    );
    let style: String = (1..=9)
        .map(|level| {
            let left = (level - 1) * 457_200;
            format!(
                r#"<a:lvl{level}pPr marL="{left}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl{level}pPr>"#
            )
        })
        .collect();
    format!(
        r#"{HEAD}<p:notesMaster {NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>{TREE}{shapes}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle>{style}</p:notesStyle></p:notesMaster>"#
    )
}
