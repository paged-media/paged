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

//! What an edited paragraph keeps of the XML it had (ADR 704, amendment of
//! 2027-01-02): every property the document did not change, those the model
//! does not hold among them (an outline, a shadow, tab stops, an East Asian
//! font, line spacing in percent). A changed property alone is written anew.

use std::collections::BTreeMap;

use paged_model::{CharacterRun, Paragraph, AUTO_PAGE_NUMBER_MARKER};
use paged_ooxml::xml::unescape;
use quick_xml::events::Event;
use quick_xml::Reader;

use crate::xml::{self, El};

/// The children of `a:pPr` and of `a:rPr`, in the schema's order.
const PPR: [&str; 17] = [
    "a:lnSpc",
    "a:spcBef",
    "a:spcAft",
    "a:buClrTx",
    "a:buClr",
    "a:buSzTx",
    "a:buSzPct",
    "a:buSzPts",
    "a:buFontTx",
    "a:buFont",
    "a:buNone",
    "a:buAutoNum",
    "a:buChar",
    "a:buBlip",
    "a:tabLst",
    "a:defRPr",
    "a:extLst",
];
const RPR: [&str; 22] = [
    "a:ln",
    "a:noFill",
    "a:solidFill",
    "a:gradFill",
    "a:blipFill",
    "a:pattFill",
    "a:grpFill",
    "a:effectLst",
    "a:effectDag",
    "a:highlight",
    "a:uLnTx",
    "a:uLn",
    "a:uFillTx",
    "a:uFill",
    "a:latin",
    "a:ea",
    "a:cs",
    "a:sym",
    "a:hlinkClick",
    "a:hlinkMouseOver",
    "a:rtl",
    "a:extLst",
];

/// One character of a paragraph as it was: its run, and its `a:rPr` ("" for
/// one without).
#[derive(Clone, Copy)]
struct Char<'a> {
    c: char,
    run: usize,
    rpr: &'a str,
}

/// A paragraph as it was: the model's, and its `a:p`.
pub struct Old<'a> {
    was: &'a Paragraph,
    ppr: &'a str,
    end: &'a str,
    /// What is typed into an empty paragraph has the properties of its end.
    typed: String,
    chars: Vec<Char<'a>>,
}

/// A piece of a run's text, with the run and the `a:rPr` it had.
pub struct Piece<'p> {
    pub run: &'p CharacterRun,
    pub text: String,
    pub was: Option<(&'p CharacterRun, &'p str)>,
}

impl<'a> Old<'a> {
    /// `None` when the XML does not hold the model's text character by
    /// character (an equation, a field the model shows otherwise).
    pub fn read(was: &'a Paragraph, xml: &'a str, p: &El) -> Option<Self> {
        let runs = was.runs.iter().enumerate();
        let text: Vec<(char, usize)> = runs
            .flat_map(|(i, r)| r.text.chars().map(move |c| (c, i)))
            .collect();
        let (mut ppr, mut end) = ("", "");
        let mut chars: Vec<Char> = Vec::with_capacity(text.len());
        for el in p.children(xml) {
            let wanted: Vec<char> = match el.name.as_str() {
                "a:pPr" => {
                    ppr = el.text(xml);
                    continue;
                }
                "a:endParaRPr" => {
                    end = el.text(xml);
                    continue;
                }
                "a:r" => el
                    .child(xml, "a:t")
                    .map(|t| unescape(&xml[t.inner.0..t.inner.1]))
                    .unwrap_or_default()
                    .chars()
                    .collect(),
                "a:br" => vec!['\u{2028}'],
                "a:fld" if el.attr(xml, "type").as_deref() == Some("slidenum") => {
                    vec![AUTO_PAGE_NUMBER_MARKER]
                }
                // The model's field shows its value of today.
                "a:fld" => {
                    let run = text.get(chars.len())?.1;
                    was.runs[run].field.as_ref()?;
                    let its = text[chars.len()..].iter().take_while(|t| t.1 == run);
                    its.map(|t| t.0).collect()
                }
                _ => return None,
            };
            let rpr = el.child(xml, "a:rPr").map_or("", |r| r.text(xml));
            for c in wanted {
                let &(t, run) = text.get(chars.len())?;
                if t != c {
                    return None;
                }
                chars.push(Char { c, run, rpr });
            }
        }
        (chars.len() == text.len()).then(|| Old {
            was,
            ppr,
            end,
            typed: end.replace("a:endParaRPr", "a:rPr"),
            chars,
        })
    }

