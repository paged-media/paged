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

//! A Word file as a whole Paged document, and back (doc ADR 631).

// Test names carry their feature (`__feat__…`, the cockpit's test map).
#![allow(non_snake_case)]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use doc_file::parts::{Label, PREFIX};
use doc_file::{DocSession, Format, WordDocument};
use paged_model::{Paragraph, Story};
use paged_ooxml::OpcPackage;
use paged_scene::Document;
use paged_store::package::{parts_below, read_document, wrap_document_with_parts};
use paged_store::BlobParts;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages/doc-bundle/test/fixtures")
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(fixtures().join(name)).unwrap()
}

/// Open the fixture, edit the document and write it back.
fn edited(name: &str, edit: impl FnOnce(&mut Document, &Label)) -> (Vec<u8>, Vec<String>) {
    let opened = doc_file::open(&fixture(name), name, name).unwrap();
    let mut doc = read_document(&opened.paged).unwrap();
    let word = WordDocument::all(&doc);
    assert!(!word[0].is_placed());
    edit(&mut doc, &word[0].label);
    let kept = parts_below(&opened.paged, PREFIX);
    let paged = wrap_document_with_parts(&doc, name, 612.0, 792.0, &kept).unwrap();
    let out = doc_file::export(&paged, Some(Format::Docx), None, &shown(&doc)).unwrap();
    let losses = out.losses.into_iter().map(|l| l.message).collect();
    (out.bytes, losses)
}

/// What the document's RGB swatches show as.
fn shown(doc: &Document) -> BTreeMap<String, String> {
    let rgb = |c: &paged_model::ColorEntry| {
        let v: Vec<u8> = c.value.iter().map(|v| v.round() as u8).collect();
        match v[..] {
            [r, g, b] => format!("{r:02X}{g:02X}{b:02X}"),
            _ => "000000".into(),
        }
    };
    let colors = doc.palette.colors.iter();
    colors.map(|(id, c)| (id.clone(), rgb(c))).collect()
}

fn story<'a>(doc: &'a mut Document, id: &str) -> &'a mut Story {
    let found = doc.stories.iter_mut().find(|s| s.self_id == id);
    &mut found.expect("the story").story
}

fn text(p: &Paragraph) -> String {
    p.runs.iter().map(|r| r.text.as_str()).collect()
}

/// Every paragraph's text of a Word document's body, tables included.
fn body(docx: &[u8]) -> Vec<String> {
    let session = DocSession::load(docx).unwrap();
    let mut out = Vec::new();
    for b in &session.lowered().story.blocks {
        match b {
            docx_lower::ir::LoweredBlock::Paragraph(p) => {
                out.push(p.runs.iter().map(|r| r.text.as_str()).collect());
            }
            docx_lower::ir::LoweredBlock::Table(t) => {
                for p in t.cells.iter().flat_map(|c| &c.paragraphs) {
                    out.push(p.runs.iter().map(|r| r.text.as_str()).collect());
                }
            }
        }
    }
    out
}

/// The parts two packages differ in, with the text where they first do.
fn differences(was: &[u8], is: &[u8]) -> String {
    let (was, is) = (
        OpcPackage::read(was).unwrap(),
        OpcPackage::read(is).unwrap(),
    );
    let mut out = String::new();
    for name in is.file_names() {
        let (a, b) = (was.part(name).unwrap_or_default(), is.part(name).unwrap());
        if a == b {
            continue;
        }
        let at = a.iter().zip(b).take_while(|(a, b)| a == b).count();
        let near = |p: &[u8]| {
            let cut = &p[at.saturating_sub(120)..(at + 160).min(p.len())];
            String::from_utf8_lossy(cut).into_owned()
        };
        out += &format!("\n  {name}\n    was {}\n    is  {}", near(a), near(b));
    }
    out
}

