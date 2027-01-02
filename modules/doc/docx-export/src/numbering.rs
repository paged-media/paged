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

//! Word's numbering definitions (`word/numbering.xml`): one way to write a
//! list, for a new file ([`crate::write`]) and for a list made on the canvas
//! of a file that is written back (doc ADR 633).

use std::collections::BTreeMap;
use std::fmt::Write as _;

use docx_core::ListKind;
use paged_ooxml::{OoxmlError, OpcPackage};
use quick_xml::escape::escape;

use crate::para_format::{List, Start};
use crate::review::ensure_part;
use crate::structure::related_part;

const W_NS: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering";
const CONTENT_TYPE: &str =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml";

/// One level of a list. Lengths in twips.
#[derive(Debug, Clone, PartialEq)]
pub struct Level {
    /// `w:numFmt` (`bullet`, `decimal`, …).
    pub format: String,
    /// `w:lvlText`: the glyph, or the numbers as Word spells them (`%1.`).
    pub text: String,
    pub font: Option<String>,
    pub half_points: Option<u32>,
    pub start: i32,
    pub left: i32,
    /// Negative hangs the marker.
    pub first: i32,
}

impl Level {
    /// Word's own level `ilvl` of a list of `kind`.
    pub fn word(kind: ListKind, ilvl: u8) -> Level {
        let (format, text) = match kind {
            ListKind::Bullet => ("bullet", "\u{2022}".to_string()),
            ListKind::Numbered => ("decimal", format!("%{}.", ilvl + 1)),
        };
        Level {
            format: format.into(),
            text,
            font: None,
            half_points: None,
            start: 1,
            left: 720 * (i32::from(ilvl) + 1),
            first: -360,
        }
    }
}

/// Word's name for a number format: of InDesign's sample (`"I, II, III…"`),
/// which names none, or the name itself.
pub fn word_format(format: &str) -> &str {
    match format.split(',').next().unwrap_or(format).trim() {
        "1" => "decimal",
        "01" => "decimalZero",
        "I" => "upperRoman",
        "i" => "lowerRoman",
        "A" => "upperLetter",
        "a" => "lowerLetter",
        name if name.len() > 1 && name.chars().all(|c| c.is_ascii_alphabetic()) => name,
        _ => "decimal",
    }
}