    /// The `a:endParaRPr`, "" for none.
    pub fn end(&self) -> &str {
        self.end
    }

    /// The `a:pPr` of what the paragraph is now: `new` says it whole.
    pub fn ppr(&self, now: &Paragraph, new: &str) -> String {
        let was = self.was;
        let largest = |p: &Paragraph| {
            let sizes = p.runs.iter().filter_map(|r| r.point_size);
            sizes.fold(0.0f32, f32::max)
        };
        let leading = |p: &Paragraph| p.runs.iter().find_map(|r| r.leading);
        let list = |p: &Paragraph| {
            (
                p.bullets_list_type.clone(),
                p.bullet_character,
                p.numbering_format.clone(),
                p.numbering_expression.clone(),
                p.numbering_start_at,
                p.bullets_character_style.clone(),
                p.bullets_and_numbering_digits_character_style.clone(),
            )
        };
        let lines = leading(now) != leading(was) || largest(now) != largest(was);
        let list = list(now) != list(was);
        let changed = |name: &str| match name {
            "marL" => now.left_indent != was.left_indent,
            "indent" => now.first_line_indent != was.first_line_indent,
            "algn" => now.justification != was.justification,
            "a:lnSpc" => lines,
            "a:spcBef" => now.space_before != was.space_before,
            "a:spcAft" => now.space_after != was.space_after,
            _ => name.starts_with("a:bu") && list,
        };
        merged("a:pPr", self.ppr, new, &changed, &PPR)
    }

    /// The characters of the text `text` that stand where they stood: how
    /// many at its start, how many at its end.
    fn untouched(&self, text: &[char]) -> (usize, usize) {
        let was = self.chars.iter();
        let head = text.iter().zip(was).take_while(|(a, b)| **a == b.c);
        let head = head.count();
        let was = self.chars.iter().rev();
        let tail = text.iter().rev().zip(was).take_while(|(a, b)| **a == b.c);
        let most = text.len().min(self.chars.len()) - head;
        (head, tail.count().min(most))
    }
}

/// The text of `now` in pieces that had one set of properties: a character
/// that stood there has its own, a typed one those of a run like its own,
/// else its neighbour's.
pub fn pieces<'p>(now: &'p Paragraph, old: Option<&'p Old>) -> Vec<Piece<'p>> {
    let Some(old) = old else {
        let whole = |run: &'p CharacterRun| Piece {
            run,
            text: run.text.clone(),
            was: None,
        };
        return now.runs.iter().map(whole).collect();
    };
    let text: Vec<char> = now.runs.iter().flat_map(|r| r.text.chars()).collect();
    let (head, tail) = old.untouched(&text);
    let (n, m) = (text.len(), old.chars.len());
    let mut out: Vec<Piece> = Vec::new();
    let mut at = 0;
    for run in &now.runs {
        let like: Vec<bool> = old.was.runs.iter().map(|w| alike(w, run)).collect();
        let is_like = |i: &usize| like[old.chars[*i].run];
        let any_like = (0..m).find(is_like);
        // The piece being filled: where its characters come from.
        let mut piece: Option<(usize, &str)> = None;
        let mut last: Option<usize> = None;
        for c in run.text.chars() {
            let stood = if at < head {
                Some(at)
            } else if at + tail >= n {
                Some(m + at - n)
            } else {
                None
            };
            let beside = (m > 0).then(|| head.saturating_sub(1));
            let from = stood
                .or(last.filter(is_like))
                .or(any_like)
                .or(last)
                .or(beside);
            at += 1;
            last = from;
            let source = match from {
                Some(i) => Some((old.chars[i].run, old.chars[i].rpr)),
                None => (old.was.runs.len() == 1).then_some((0, old.typed.as_str())),
            };
            match out.last_mut() {
                // A field is one piece.
                Some(p) if last_is(p, run) && (source == piece || run.field.is_some()) => {
                    p.text.push(c);
                }
                _ => {
                    out.push(Piece {
                        run,
                        text: c.to_string(),
                        was: source.map(|(r, rpr)| (&old.was.runs[r], rpr)),
                    });
                    piece = source;
                }
            }
        }
    }
    out
}

fn last_is(piece: &Piece, run: &CharacterRun) -> bool {
    std::ptr::eq(piece.run, run)
}

