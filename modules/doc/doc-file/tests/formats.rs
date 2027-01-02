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

//! The formatting set on paragraphs is saved into the Word file (doc ADR
//! 633): alignment, indents, spacing, lists, shading and borders.

// Test names carry their feature (`__feat__…`, the cockpit's test map).
#![allow(non_snake_case)]

use std::collections::BTreeMap;
use std::path::Path;

use doc_file::parts::PREFIX;
use doc_file::{Format, Paper, WordDocument};
use paged_model::{
    AnchoredFrame, CharacterRun, Justification, NumberingLevelDef, NumberingListDef, Paragraph,
    Story, Table,
};
use paged_ooxml::OpcPackage;
use paged_scene::Document;
use paged_store::package::{parts_below, read_document, wrap_document_with_parts};

/// The structure Word asks of a package, checked without it.
#[allow(dead_code)]
#[path = "../../../slide/pptx-export/tests/support/package_check.rs"]
mod package_check;

fn fixture(name: &str) -> Vec<u8> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages/doc-bundle/test/fixtures");
    std::fs::read(dir.join(name)).unwrap()
}

/// What the swatches the tests use show as.
fn shown() -> BTreeMap<String, String> {
    let black = ("Color/Black".to_string(), "000000".to_string());
    let red = ("Color/Red".to_string(), "FF0000".to_string());
    [black, red].into()
}

/// Open the file, edit the text it begins in and write it back.
fn edited(docx: &[u8], edit: impl FnOnce(&mut Document, &str)) -> (Vec<u8>, Vec<String>) {
    let opened = doc_file::open(docx, "a.docx", "a").unwrap();
    let mut doc = read_document(&opened.paged).unwrap();
    edit(&mut doc, &opened.report.stories[0]);
    let kept = parts_below(&opened.paged, PREFIX);
    let paged = wrap_document_with_parts(&doc, "a", 612.0, 792.0, &kept).unwrap();
    let out = doc_file::export(&paged, Some(Format::Docx), None, &shown()).unwrap();
    let found = package_check::problems(&out.bytes, package_check::Kind::Word);
    assert!(found.is_empty(), "{found:?}");
    let losses = out.losses.into_iter().map(|l| l.message).collect();
    (out.bytes, losses)
}

fn story<'a>(doc: &'a mut Document, id: &str) -> &'a mut Story {
    let found = doc.stories.iter_mut().find(|s| s.self_id == id);
    &mut found.expect("the story").story
}

fn paragraphs(docx: &[u8]) -> Vec<Paragraph> {
    let opened = doc_file::open(docx, "a.docx", "a").unwrap();
    let mut doc = read_document(&opened.paged).unwrap();
    assert_eq!(WordDocument::all(&doc).len(), 1);
    std::mem::take(&mut story(&mut doc, &opened.report.stories[0]).paragraphs)
}

fn part(docx: &[u8], name: &str) -> String {
    let package = OpcPackage::read(docx).unwrap();
    String::from_utf8(package.part(name).unwrap_or_default().to_vec()).unwrap()
}

/// The `w:pPr` of the paragraph that says `words`.
fn ppr(docx: &[u8], words: &str) -> String {
    let xml = part(docx, "word/document.xml");
    let at = xml.find(words).unwrap_or_else(|| panic!("no {words}"));
    let from = xml[..at]
        .rfind("<w:p>")
        .max(xml[..at].rfind("<w:p "))
        .unwrap();
    let p = &xml[from..at];
    match (p.find("<w:pPr>"), p.find("</w:pPr>")) {
        (Some(a), Some(b)) => p[a + 7..b].to_string(),
        _ => String::new(),
    }
}

fn line(like: &Paragraph, words: &str) -> Paragraph {
    let mut p = like.clone();
    p.runs = vec![CharacterRun {
        text: words.into(),
        ..like.runs.first().cloned().unwrap_or_default()
    }];
    p
}