#[test]
fn every_word_file_opened_and_not_edited_is_written_as_it_came__feat__plugin_doc_save_back() {
    let mut names: Vec<_> = std::fs::read_dir(fixtures())
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .filter(|n| n.ends_with(".docx"))
        .collect();
    names.sort();
    assert!(names.len() > 30);
    let mut wrong = Vec::new();
    for name in &names {
        let (bytes, losses) = edited(name, |_, _| {});
        if bytes != fixture(name) || !losses.is_empty() {
            let changed = differences(&fixture(name), &bytes);
            wrong.push(format!("{name}: {losses:?}{changed}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn an_edited_paragraph_is_written_and_nothing_else__feat__plugin_doc_save_back() {
    let (bytes, losses) = edited("structure.docx", |doc, label| {
        let id = label.sections.as_ref().unwrap()[0].clone();
        let story = story(doc, &id);
        let p = story.paragraphs.iter_mut().find(|p| !text(p).is_empty());
        p.unwrap().runs[0].text.insert_str(0, "Edited: ");
    });
    assert_eq!(losses, Vec::<String>::new());
    let (before, after) = (body(&fixture("structure.docx")), body(&bytes));
    let changed: Vec<_> = before.iter().zip(&after).filter(|(a, b)| a != b).collect();
    assert_eq!(before.len(), after.len());
    assert_eq!(changed.len(), 1, "{changed:?}");
    assert_eq!(*changed[0].1, format!("Edited: {}", changed[0].0));
}

#[test]
fn a_table_s_cell_is_written_after_the_table_moved__feat__plugin_doc_save_back() {
    let (bytes, losses) = edited("price-table.docx", |doc, label| {
        let id = label.sections.as_ref().unwrap()[0].clone();
        let story = story(doc, &id);
        let at = story.paragraphs.iter().position(|p| p.table.is_some());
        let table = story.paragraphs[at.unwrap()].table.as_mut().unwrap();
        let cell = table.cells.iter_mut().find(|c| c.coords() == Some((0, 1)));
        cell.unwrap().paragraphs[0].runs[0].text = "Changed".into();
        // A paragraph typed before it moves it down.
        let first = story.paragraphs[0].clone();
        story.paragraphs.insert(0, first);
    });
    assert_eq!(losses, Vec::<String>::new());
    let after = body(&bytes);
    assert_eq!(after.iter().filter(|t| t.contains("Changed")).count(), 1);
}

#[test]
fn a_table_moved_past_a_paragraph_keeps_its_place_and_says_so__feat__plugin_doc_save_back() {
    let (bytes, losses) = edited("price-table.docx", |doc, label| {
        let id = label.sections.as_ref().unwrap()[0].clone();
        let story = story(doc, &id);
        let at = story.paragraphs.iter().position(|p| p.table.is_some());
        let table = story.paragraphs.remove(at.unwrap());
        story.paragraphs.push(table);
    });
    assert_eq!(losses.len(), 1, "{losses:?}");
    assert!(losses[0].contains("the table was moved"));
    assert_eq!(body(&bytes), body(&fixture("price-table.docx")));
}

#[test]
fn a_deleted_table_keeps_its_word_text_and_says_so__feat__plugin_doc_save_back() {
    let (_, losses) = edited("price-table.docx", |doc, label| {
        let id = label.sections.as_ref().unwrap()[0].clone();
        for p in &mut story(doc, &id).paragraphs {
            p.table = None;
        }
    });
    assert_eq!(losses.len(), 1, "{losses:?}");
    assert!(losses[0].contains("the table is no longer in the document"));
}

#[test]
fn a_document_that_came_from_no_word_file_is_written_as_a_new_one__feat__plugin_doc_file_entry() {
    let opened = doc_file::open(&fixture("theme-styles.docx"), "theme.docx", "theme").unwrap();
    let doc = read_document(&opened.paged).unwrap();
    let mut plain = doc.clone();
    for s in &mut plain.spreads {
        s.spread.labels.clear();
    }
    let none = paged_store::BlobParts::new();
    let paged = wrap_document_with_parts(&plain, "plain", 612.0, 792.0, &none).unwrap();
    assert!(doc_file::is_word(&opened.paged));
    assert!(!doc_file::is_word(&paged));
    let out = doc_file::export(&paged, Some(Format::Docx), None, &shown(&doc)).unwrap();
    let texts =
        |docx: &[u8]| -> Vec<String> { body(docx).into_iter().filter(|t| !t.is_empty()).collect() };
    let (was, is) = (texts(&fixture("theme-styles.docx")), texts(&out.bytes));
    assert!(was.iter().all(|t| is.contains(t)), "{was:?}\n{is:?}");
    let refused = doc_file::export(&paged, Some(Format::Docm), None, &shown(&doc));
    assert!(refused.unwrap_err().contains(".docx"));
}

#[test]
fn a_document_carries_the_faces_it_embeds__feat__plugin_doc_file_entry() {
    let opened = doc_file::open(&fixture("embedded-fonts.docx"), "fonts.docx", "fonts").unwrap();
    let usable = opened.report.fonts.iter().filter(|f| f.use_ == "editable");
    let faces = doc_file::embedded_faces(&opened.paged);
    assert!(!faces.is_empty());
    assert_eq!(faces.len(), usable.count());
    let kept = parts_below(&opened.paged, "paged/core/fonts/");
    assert!(kept.len() > faces.len(), "{:?}", kept.keys());
}

#[test]
fn a_deleted_section_keeps_its_word_text_and_says_so__feat__plugin_doc_save_back() {
    let name = "outline-sections.docx";
    let (bytes, losses) = edited(name, |doc, label| {
        let gone = &label.sections.as_ref().unwrap()[1];
        doc.stories.retain(|s| s.self_id != *gone);
    });
    assert_eq!(losses.len(), 1, "{losses:?}");
    assert!(losses[0].starts_with("the text of section 2 is no longer"));
    assert!(bytes == fixture(name));
}

/// The paragraphs of each story of the document's Word body: each one's style
/// and text; a table is one.
fn body_text(doc: &Document) -> Vec<Vec<String>> {
    let word = WordDocument::all(doc).remove(0);
    let sections = word.label.sections.as_ref().unwrap().iter();
    let stories = sections.map(|id| doc.stories.iter().find(|s| &s.self_id == id).unwrap());
    let said = |p: &Paragraph| match (p.table.is_some(), p.paragraph_style.as_deref()) {
        (true, _) => "a table".to_string(),
        (false, style) => format!("{}|{}", style.unwrap_or(""), looks(p)),
    };
    stories
        .map(|s| s.story.paragraphs.iter().map(said).collect())
        .collect()
}

/// The paragraph's text with what each part of it is: its look, its field,
/// its tracked change.
fn looks(p: &Paragraph) -> String {
    let mut out = String::new();
    let mut last = String::new();
    for run in p.runs.iter().filter(|r| !r.text.is_empty()) {
        let mut read = serde_json::to_value(paged_wire::content::run_content(run)).unwrap();
        let read = read.as_object_mut().unwrap();
        read.remove("text");
        read.remove("comments");
        for change in ["change", "formatChange"] {
            if let Some(c) = read.get(change) {
                let c = c.get("change").unwrap_or(c);
                let said = serde_json::json!([c["kind"], c["author"], c["date"]]);
                read.insert(change.into(), said);
            }
        }
        let look = format!("<{}>", serde_json::to_string(read).unwrap());
        if look != last {
            out += &look;
        }
        out += &run.text;
        last = look;
    }
    out
}

/// What the main part of a saved file must hold to be whole: every range and
/// field closed, every comment range with its reference, no mark of ours.
fn torn(docx: &[u8]) -> Vec<String> {
    let package = OpcPackage::read(docx).unwrap();
    let xml = String::from_utf8(package.part("word/document.xml").unwrap().to_vec()).unwrap();
    let ids = |name: &str| -> Vec<String> {
        let mut out: Vec<String> = xml
            .split(&format!("<w:{name} "))
            .skip(1)
            .filter_map(|rest| {
                let id = rest.split('>').next()?.split("w:id=\"").nth(1)?;
                Some(id.split('"').next()?.to_string())
            })
            .collect();
        out.sort();
        out
    };
    let mut out = Vec::new();
    for range in ["bookmark", "commentRange"] {
        let (starts, ends) = (ids(&format!("{range}Start")), ids(&format!("{range}End")));
        if starts != ends {
            out.push(format!("{range}: {starts:?} {ends:?}"));
        }
    }
    let references = ids("commentReference");
    if ids("commentRangeStart")
        .iter()
        .any(|id| !references.contains(id))
    {
        out.push(format!("comment references {references:?}"));
    }
    let count = |what: &str| xml.matches(what).count();
    if count("fldCharType=\"begin\"") != count("fldCharType=\"end\"") {
        out.push("a field without its end".into());
    }
    if xml.contains("paged-") {
        out.push("a mark of the save".into());
    }
    out
}

fn first_difference(saved: &[Vec<String>], now: &[Vec<String>]) -> String {
    for (k, (a, b)) in saved.iter().zip(now).enumerate() {
        let at = a.iter().zip(b).take_while(|(a, b)| a == b).count();
        if a != b {
            let near = |s: &[String]| s[at..s.len().min(at + 2)].join("\n      ");
            return format!(
                " story {k}, {} paragraphs for {}, at {at}\n    is  {}\n    not {}",
                a.len(),
                b.len(),
                near(a),
                near(b)
            );
        }
    }
    format!(" {} stories for {}", saved.len(), now.len())
}

/// What an edit of one paragraph is.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Edit {
    Typed,
    Removed,
    Split,
    /// The paragraph at the place, once more after it.
    Copied,
}

impl Edit {
    /// Edit the story at paragraph `at`, as the engine does; whether it
    /// could.
    fn make(self, story: &mut Story, at: usize) -> bool {
        let paragraphs = &mut story.paragraphs;
        let n = paragraphs.len();
        let shift = match self {
            Edit::Typed => {
                let mut near = paragraphs[..at].iter().rev().chain(&paragraphs[at..]);
                let words = |s: &&String| !s.contains("docx-auto");
                let any = paragraphs
                    .iter()
                    .filter_map(|p| p.paragraph_style.as_ref())
                    .find(words)
                    .cloned();
                let any = any.or(Some("ParagraphStyle/docx-Default".into()));
                // Not the style of a picture's own line.
                let own = |p: &&Paragraph| p.table.is_none() && !text(p).is_empty();
                let like = near.find(own).and_then(|p| p.paragraph_style.clone());
                let run = paged_model::CharacterRun {
                    text: "Typed on the canvas.".into(),
                    ..Default::default()
                };
                let new = Paragraph {
                    paragraph_style: like.or(any),
                    runs: vec![run],
                    ..Paragraph::default()
                };
                paragraphs.insert(at, new);
                1
            }
            Edit::Removed => {
                if at >= n || n < 2 {
                    return false;
                }
                paragraphs.remove(at);
                -1
            }
            Edit::Copied => {
                let own = |p: &&Paragraph| p.table.is_none() && p.anchored_frames.is_empty();
                let Some(p) = paragraphs.get(at).filter(own) else {
                    return false;
                };
                let mut copy = p.clone();
                // A comment has one range.
                copy.runs.iter_mut().for_each(|r| r.comments.clear());
                paragraphs.insert(at + 1, copy);
                1
            }
            Edit::Split => {
                let Some(p) = paragraphs.get_mut(at).filter(|p| p.table.is_none()) else {
                    return false;
                };
                let whole = |r: &paged_model::CharacterRun| r.text.is_ascii() && r.text.len() > 1;
                let Some(run) = p.runs.iter().position(whole) else {
                    return false;
                };
                let mut second = p.clone();
                let cut = p.runs[run].text.len() / 2;
                p.runs.truncate(run + 1);
                p.runs[run].text.truncate(cut);
                second.runs.drain(..run);
                second.runs[0].text.drain(..cut);
                second.anchored_frames.clear();
                second.anchored_frame_offsets.clear();
                second.equations.clear();
                let marks = |p: &Paragraph, mark: char| text(p).matches(mark).count();
                let kept = marks(p, paged_model::FOOTNOTE_REFERENCE_MARKER);
                second.footnotes.drain(..kept.min(second.footnotes.len()));
                p.footnotes.truncate(kept);
                let kept = marks(p, paged_model::ENDNOTE_REFERENCE_MARKER);
                let references = &mut second.endnote_references;
                references.drain(..kept.min(references.len()));
                p.endnote_references.truncate(kept);
                paragraphs.insert(at + 1, second);
                1
            }
        };
        let from = at + usize::from(self != Edit::Typed);
        for d in &mut story.destinations {
            if d.paragraph as usize >= from {
                d.paragraph = d.paragraph.saturating_add_signed(shift);
            }
        }
        true
    }
}

/// What the save says of a paragraph it cannot write as it is.
const SAID: [&str; 10] = [
    "the removed paragraph stays",
    "the table is no longer in the document",
    "a paragraph added next to the page break in a Word paragraph is written as a line of it",
    "a picture, shape or equation in a paragraph added on the canvas",
    "a content control in a paragraph added on the canvas",
    "is in a drop cap",
    "is inside a content control",
    "reaches text inside a tracked change or a content control",
    "the table was moved",
    "not written into the Word file: drop cap",
];

/// The text of the document's body, its paragraphs in lines, and of its notes.
fn plain(doc: &Document) -> (String, Vec<String>) {
    let ids = WordDocument::all(doc).remove(0).label.sections.unwrap();
    let stories = ids
        .iter()
        .map(|id| doc.stories.iter().find(|s| &s.self_id == id));
    let paragraphs = stories.flat_map(|s| &s.unwrap().story.paragraphs);
    let lines: Vec<String> = paragraphs.map(text).collect();
    let notes = paged_wire::content::footnotes(doc);
    let notes = notes.into_iter().chain(paged_wire::content::endnotes(doc));
    (lines.join("\n"), notes.map(|n| n.text).collect())
}

/// Save the edited document, open the file again, and say what is not as it
/// was. A text that cannot be written the way it stands is said, and is in
/// the file all the same.
fn saves_wrong(name: &str, doc: &Document, kept: &BlobParts, removed: bool) -> Option<String> {
    let paged = wrap_document_with_parts(doc, name, 612.0, 792.0, kept).unwrap();
    let out = doc_file::export(&paged, Some(Format::Docx), None, &shown(doc)).unwrap();
    let again = doc_file::open(&out.bytes, name, name).unwrap();
    let again = read_document(&again.paged).unwrap();
    let (saved, now) = (body_text(&again), body_text(doc));
    let losses: Vec<String> = out.losses.into_iter().map(|l| l.message).collect();
    let torn = torn(&out.bytes);
    if !torn.is_empty() {
        return Some(format!("{torn:?}"));
    }
    if !losses.iter().all(|l| SAID.iter().any(|s| l.contains(s))) {
        return Some(format!("{losses:?}"));
    }
    let ((saved_lines, saved_notes), (lines, notes)) = (plain(&again), plain(doc));
    // An edit that is refused: the file keeps what it had there.
    if losses.iter().any(|l| l.contains(" skipped: ")) {
        return None;
    }
    if !losses.is_empty() {
        let mut from = 0;
        for line in lines.split('\n').filter(|l| !l.trim().is_empty()) {
            match saved_lines[from..].find(line) {
                Some(at) => from += at + line.len(),
                None => return Some(format!("{line:?} is not in the file ({losses:?})")),
            }
        }
        return None;
    }
    let ranges = |doc: &Document| -> Vec<(String, Option<(u32, u32)>)> {
        let all = doc
            .stories
            .iter()
            .map(|s| paged_wire::content::comments(&s.story));
        all.flatten()
            .map(|c| (c.comment.text.clone(), c.range))
            .collect()
    };
    if !removed && lines == saved_lines && ranges(&again) != ranges(doc) {
        return Some(format!(
            "comments {:?} for {:?}",
            ranges(&again),
            ranges(doc)
        ));
    }
    if saved_notes != notes {
        return Some(format!("notes {saved_notes:?} for {notes:?}"));
    }
    // The empty line a page break ends with is there while nothing follows
    // it.
    let filled = |stories: &[Vec<String>]| -> Vec<Vec<String>> {
        let filled = |s: &Vec<String>| s.iter().filter(|p| !p.ends_with('|')).cloned().collect();
        stories.iter().map(filled).collect()
    };
    let same = match removed || name == "break-kept-body.docx" {
        true => filled(&saved) == filled(&now),
        false => saved == now,
    };
    (!same).then(|| first_difference(&saved, &now))
}

/// Every Word file of the fixtures: its name, the document it opens as, the
/// stories of its body and the parts it carries.
fn every_document() -> Vec<(String, Document, Vec<String>, BlobParts)> {
    let files = std::fs::read_dir(fixtures()).unwrap();
    let mut names: Vec<String> = files
        .map(|f| f.unwrap().file_name().into_string().unwrap())
        .filter(|n| n.ends_with(".docx"))
        .collect();
    names.sort();
    let open = |name: String| {
        let opened = doc_file::open(&fixture(&name), &name, &name).unwrap();
        let doc = read_document(&opened.paged).unwrap();
        let ids = WordDocument::all(&doc).remove(0).label.sections.unwrap();
        (name, doc, ids, parts_below(&opened.paged, PREFIX))
    };
    names.into_iter().map(open).collect()
}

fn none_wrong(wrong: &[String]) {
    let n = wrong.len();
    assert!(wrong.is_empty(), "{n} wrong\n{}", wrong.join("\n"));
}

/// Every Word file of the fixtures, with a paragraph typed before, taken out
/// at, or cut in two at every place: opened again, the saved file has the
/// text the document has. What cannot be written is said.
#[test]
fn a_paragraph_typed_or_removed_anywhere_moves_no_other__feat__plugin_doc_save_back() {
    let (mut wrong, mut saves) = (Vec::new(), 0);
    for (name, doc, ids, kept) in every_document() {
        for id in &ids {
            let n = doc.stories.iter().find(|s| &s.self_id == id);
            let n = n.unwrap().story.paragraphs.len();
            for at in (0..=n).step_by(n.div_ceil(12).max(1)) {
                for edit in [Edit::Typed, Edit::Removed, Edit::Split, Edit::Copied] {
                    let mut doc = doc.clone();
                    if !edit.make(story(&mut doc, id), at) {
                        continue;
                    }
                    saves += 1;
                    if let Some(said) = saves_wrong(&name, &doc, &kept, edit == Edit::Removed) {
                        wrong.push(format!("{name} {id} {edit:?} {at}/{n}: {said}"));
                    }
                }
            }
        }
    }
    assert!(saves > 500, "{saves}");
    none_wrong(&wrong);
}

/// The same with several edits in one save, and words typed in a paragraph
/// that stays: each lands where it was made.
#[test]
fn several_edits_in_one_save_land_where_they_were_made__feat__plugin_doc_save_back() {
    let mut wrong = Vec::new();
    // A fixed row of numbers, so that a failure is there the next time too.
    let mut seed = 0x5eed_u64;
    let mut pick = |n: usize| {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) as usize % n.max(1)
    };
    for (name, doc, ids, kept) in every_document() {
        for _ in 0..12 {
            let mut doc = doc.clone();
            let mut done = Vec::new();
            for _ in 0..3 {
                let id = &ids[pick(ids.len())];
                let story = story(&mut doc, id);
                let at = pick(story.paragraphs.len() + 1);
                let edit = [Edit::Typed, Edit::Removed, Edit::Split, Edit::Copied][pick(4)];
                if edit.make(story, at) {
                    done.push(format!("{id} {edit:?} {at}"));
                }
            }
            let story = story(&mut doc, &ids[pick(ids.len())]);
            let at = pick(story.paragraphs.len());
            let whole = |r: &&mut paged_model::CharacterRun| {
                r.text.is_ascii() && r.text.len() > 2 && r.control.is_none()
            };
            if let Some(run) = story.paragraphs[at].runs.iter_mut().find(whole) {
                run.text.insert_str(1, "words ");
                done.push(format!("words in {at}"));
            }
            let removed = done.iter().any(|d| d.contains("Removed"));
            if let Some(said) = saves_wrong(&name, &doc, &kept, removed) {
                wrong.push(format!("{name} {done:?}: {said}"));
            }
        }
    }
    none_wrong(&wrong);
}

#[test]
fn a_file_without_a_section_has_word_s_own_page__feat__plugin_doc_file_entry() {
    let mut package = OpcPackage::read(&fixture("direct-format.docx")).unwrap();
    let part = "word/document.xml";
    let xml = String::from_utf8(package.part(part).unwrap().to_vec()).unwrap();
    let (body, rest) = xml.split_once("<w:sectPr").unwrap();
    let rest = rest.split_once("</w:sectPr>").unwrap().1;
    package.set_part(part, format!("{body}{rest}").into_bytes());
    let bytes = package.write().unwrap();

    let opened = doc_file::open(&bytes, "letter.v2.docx", "letter.v2").unwrap();
    assert_eq!(opened.report.file.save_name, "letter.v2.docx");
    let doc = read_document(&opened.paged).unwrap();
    let whole = doc_file::open(&fixture("direct-format.docx"), "whole.docx", "whole").unwrap();
    let whole = read_document(&whole.paged).unwrap();
    assert_eq!(doc.spreads.len(), 1);
    assert_eq!(body_text(&doc), body_text(&whole));
}