/// Whether two runs are the same but for their text.
pub fn alike(a: &CharacterRun, b: &CharacterRun) -> bool {
    let look = |r: &CharacterRun| {
        let mut r = r.clone();
        r.text.clear();
        serde_json::to_string(&r).ok()
    };
    look(a) == look(b)
}

/// The `a:rPr` of `now`, a run that was `was` with `old`: `new` says it
/// whole.
pub fn rpr(now: &CharacterRun, was: &CharacterRun, old: &str, new: &str) -> String {
    let size = now.point_size != was.point_size;
    let changed = |name: &str| match name {
        "sz" => size,
        "b" | "i" => now.font_style != was.font_style,
        "u" => now.underline != was.underline,
        "strike" => now.strikethru != was.strikethru,
        "cap" => now.capitalization != was.capitalization,
        // Of the size, in the model.
        "spc" => size || now.tracking != was.tracking,
        "baseline" => size || now.baseline_shift != was.baseline_shift,
        "a:latin" => now.font != was.font || now.character_style != was.character_style,
        "a:hlinkClick" => now.hyperlink_source != was.hyperlink_source,
        _ => name.ends_with("Fill") && name != "a:uFill" && now.fill_color != was.fill_color,
    };
    merged("a:rPr", old, new, &changed, &RPR)
}