/// A new document with a paragraph per word, `set` applied to each.
fn written(words: &[&str], set: impl Fn(&str, &mut Paragraph)) -> (Vec<u8>, Vec<String>) {
    let blank = doc_file::blank(Some(Paper::A4), "en-GB").unwrap();
    edited(&blank, |doc, id| {
        let story = story(doc, id);
        let first = story.paragraphs[0].clone();
        story.paragraphs = words
            .iter()
            .map(|w| {
                let mut p = line(&first, w);
                set(w, &mut p);
                p
            })
            .collect();
    })
}

fn list(p: &mut Paragraph, kind: &str) {
    p.bullets_list_type = Some(kind.into());
}

#[test]
fn what_is_set_on_a_paragraph_is_saved_and_comes_back__feat__plugin_doc_save_back() {
    let words = [
        "Plain",
        "Centred",
        "Justified",
        "Indented",
        "Spaced",
        "Shaded",
        "Boxed",
    ];
    let (docx, losses) = written(&words, |w, p| match w {
        "Centred" => p.justification = Some(Justification::CenterAlign),
        "Justified" => p.justification = Some(Justification::LeftJustified),
        "Indented" => {
            p.left_indent = Some(36.0);
            p.right_indent = Some(18.0);
            p.first_line_indent = Some(-18.0);
        }
        "Spaced" => {
            p.space_before = Some(24.0);
            p.space_after = Some(6.0);
            p.runs[0].leading = Some(19.8);
        }
        "Shaded" => {
            p.shading.on = Some(true);
            p.shading.color = Some("Color/Red".into());
            p.shading.tint = Some(20.0);
        }
        "Boxed" => {
            p.border.on = Some(true);
            p.border.weight = Some(0.5);
            p.border.color = Some("Color/Black".into());
        }
        _ => {}
    });
    assert!(losses.is_empty(), "{losses:?}");
    assert_eq!(ppr(&docx, "Plain"), "");
    assert_eq!(ppr(&docx, "Centred"), r#"<w:jc w:val="center"/>"#);
    assert_eq!(ppr(&docx, "Justified"), r#"<w:jc w:val="both"/>"#);
    assert_eq!(
        ppr(&docx, "Indented"),
        r#"<w:ind w:left="720" w:right="360" w:hanging="360"/>"#
    );
    assert_eq!(
        ppr(&docx, "Spaced"),
        r#"<w:spacing w:before="480" w:after="120" w:line="360" w:lineRule="auto"/>"#
    );
    assert_eq!(
        ppr(&docx, "Shaded"),
        r#"<w:shd w:val="clear" w:color="auto" w:fill="FFCCCC"/>"#
    );
    assert!(ppr(&docx, "Boxed").contains(r#"<w:top w:val="single" w:sz="4""#));

    let back = paragraphs(&docx);
    let texts: Vec<&str> = back.iter().map(|p| p.runs[0].text.as_str()).collect();
    assert_eq!(texts, words);
    assert_eq!(back[1].justification, Some(Justification::CenterAlign));
    assert_eq!(back[3].left_indent, Some(36.0));
    assert_eq!(back[3].first_line_indent, Some(-18.0));
}

/// A bold 24 pt line, an empty one Enter left after it and one typed there
/// (engine ADR 1018): saved into a file, and into one that has such a line.
#[test]
fn the_lines_enter_starts_keep_their_look__feat__plugin_doc_save_back() {
    let look = |p: &mut Paragraph| {
        p.justification = Some(Justification::CenterAlign);
        p.runs[0].font_style = Some("Bold".into());
        p.runs[0].point_size = Some(24.0);
    };
    let (one_file, losses) = written(&["One", "", "Two"], |_, p| look(p));
    assert!(losses.is_empty(), "{losses:?}");
    let (first, _) = written(&["One", "Last"], |w, p| {
        if w == "One" {
            look(p);
        }
    });
    let (into_one, losses) = edited(&first, |doc, id| {
        let paragraphs = &mut story(doc, id).paragraphs;
        let (empty, two) = (line(&paragraphs[0], ""), line(&paragraphs[0], "Two"));
        paragraphs.splice(1..1, [empty, two]);
    });
    assert!(losses.is_empty(), "{losses:?}");
    for docx in [one_file, into_one] {
        let back = paragraphs(&docx);
        for (at, text) in [(0, "One"), (2, "Two")] {
            let run = &back[at].runs[0];
            assert_eq!(run.text, text);
            assert_eq!(back[at].justification, Some(Justification::CenterAlign));
            assert_eq!(run.font_style.as_deref(), Some("Bold"), "{text:?}");
            assert_eq!(run.point_size, Some(24.0), "{text:?}");
        }
        // The empty line has the text's look on its paragraph mark.
        let xml = part(&docx, "word/document.xml");
        let (one, two) = (xml.find("One").unwrap(), xml.find("Two").unwrap());
        let run = xml[..one].rfind("<w:r><w:rPr>").unwrap() + "<w:r>".len();
        let end = run + xml[run..].find("</w:rPr>").unwrap() + "</w:rPr>".len();
        let empty = format!("{}</w:pPr></w:p>", &xml[run..end]);
        assert!(xml[one..two].contains(&empty), "{}", &xml[run..two]);
    }
}

/// What was set on a paragraph stays on it when another one is put before
/// the file's first.
#[test]
fn a_paragraph_put_first_moves_no_formatting__feat__plugin_doc_save_back() {
    let (docx, _) = written(&["One", "Two"], |_, _| {});
    let (docx, losses) = edited(&docx, |doc, id| {
        let paragraphs = &mut story(doc, id).paragraphs;
        paragraphs[1].justification = Some(Justification::RightAlign);
        let first = line(&paragraphs[0], "Zero");
        paragraphs.insert(0, first);
    });
    assert!(losses.is_empty(), "{losses:?}");
    let back = paragraphs(&docx);
    let set: Vec<_> = back
        .iter()
        .map(|p| (p.runs[0].text.as_str(), p.justification))
        .collect();
    let right = Some(Justification::RightAlign);
    assert_eq!(set, [("Zero", None), ("One", None), ("Two", right)]);
}

#[test]
fn lists_made_in_a_document_without_any_are_word_s_own__feat__plugin_doc_save_back() {
    let words = [
        "Milk", "Bread", "Then", "First", "Second", "Again", "Anew", "Last",
    ];
    let (docx, losses) = written(&words, |w, p| match w {
        "Milk" => list(p, "BulletList"),
        "Bread" => {
            list(p, "BulletList");
            p.list_level.level = Some(2);
        }
        "First" | "Second" | "Anew" => list(p, "NumberedList"),
        "Last" => {
            list(p, "NumberedList");
            p.numbering_continue = Some(false);
            p.numbering_start_at = Some(7);
        }
        _ => {}
    });
    assert!(losses.is_empty(), "{losses:?}");
    let number = |words: &str| {
        let ppr = ppr(&docx, words);
        let val = |tag: &str| {
            let from = ppr.find(tag)? + tag.len();
            ppr[from..].split('"').next()?.parse::<u32>().ok()
        };
        val("<w:ilvl w:val=\"").zip(val("<w:numId w:val=\""))
    };
    let (_, bullets) = number("Milk").unwrap();
    assert_eq!(number("Milk"), Some((0, bullets)));
    assert_eq!(number("Bread"), Some((1, bullets)));
    assert_eq!(number("Then"), None);
    // Two items in a row are one list; after other text a new one begins.
    let (_, first) = number("First").unwrap();
    assert_ne!(first, bullets);
    assert_eq!(number("Second"), Some((0, first)));
    assert_eq!(number("Again"), None);
    let (_, anew) = number("Anew").unwrap();
    assert_ne!(anew, first);
    let (_, last) = number("Last").unwrap();
    assert!(![bullets, first, anew].contains(&last));
    let numbering = part(&docx, "word/numbering.xml");
    assert!(numbering.contains(r#"<w:numFmt w:val="bullet"/>"#));
    assert!(numbering.contains(r#"<w:start w:val="7"/>"#));
    let kinds: Vec<_> = paragraphs(&docx)
        .into_iter()
        .map(|p| p.bullets_list_type.unwrap_or_default())
        .collect();
    let (b, n) = ("BulletList", "NumberedList");
    assert_eq!(kinds, [b, b, "", n, n, "", n, n]);
}

#[test]
fn a_list_of_several_levels_keeps_what_its_levels_say__feat__plugin_doc_save_back() {
    let blank = doc_file::blank(Some(Paper::A4), "en-GB").unwrap();
    let (docx, losses) = edited(&blank, |doc, id| {
        let level = |level: u32, expression: &str, format: &str| NumberingLevelDef {
            level,
            list_type: Some("NumberedList".into()),
            format: Some(format.into()),
            expression: Some(expression.into()),
            left_indent: Some(18.0 * (level as f32 + 1.0)),
            first_line_indent: Some(-18.0),
            ..NumberingLevelDef::default()
        };
        let list = NumberingListDef {
            self_id: "NumberingList/legal".into(),
            levels: vec![level(1, "%1.", "decimal"), level(2, "%1.%2.", "lowerRoman")],
            ..NumberingListDef::default()
        };
        doc.styles
            .numbering_lists
            .insert(list.self_id.clone(), list);
        let story = story(doc, id);
        let first = story.paragraphs[0].clone();
        story.paragraphs = [("Chapter", 1), ("Section", 2)]
            .into_iter()
            .map(|(words, level)| {
                let mut p = line(&first, words);
                p.applied_numbering_list = Some("NumberingList/legal".into());
                p.bullets_list_type = Some("NumberedList".into());
                p.list_level.level = Some(level);
                p
            })
            .collect();
    });
    assert!(losses.is_empty(), "{losses:?}");
    let numbering = part(&docx, "word/numbering.xml");
    assert!(
        numbering.contains(r#"<w:lvlText w:val="%1.%2."/>"#),
        "{numbering}"
    );
    assert!(numbering.contains(r#"<w:numFmt w:val="lowerRoman"/>"#));
    assert!(numbering.contains(r#"<w:ind w:left="1080" w:hanging="360"/>"#));
    assert_eq!(
        ppr(&docx, "Chapter").replace("\"0\"", "\"1\""),
        ppr(&docx, "Section")
    );
}

#[test]
fn a_word_list_goes_on_ends_and_starts_again__feat__plugin_doc_save_back() {
    let docx = fixture("list-body.docx");
    let was = paragraphs(&docx);
    let items: Vec<usize> = (0..was.len())
        .filter(|i| was[*i].bullets_list_type.is_some())
        .collect();
    let words = |i: usize| -> String { was[i].runs.iter().map(|r| r.text.as_str()).collect() };
    let (first, second) = (items[0], items[1]);

    // One level down stays in Word's list.
    let (down, losses) = edited(&docx, |doc, id| {
        story(doc, id).paragraphs[second].list_level.level = Some(2);
    });
    assert!(losses.is_empty(), "{losses:?}");
    let id = |ppr: &str| {
        let from = ppr.find("<w:numId").unwrap();
        ppr[from..].split('>').next().unwrap().to_string()
    };
    assert_eq!(
        id(&ppr(&down, &words(second))),
        id(&ppr(&docx, &words(second)))
    );
    assert!(ppr(&down, &words(second)).contains(r#"<w:ilvl w:val="1"/>"#));
    assert_eq!(
        part(&down, "word/numbering.xml"),
        part(&docx, "word/numbering.xml")
    );

    // No item any more: Word's list is turned off.
    let (off, losses) = edited(&docx, |doc, id| {
        let p = &mut story(doc, id).paragraphs[second];
        p.bullets_list_type = Some("NoList".into());
        p.left_indent = None;
        p.first_line_indent = None;
    });
    assert!(losses.is_empty(), "{losses:?}");
    assert!(ppr(&off, &words(second)).contains(r#"<w:numId w:val="0"/>"#));
    assert!(ppr(&off, &words(first)) == ppr(&docx, &words(first)));
    assert_eq!(paragraphs(&off)[second].bullets_list_type, None);
}

#[test]
fn only_what_was_set_changes_in_a_paragraph_of_the_file__feat__plugin_doc_save_back() {
    let docx = fixture("direct-format.docx");
    let was = paragraphs(&docx);
    let at = was.iter().position(|p| !p.runs.is_empty()).unwrap();
    let words = was[at].runs[0].text.clone();
    let (out, losses) = edited(&docx, |doc, id| {
        story(doc, id).paragraphs[at].justification = Some(Justification::RightAlign);
    });
    assert!(losses.is_empty(), "{losses:?}");
    let (old, new) = (ppr(&docx, &words), ppr(&out, &words));
    let jc = |ppr: &str| {
        let from = ppr.find("<w:jc ")?;
        Some(ppr[from..=from + ppr[from..].find('>')?].to_string())
    };
    assert_eq!(jc(&new).as_deref(), Some(r#"<w:jc w:val="right"/>"#));
    let without = |ppr: &str| ppr.replace(&jc(ppr).unwrap_or_default(), "");
    assert_eq!(without(&new), without(&old));
    let (a, b) = (
        part(&docx, "word/document.xml"),
        part(&out, "word/document.xml"),
    );
    let rest = |xml: &str, ppr: &str| xml.replacen(&format!("<w:pPr>{ppr}</w:pPr>"), "", 1);
    assert_eq!(rest(&a, &old), rest(&b, &new));
}

#[test]
fn formatting_in_a_table_s_cell_is_said_to_be_lost__feat__plugin_doc_save_back() {
    let docx = fixture("table-body.docx");
    let (_, losses) = edited(&docx, |doc, id| {
        let paragraphs = &mut story(doc, id).paragraphs;
        let table = paragraphs.iter_mut().find_map(|p| p.table.as_mut());
        let cell = &mut table.expect("a table").cells[0];
        cell.paragraphs[0].justification = Some(Justification::CenterAlign);
    });
    assert_eq!(losses.len(), 1, "{losses:?}");
    assert!(losses[0].contains("1 of the table's cells"), "{losses:?}");
}

#[test]
fn what_cannot_be_written_is_said__feat__plugin_doc_save_back() {
    let blank = doc_file::blank(Some(Paper::A4), "en-GB").unwrap();
    let with = |at: usize, set: fn(&mut Paragraph)| {
        let (_, losses) = edited(&blank, |doc, id| {
            let story = story(doc, id);
            let first = story.paragraphs[0].clone();
            story.paragraphs = vec![line(&first, "One"), line(&first, "Two")];
            set(&mut story.paragraphs[at]);
        });
        assert_eq!(losses.len(), 1, "{losses:?}");
        losses[0].clone()
    };
    // In a paragraph the file had and in one that was added.
    for at in [0, 1] {
        let link = with(at, |p| {
            p.runs[0].hyperlink_source = Some("HyperlinkTextSource/u1".into());
        });
        assert!(link.contains("link(s) made on the canvas"), "{link}");
        let picture = with(at, |p| {
            p.anchored_frames.push(AnchoredFrame::default());
            p.anchored_frame_offsets.push(0);
        });
        assert!(picture.contains("a picture"), "{picture}");
        let other = with(at, |p| {
            p.drop_cap_lines = 3;
            p.drop_cap_characters = 1;
            p.runs[0].decorations.highlight_color = Some("Color/Red".into());
        });
        assert!(other.ends_with("drop cap, highlight"), "{other}");
    }
    let table = with(1, |p| {
        p.runs.clear();
        p.table = Some(Table {
            self_id: Some("t".into()),
            column_count: 1,
            body_row_count: 1,
            ..Table::default()
        });
    });
    assert!(table.contains("table"), "{table}");
}
