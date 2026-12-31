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

//! Footnotes of a story with no source part, and of one whose part cannot be
//! patched (ADR 163, amendment of 2026-12-31): the writer writes them.

use idml_export::emit_story_part_for_test;
use idml_export::footnotes::paragraph_texts;
use idml_export::rewrite::rewrite_story;
use idml_import::{parse_story, Story};

fn story(body: &str) -> Story {
    parse_story(part(body).as_bytes()).expect("parses")
}

fn part(body: &str) -> String {
    format!(r#"<idPkg:Story xmlns:idPkg="x"><Story Self="s">{body}</Story></idPkg:Story>"#)
}

fn range(text: &str) -> String {
    format!("<CharacterStyleRange><Content>{text}</Content></CharacterStyleRange>")
}

/// A note of three paragraphs, the second empty, with a tab stop, a font and
/// a link in them.
const NOTE: &str = r#"<Footnote Self="n1"><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/Note" LeftIndent="12"><Properties><TabList type="list"><ListItem type="record"><Alignment type="enumeration">RightAlign</Alignment><AlignmentCharacter type="string">.</AlignmentCharacter><Leader type="string">.</Leader><Position type="unit">216</Position></ListItem></TabList></Properties><CharacterStyleRange PointSize="8"><Properties><AppliedFont type="string">Source Serif 4</AppliedFont></Properties><Content><?ACE 4?>	The note.</Content><Br/></CharacterStyleRange></ParagraphStyleRange><ParagraphStyleRange><CharacterStyleRange><Br/></CharacterStyleRange></ParagraphStyleRange><ParagraphStyleRange><CharacterStyleRange><HyperlinkTextSource Self="HyperlinkTextSource/h" Name="h" Hidden="false"><Content>paged.media</Content></HyperlinkTextSource></CharacterStyleRange></ParagraphStyleRange></Footnote>"#;

fn noted(id: &str, text: &str) -> String {
    let note = NOTE.replace("n1", id);
    format!("<CharacterStyleRange>{note}<Content>{text}</Content></CharacterStyleRange>")
}

fn paragraph(ranges: &str) -> String {
    format!("<ParagraphStyleRange>{ranges}</ParagraphStyleRange>")
}

/// What a story's text and notes read as.
fn reads(story: &Story) -> Vec<(String, String)> {
    let notes = |p: &idml_import::Paragraph| serde_json::to_string(&p.footnotes).unwrap();
    let text = |p: &idml_import::Paragraph| p.runs.iter().map(|r| r.text.as_str()).collect();
    story
        .paragraphs
        .iter()
        .map(|p| (text(p), notes(p)))
        .collect()
}

#[track_caller]
fn written_fresh_reads_the_same(model: &Story) {
    let out = emit_story_part_for_test("s", model).expect("writes");
    let back = parse_story(&out).expect("reads");
    assert_eq!(reads(&back), reads(model));
}

#[test]
fn a_new_story_writes_its_footnotes_whole() {
    let model = story(&paragraph(&(range("one") + &noted("n1", ": two."))));
    let p = &model.paragraphs[0];
    assert_eq!(p.footnotes.len(), 1);
    assert_eq!(p.footnotes[0].paragraphs.len(), 3);
    written_fresh_reads_the_same(&model);
}

/// As a Word document's: the reference is a run of its own.
#[test]
fn a_reference_in_a_run_of_its_own_keeps_the_text_after_it() {
    let mut model = story(&paragraph(&(range("one") + &noted("n1", ": two."))));
    let p = &mut model.paragraphs[0];
    let at = p.runs.len() - 1;
    let mut after = p.runs[at].clone();
    let mark = after.text.remove(0);
    p.runs[at].text = mark.to_string();
    p.runs.push(after);
    written_fresh_reads_the_same(&model);

    // Its part, saved again, and again after an edit.
    let part = emit_story_part_for_test("s", &model).unwrap();
    let again = rewrite_story(&part, &model).unwrap();
    assert_eq!(reads(&parse_story(&again).unwrap()), reads(&model));
    model.paragraphs[0].runs.last_mut().unwrap().text = ": three.".into();
    let edited = rewrite_story(&again, &model).unwrap();
    assert_eq!(reads(&parse_story(&edited).unwrap()), reads(&model));
}

/// A run cut into ranges at a next page number, or at an object, keeps the
/// notes of each stretch.
#[test]
fn notes_in_a_run_that_is_cut_stand_where_they_stood() {
    let next = r#"<CharacterStyleRange PageNumberType="NextPageNumber"><Content><?ACE 18?></Content></CharacterStyleRange>"#;
    let mut model = story(&paragraph(
        &(noted("n1", " to ") + next + &noted("n2", " end")),
    ));
    let p = &mut model.paragraphs[0];
    let text: String = p.runs.iter().map(|r| r.text.as_str()).collect();
    p.runs.truncate(1);
    p.runs[0].text = text;
    assert_eq!(p.footnotes.len(), 2);
    written_fresh_reads_the_same(&model);

    let object = r#"<CharacterStyleRange><Rectangle Self="r" ItemTransform="1 0 0 1 0 0"/></CharacterStyleRange>"#;
    let mut model = story(&paragraph(
        &(noted("n1", "one ") + object + &noted("n2", " two")),
    ));
    let p = &mut model.paragraphs[0];
    let text: String = p.runs.iter().map(|r| r.text.as_str()).collect();
    p.runs.truncate(1);
    p.runs[0].text = text;
    assert_eq!((p.footnotes.len(), p.anchored_frames.len()), (2, 1));
    written_fresh_reads_the_same(&model);
}

/// The part an earlier version wrote: an empty range where the reference is.
#[test]
fn a_part_that_lacks_the_note_gets_it_and_keeps_the_text_after_it() {
    let mut model = story(&paragraph(&(range("one") + &noted("n1", ": two."))));
    let p = &mut model.paragraphs[0];
    let at = p.runs.len() - 1;
    let mut after = p.runs[at].clone();
    let mark = after.text.remove(0);
    p.runs[at].text = mark.to_string();
    p.runs.push(after);
    let earlier = part(&paragraph(
        &(range("one") + "<CharacterStyleRange></CharacterStyleRange>" + &range(": two.")),
    ));
    let out = rewrite_story(earlier.as_bytes(), &model).unwrap();
    assert_eq!(reads(&parse_story(&out).unwrap()), reads(&model));
}

/// A paragraph taken out of a story that has a footnote: the rest keeps its
/// own text and note.
#[test]
fn a_story_with_a_footnote_can_lose_a_paragraph() {
    let lines = [
        paragraph("<CharacterStyleRange><Content>first</Content><Br/></CharacterStyleRange>"),
        paragraph("<CharacterStyleRange><Content>second</Content><Br/></CharacterStyleRange>"),
        paragraph(&(range("third") + &noted("n1", " end"))),
    ];
    let source = part(&lines.concat());
    let mut model = parse_story(source.as_bytes()).unwrap();
    // Unchanged, it passes through byte for byte.
    let same = rewrite_story(source.as_bytes(), &model).unwrap();
    assert_eq!(String::from_utf8(same).unwrap(), source);
    model.paragraphs.remove(1);
    let out = rewrite_story(source.as_bytes(), &model).unwrap();
    let back = parse_story(&out).unwrap();
    assert_eq!(
        paragraph_texts(&back.paragraphs),
        paragraph_texts(&model.paragraphs)
    );
    assert_eq!(reads(&back), reads(&model));
}