/// The element `name` of `old` with each attribute and child that `changed`
/// names taken from `new`, its children in `order`; "" when it says nothing.
fn merged(
    name: &str,
    old: &str,
    new: &str,
    changed: &dyn Fn(&str) -> bool,
    order: &[&str],
) -> String {
    let mut attrs = String::new();
    let mut kids: Vec<(usize, &str)> = Vec::new();
    for (text, its) in [(old, false), (new, true)] {
        for (key, value) in attributes(text) {
            if changed(&key) == its {
                attrs.push_str(&format!(r#" {key}="{value}""#));
            }
        }
        let root = xml::root(text);
        for kid in root.map(|r| r.children(text)).unwrap_or_default() {
            if changed(&kid.name) == its {
                let place = order.iter().position(|o| *o == kid.name);
                kids.push((place.unwrap_or(order.len()), kid.text(text)));
            }
        }
    }
    kids.sort_by_key(|(place, _)| *place);
    let kids: String = kids.into_iter().map(|(_, text)| text).collect();
    if !kids.is_empty() {
        format!("<{name}{attrs}>{kids}</{name}>")
    } else if !attrs.is_empty() {
        format!("<{name}{attrs}/>")
    } else {
        String::new()
    }
}

/// The attributes of the element `xml`, their values as they are escaped.
fn attributes(xml: &str) -> Vec<(String, String)> {
    let mut reader = Reader::from_str(xml);
    let Ok(Event::Start(tag) | Event::Empty(tag)) = reader.read_event() else {
        return Vec::new();
    };
    let owned = |bytes: &[u8]| String::from_utf8_lossy(bytes).replace('"', "&quot;");
    let all = tag.attributes().flatten();
    all.map(|a| (owned(a.key.as_ref()), owned(&a.value)))
        .collect()
}

/// The paragraph the text had that the changed paragraph `i` goes back to:
/// the one in its place between the kept ones (`keep`, by their new place),
/// or the one before it, as a paragraph begun with Enter is its like.
pub fn partner(i: usize, keep: &BTreeMap<usize, usize>, had: usize) -> Option<usize> {
    let (from, first) = keep
        .range(..i)
        .next_back()
        .map_or((0, 0), |(now, was)| (now + 1, was + 1));
    let end = keep.range(i..).next().map_or(had, |(_, was)| *was);
    if first < end {
        Some((first + i - from).min(end - 1))
    } else {
        first.checked_sub(1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(text: &str, style: &str) -> CharacterRun {
        CharacterRun {
            text: text.into(),
            font_style: Some(style.into()),
            point_size: Some(20.0),
            ..Default::default()
        }
    }

    fn paragraph(runs: Vec<CharacterRun>) -> Paragraph {
        Paragraph {
            runs,
            ..Default::default()
        }
    }

    const XML: &str = concat!(
        r#"<a:p><a:pPr algn="ctr" rtl="1"><a:lnSpc><a:spcPct val="80000"/></a:lnSpc>"#,
        r#"<a:buChar char="-"/><a:tabLst><a:tab pos="9"/></a:tabLst></a:pPr>"#,
        r#"<a:r><a:rPr lang="fr-FR" kern="1"><a:ln w="5"/><a:latin typeface="A"/></a:rPr><a:t>a &amp; b </a:t></a:r>"#,
        r#"<a:r><a:rPr lang="de-DE" b="1"/><a:t>bold</a:t></a:r>"#,
        r#"<a:br/><a:r><a:t>end</a:t></a:r><a:endParaRPr lang="fr-FR"/></a:p>"#
    );

    fn was() -> Paragraph {
        paragraph(vec![
            run("a & b ", "Regular"),
            run("bold", "Bold"),
            run("\u{2028}end", "Regular"),
        ])
    }

    fn of(pieces: &[Piece]) -> Vec<(String, String)> {
        let was = |p: &Piece| p.was.map(|(_, xml)| xml.to_string());
        pieces
            .iter()
            .map(|p| (p.text.clone(), was(p).unwrap_or("none".into())))
            .collect()
    }

    #[test]
    fn a_text_finds_the_properties_it_had() {
        let root = xml::root(XML).unwrap();
        let was = was();
        let old = Old::read(&was, XML, &root).unwrap();
        let mut now = was.clone();
        now.runs[0].text = "a & more b ".into();
        now.runs[1].text = "bolder".into();
        let plain = r#"<a:rPr lang="fr-FR" kern="1"><a:ln w="5"/><a:latin typeface="A"/></a:rPr>"#;
        let bold = r#"<a:rPr lang="de-DE" b="1"/>"#;
        assert_eq!(
            of(&pieces(&now, Some(&old))),
            [
                ("a & more b ".into(), plain.into()),
                ("bolder".to_string(), bold.to_string()),
                ("\u{2028}end".into(), "".into()),
            ]
        );
        assert_eq!(old.end(), r#"<a:endParaRPr lang="fr-FR"/>"#);
    }

    #[test]
    fn a_text_that_is_not_the_models_is_not_read() {
        let root = xml::root(XML).unwrap();
        let mut was = was();
        was.runs[1].text = "BOLD".into();
        assert!(Old::read(&was, XML, &root).is_none());
    }

    #[test]
    fn only_a_changed_property_is_written_anew() {
        let root = xml::root(XML).unwrap();
        let was = was();
        let old = Old::read(&was, XML, &root).unwrap();
        let mut now = was.clone();
        assert_eq!(old.ppr(&now, "<a:pPr/>"), old.ppr);
        now.space_before = Some(6.0);
        now.bullets_list_type = Some("NumberedList".into());
        let new = concat!(
            r#"<a:pPr marL="4"><a:lnSpc><a:spcPts val="1"/></a:lnSpc><a:spcBef><a:spcPts val="600"/></a:spcBef>"#,
            r#"<a:buAutoNum type="arabicPeriod"/></a:pPr>"#
        );
        assert_eq!(
            old.ppr(&now, new),
            concat!(
                r#"<a:pPr algn="ctr" rtl="1"><a:lnSpc><a:spcPct val="80000"/></a:lnSpc>"#,
                r#"<a:spcBef><a:spcPts val="600"/></a:spcBef><a:buAutoNum type="arabicPeriod"/>"#,
                r#"<a:tabLst><a:tab pos="9"/></a:tabLst></a:pPr>"#
            )
        );
        let (w, xml) = (&was.runs[0], old.chars[0].rpr);
        let mut n = w.clone();
        n.font_style = Some("Bold".into());
        n.fill_color = Some("Color/x".into());
        let new = r#"<a:rPr lang="en-US" b="1" dirty="0"><a:solidFill/></a:rPr>"#;
        assert_eq!(
            rpr(&n, w, xml, new),
            concat!(
                r#"<a:rPr lang="fr-FR" kern="1" b="1"><a:ln w="5"/><a:solidFill/>"#,
                r#"<a:latin typeface="A"/></a:rPr>"#
            )
        );
        assert_eq!(rpr(w, w, "", new), "");
    }

    #[test]
    fn a_changed_paragraph_has_the_one_in_its_place() {
        // Of four, the first and the last are kept.
        let keep = BTreeMap::from([(0, 0), (4, 3)]);
        let to = |i| partner(i, &keep, 4);
        assert_eq!([to(1), to(2), to(3)], [Some(1), Some(2), Some(2)]);
        // One added between two that are kept.
        let keep = BTreeMap::from([(0, 0), (2, 1)]);
        assert_eq!(partner(1, &keep, 2), Some(0));
        assert_eq!(partner(0, &BTreeMap::from([(1, 0)]), 1), None);
        assert_eq!(partner(0, &BTreeMap::new(), 0), None);
    }
}