/// A `w:abstractNum` of `levels`, level 1 first.
pub fn abstract_num(s: &mut String, id: i64, levels: &[Level]) {
    let _ = write!(
        s,
        r#"<w:abstractNum w:abstractNumId="{id}"><w:multiLevelType w:val="hybridMultilevel"/>"#
    );
    for (ilvl, l) in levels.iter().enumerate() {
        let _ = write!(
            s,
            r#"<w:lvl w:ilvl="{ilvl}"><w:start w:val="{}"/><w:numFmt w:val="{}"/><w:lvlText w:val="{}"/><w:lvlJc w:val="left"/>"#,
            l.start,
            escape(l.format.as_str()),
            escape(l.text.as_str())
        );
        let first = match l.first {
            hang if hang < 0 => format!(r#"w:hanging="{}""#, -hang),
            first => format!(r#"w:firstLine="{first}""#),
        };
        let _ = write!(s, r#"<w:pPr><w:ind w:left="{}" {first}/></w:pPr>"#, l.left);
        if l.font.is_some() || l.half_points.is_some() {
            s.push_str("<w:rPr>");
            if let Some(f) = &l.font {
                let f = escape(f.as_str());
                let _ = write!(
                    s,
                    r#"<w:rFonts w:ascii="{f}" w:hAnsi="{f}" w:hint="default"/>"#
                );
            }
            if let Some(size) = l.half_points {
                let _ = write!(s, r#"<w:sz w:val="{size}"/>"#);
            }
            s.push_str("</w:rPr>");
        }
        s.push_str("</w:lvl>");
    }
    s.push_str("</w:abstractNum>");
}

/// The list instances made on the canvas, to be added to the file's.
#[derive(Debug, Default)]
pub struct New {
    /// The file's instances, with the definition of each.
    file: BTreeMap<i32, i64>,
    first_abstract: i64,
    first_num: i32,
    made: Vec<Made>,
}

#[derive(Debug)]
enum Made {
    /// A list of its own.
    List(List, i64, Vec<Level>),
    /// The list of this definition once more, its level `ilvl` from `start`.
    Again { of: i64, ilvl: u8, start: i32 },
}

impl New {
    /// New lists beside those of the part `numbering`.
    pub fn beside(numbering: Option<&[u8]>) -> New {
        let (last, file) = numbering.map(instances).unwrap_or_default();
        New {
            first_abstract: last + 1,
            first_num: file.keys().last().map_or(1, |n| n + 1),
            file,
            made: Vec::new(),
        }
    }

    fn id(&self, at: usize) -> i32 {
        self.first_num + at as i32
    }

    fn add(&mut self, made: Made) -> i32 {
        self.made.push(made);
        self.id(self.made.len() - 1)
    }

    /// The instance `list` is written as. Bullets look the same wherever they
    /// are, and a list the document has is one list; numbers begin anew.
    pub fn list(&mut self, list: &List) -> i32 {
        let kind = list.kind.unwrap_or(ListKind::Bullet);
        let again = match list.start {
            Start::Again(n) => Some(n),
            Start::Next | Start::On => None,
        };
        let shared = again.is_none() && (kind == ListKind::Bullet || list.of.is_some());
        let known = self.made.iter().position(|m| match m {
            Made::List(l, ..) => {
                shared && l.kind == list.kind && l.of == list.of && l.marker == list.marker
            }
            Made::Again { .. } => false,
        });
        if let Some(at) = known {
            return self.id(at);
        }
        let mut levels: Vec<Level> = (0..9).map(|i| Level::word(kind, i)).collect();
        if let Some((_, own)) = &list.of {
            for (to, from) in levels.iter_mut().zip(own) {
                to.clone_from(from);
            }
        } else if let Some(marker) = &list.marker {
            for l in &mut levels {
                match kind {
                    ListKind::Bullet => l.text.clone_from(marker),
                    ListKind::Numbered => l.format.clone_from(marker),
                }
            }
        }
        if let (Some(n), Some(l)) = (again, levels.get_mut(usize::from(list.level))) {
            l.start = n;
        }
        let lists = self.made.iter().filter(|m| matches!(m, Made::List(..)));
        let id = self.first_abstract + lists.count() as i64;
        self.add(Made::List(list.clone(), id, levels))
    }

    /// The list of the instance `num`, its numbers from `start` again.
    pub fn again(&mut self, num: i32, ilvl: u8, start: i32) -> Option<i32> {
        let of = self.file.get(&num).copied().or_else(|| {
            let at = usize::try_from(num - self.first_num).ok()?;
            match self.made.get(at)? {
                Made::List(_, id, _) => Some(*id),
                Made::Again { of, .. } => Some(*of),
            }
        })?;
        Some(self.add(Made::Again { of, ilvl, start }))
    }

    /// Add them to the file's numbering part, which is made when it has none.
    pub fn write(&self, pkg: &mut OpcPackage, main_part: &str) -> Result<(), OoxmlError> {
        if self.made.is_empty() {
            return Ok(());
        }
        let empty = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="{W_NS}"></w:numbering>"#
        );
        let existing = related_part(pkg, main_part, "/numbering");
        let part = ensure_part(
            pkg,
            main_part,
            existing,
            "numbering.xml",
            REL,
            CONTENT_TYPE,
            empty,
        );
        let mut xml = String::from_utf8_lossy(pkg.require(&part)?).into_owned();
        let (mut kinds, mut nums) = (String::new(), String::new());
        for (at, made) in self.made.iter().enumerate() {
            let num = self.id(at);
            let (of, start) = match made {
                Made::List(_, id, levels) => {
                    abstract_num(&mut kinds, *id, levels);
                    (id, String::new())
                }
                Made::Again { of, ilvl, start } => (
                    of,
                    format!(
                        r#"<w:lvlOverride w:ilvl="{ilvl}"><w:startOverride w:val="{start}"/></w:lvlOverride>"#
                    ),
                ),
            };
            let _ = write!(
                nums,
                r#"<w:num w:numId="{num}"><w:abstractNumId w:val="{of}"/>{start}</w:num>"#
            );
        }
        // The definitions stand before the instances, and both before what
        // can end the part.
        let end = ["<w:numIdMacAtCleanup", "</w:numbering>"];
        if let Some(end) = end.iter().find_map(|t| xml.find(t)) {
            xml.insert_str(end, &nums);
            let first = ["<w:num ", "<w:num>"].iter().filter_map(|t| xml.find(t));
            xml.insert_str(first.min().unwrap_or(end), &kinds);
        }
        pkg.set_part(&part, xml.into_bytes());
        Ok(())
    }
}

/// The greatest id of a definition in the part, and its instances.
fn instances(xml: &[u8]) -> (i64, BTreeMap<i32, i64>) {
    use quick_xml::events::{BytesStart, Event};
    fn id<T: std::str::FromStr>(e: &BytesStart<'_>, name: &[u8]) -> Option<T> {
        let mut attrs = e.attributes().flatten();
        let id = attrs.find(|a| a.key.local_name().as_ref() == name)?;
        std::str::from_utf8(&id.value).ok()?.parse().ok()
    }
    let mut reader = quick_xml::Reader::from_reader(xml);
    let (mut last, mut out, mut num) = (0, BTreeMap::new(), None);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e) | Event::Empty(e)) => match e.local_name().as_ref() {
                b"abstractNum" => last = last.max(id(&e, b"abstractNumId").unwrap_or(0)),
                b"num" => num = id(&e, b"numId"),
                b"abstractNumId" => {
                    if let Some((num, of)) = num.take().zip(id(&e, b"val")) {
                        out.insert(num, of);
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => return (last, out),
            Ok(_) => {}
        }
    }
}
