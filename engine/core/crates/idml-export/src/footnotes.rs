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

//! A story's footnotes in its IDML part (ADR 163): a note written from the
//! model, and the check that a patched part still reads as the story.

use std::io::Cursor;

use idml_import::{Paragraph, Story};
use quick_xml::events::{BytesEnd, BytesStart, Event};
use quick_xml::Writer;

use crate::rewrite::{emit_start_with_attrs, fresh_story_part, write_run_content_as};

/// `out`, or the story written fresh when `out` reads as other text than the
/// model's and the fresh part does not. Ranges are matched to runs by their
/// order, and a part written before the minted-story writer knew footnotes
/// (ADR 163, amendment of 2026-12-31) holds an empty range, which reads as no
/// run, where a note belongs: the note then took the place of the text after
/// it. Asked of stories with footnotes only.
pub(crate) fn with_its_notes(
    out: Vec<u8>,
    original: &[u8],
    story: &Story,
    host_width: Option<f32>,
) -> Result<Vec<u8>, quick_xml::Error> {
    let reads_as_the_model = |part: &[u8]| {
        idml_import::parse_story(part).is_ok_and(|read| {
            paragraph_texts(&read.paragraphs) == paragraph_texts(&story.paragraphs)
        })
    };
    if story.paragraphs.iter().all(|p| p.footnotes.is_empty()) || reads_as_the_model(&out) {
        return Ok(out);
    }
    let fresh = fresh_story_part(original, story, host_width)?;
    Ok(if reads_as_the_model(&fresh) {
        fresh
    } else {
        out
    })
}

/// Each paragraph's text, to compare a story with its re-read export.
///
/// Empty paragraphs are left out: the parser drops a paragraph with
/// neither text nor table on read, so one the model still holds (a
/// frame's initial empty paragraph) is a read-side asymmetry, not lost
/// text.
///
/// A paragraph holding a table compares without one trailing "\n". A
/// table with no anchor after text means "the text is a paragraph of its
/// own and the table follows it" (`inline_objects`), and the writer spells
/// that `text<Br/><Table/>`; the reader keeps that mark as a "\n" in the
/// host paragraph (idml-import, the `Table` arm). The same mark, implied on
/// one side and spelled on the other: the showcase's DOCX manuscript story
/// was reported as exporting different text for it.
pub fn paragraph_texts(paras: &[Paragraph]) -> Vec<String> {
    paras
        .iter()
        .map(|p| {
            let mut text: String = p.runs.iter().map(|r| r.text.as_str()).collect();
            if p.table.is_some() && text.ends_with('\n') {
                text.pop();
            }
            text
        })
        .filter(|t| !t.is_empty())
        .collect()
}

/// The start of a run's `<HyperlinkTextSource>`, when it has one.
pub(crate) fn open_text_source(
    writer: &mut Writer<Cursor<Vec<u8>>>,
    source: Option<&str>,
) -> Result<(), quick_xml::Error> {
    let Some(source) = source else {
        return Ok(());
    };
    emit_start_with_attrs(
        writer,
        "HyperlinkTextSource",
        &[
            ("Self", source.to_string()),
            (
                "Name",
                source.rsplit('/').next().unwrap_or(source).to_string(),
            ),
            ("Hidden", "false".to_string()),
        ],
    )
}

pub(crate) fn close_text_source(
    writer: &mut Writer<Cursor<Vec<u8>>>,
    source: Option<&str>,
) -> Result<(), quick_xml::Error> {
    if source.is_some() {
        writer.write_event(Event::End(BytesEnd::new("HyperlinkTextSource")))?;
    }
    Ok(())
}

/// A `<Footnote>` from the model, as InDesign writes one: its paragraphs as
/// ranges, its number (the reference character opening its text) as
/// `<?ACE 4?>`, a paragraph mark `<Br/>` closing every paragraph but the
/// last.
pub(crate) fn write_footnote(
    writer: &mut Writer<Cursor<Vec<u8>>>,
    note: &idml_import::story::Footnote,
) -> Result<(), quick_xml::Error> {
    let mut start = BytesStart::new("Footnote");
    if let Some(id) = &note.self_id {
        start.push_attribute(("Self", id.as_str()));
    }
    writer.write_event(Event::Start(start))?;
    let last = note.paragraphs.len().saturating_sub(1);
    for (pi, p) in note.paragraphs.iter().enumerate() {
        emit_start_with_attrs(
            writer,
            "ParagraphStyleRange",
            &crate::emit::paragraph_attrs(p),
        )?;
        crate::emit::emit_paragraph_properties(writer, p)?;
        if p.runs.is_empty() {
            // An empty line: its mark needs a range to stand in.
            emit_start_with_attrs(writer, "CharacterStyleRange", &[])?;
            if pi < last {
                writer.write_event(Event::Empty(BytesStart::new("Br")))?;
            }
            writer.write_event(Event::End(BytesEnd::new("CharacterStyleRange")))?;
        }
        let last_run = p.runs.len().saturating_sub(1);
        for (ri, r) in p.runs.iter().enumerate() {
            emit_start_with_attrs(
                writer,
                "CharacterStyleRange",
                &crate::emit::character_run_attrs(r),
            )?;
            crate::emit::emit_applied_font(writer, &r.font)?;
            open_text_source(writer, r.hyperlink_source.as_deref())?;
            write_run_content_as(writer, &r.text, true)?;
            close_text_source(writer, r.hyperlink_source.as_deref())?;
            if pi < last && ri == last_run {
                writer.write_event(Event::Empty(BytesStart::new("Br")))?;
            }
            writer.write_event(Event::End(BytesEnd::new("CharacterStyleRange")))?;
        }
        writer.write_event(Event::End(BytesEnd::new("ParagraphStyleRange")))?;
    }
    writer.write_event(Event::End(BytesEnd::new("Footnote")))?;
    Ok(())
}
