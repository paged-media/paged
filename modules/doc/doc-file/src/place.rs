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

//! A Word file placed in a document: one text frame with all of its text,
//! and the floats and text boxes of its first page. It is a snippet of page
//! items (engine ADR 193), so the engine pastes it as it pastes any copy,
//! in one undo step: with its stories, the styles and swatches the document
//! lacks, its links, and the Word package the frame names.

use docx_lower::ir::{diag, Diagnostic, LossSeverity, LoweredDoc};
use paged_model::{
    Bounds, FrameRef, HyperlinkDestinationKind, Spread, Story, TextFrame, ENDNOTE_REFERENCE_MARKER,
    FOOTNOTE_REFERENCE_MARKER,
};
use paged_scene::snippet::{ItemSnippet, SnippetPart, SnippetResources, SNIPPET_FORMAT};
use paged_scene::Document;
use paged_store::text_clip::TextClip;
use serde::Serialize;

use crate::files::OpenReport;
use crate::parts::{Label, PREFIX};
use crate::DocSession;

/// A Word file ready to be placed.
#[derive(Debug)]
pub struct Placed {
    /// The snippet's JSON, for `pasteElements` with no centre.
    pub snippet: String,
    /// How many page items it is.
    pub items: u32,
    pub report: Report,
}

/// What placing a file found.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    #[serde(flatten)]
    pub file: OpenReport,
    /// Which of the items the text is in, back to front: the frame that
    /// names the Word package.
    pub frame: usize,
    /// What the placed text states differently from Word, or leaves out.
    pub losses: Vec<Diagnostic>,
}

/// Read a Word, RTF or OpenDocument file to place it on a page, in the box
/// `area` (`[top, left, bottom, right]` on the page) or, without one, where
/// its own first page has its text.
pub fn place(bytes: &[u8], name: &str, area: Option<[f32; 4]>) -> Result<Placed, String> {
    let (mut session, file) = DocSession::open_file(bytes, name)?;
    session.place(file, area)
}

/// A file's text, to be pasted at a caret (engine ADR 1517).
#[derive(Debug)]
pub struct TextCopy {
    pub text: String,
    /// The formatting of `text`, for `formatInsertedText`.
    pub formatting: String,
    /// The styles and swatches it names, as a snippet without items: pasted
    /// first, it gives the document those it lacks.
    pub styles: String,
    pub paragraphs: usize,
}

/// Read the text of a Word, RTF or OpenDocument file to paste it. Its
/// tables, notes, links and pictures are not text and stay behind.
pub fn text_copy(bytes: &[u8], name: &str) -> Result<TextCopy, String> {
    let (mut session, file) = DocSession::open_file(bytes, name)?;
    session.set_placed(true);
    let document = session.build(&file.save_name).document;
    let story = document.stories.first().map(|s| &s.story);
    let all = story.map_or(&[][..], |s| &s.paragraphs);
    let mut paragraphs: Vec<_> = all.iter().filter(|p| p.table.is_none()).cloned().collect();
    let note = |c: char| c == FOOTNOTE_REFERENCE_MARKER || c == ENDNOTE_REFERENCE_MARKER;
    for run in paragraphs.iter_mut().flat_map(|p| &mut p.runs) {
        run.text.retain(|c| !note(c));
    }
    let (text, clip) = TextClip::of(&paragraphs);
    let styles = ItemSnippet {
        format: SNIPPET_FORMAT.into(),
        resources: resources(document),
        ..ItemSnippet::default()
    };
    Ok(TextCopy {
        text,
        formatting: clip.to_json().ok_or("the text cannot be copied")?,
        styles: serde_json::to_string(&styles).map_err(|e| e.to_string())?,
        paragraphs: paragraphs.len(),
    })
}

/// The lowering of a document placed in another: its sections are one text,
/// its pages' headers and footers stay behind, and so do its endnotes, whose
/// story is a page of its own.
pub(crate) fn placed_form(ir: &mut LoweredDoc) {
    ir.masters.clear();
    for s in &mut ir.sections {
        s.story = 0;
    }
    let left_out = docx_export::notes::leave_out_endnotes(ir);
    if left_out > 0 {
        ir.diagnostics.push(Diagnostic::new(
            "docx.note.place",
            LossSeverity::Dropped,
            format!(
                "{left_out} endnote(s) are not placed (their notes are a page of the document's \
                 own); the Word file keeps them"
            ),
        ));
    }
}

impl DocSession {
    /// This document, read from `file`, placed in another ([`place`]): the
    /// session goes on with it as placed.
    pub fn place(&mut self, file: OpenReport, area: Option<[f32; 4]>) -> Result<Placed, String> {
        self.set_placed(true);
        let lowered = self.lowered();
        let built = self.build(&file.save_name);
        let document = built.document;
        let first = document.spreads.first().ok_or("the document has no page")?;
        let mut spread = Spread {
            pages: Vec::new(),
            page_margins: Default::default(),
            ..first.spread.clone()
        };
        let frame = spread
            .text_frames
            .first_mut()
            .ok_or("the document has no text")?;
        if let Some(area) = area {
            set_box(frame, area);
        }
        frame.next_text_frame = None;
        let id = frame.self_id.clone().unwrap_or_default();
        let b = frame.bounds;
        let mut items = spread.frames_in_order.iter();
        let text = |r: &FrameRef| matches!(r, FrameRef::TextFrame(0));
        let at = items.position(text).unwrap_or_default();
        let label = Label {
            part: "placed/source.docx".into(),
            blocks: Some(lowered.story.blocks.len()),
            file_name: Some(file.save_name.clone()),
            mid_page_columns: Some(self.options().mid_page_columns),
            table_paragraphs: Some(true),
            carries_fonts: Some(true),
            ..Label::default()
        };
        label.put(&mut spread, &id);

        let mut stories = document.stories.clone();
        for s in &mut stories {
            // The frame stays one frame.
            s.story.grow = None;
        }
        let (hyperlinks, destinations) = links(&document);
        let fonts = self.embedded_fonts();
        let carried = paged_store::fonts::parts(&fonts.usable).into_iter();
        let carried = carried.map(|(path, bytes)| SnippetPart {
            path,
            bytes: Some(bytes),
        });
        let source = SnippetPart {
            path: format!("{PREFIX}{}", label.part),
            bytes: Some(self.source().to_vec().into()),
        };
        let snippet = ItemSnippet {
            format: SNIPPET_FORMAT.into(),
            text: plain_text(&stories[0].story),
            spread,
            stories,
            hyperlinks,
            destinations,
            bounds: [b.top, b.left, b.bottom, b.right],
            page_origin: Some([0.0, 0.0]),
            page_id: None,
            resources: resources(document),
            parts: std::iter::once(source).chain(carried).collect(),
        };
        let mut losses: Vec<Diagnostic> = file.notes();
        losses.extend(lowered.diagnostics);
        losses.extend(built.losses);
        losses.extend(fonts.diagnostics.iter().map(|m| diag::info(m.clone(), 0)));
        Ok(Placed {
            items: snippet.spread.frames_in_order.len() as u32,
            snippet: serde_json::to_string(&snippet).map_err(|e| e.to_string())?,
            report: Report {
                file,
                frame: at,
                losses,
            },
        })
    }
}

/// The swatches and styles of the document.
fn resources(document: Document) -> SnippetResources {
    let Document {
        palette, styles, ..
    } = document;
    SnippetResources {
        colors: palette.colors.into_iter().collect(),
        swatches: palette.swatches.into_iter().collect(),
        gradients: palette.gradients.into_iter().collect(),
        paragraph_styles: styles.paragraph_styles.into_iter().collect(),
        character_styles: styles.character_styles.into_iter().collect(),
        object_styles: styles.object_styles.into_iter().collect(),
        stroke_styles: styles.stroke_styles.into_iter().collect(),
        ..SnippetResources::default()
    }
}

/// Give the frame the box `[top, left, bottom, right]`.
fn set_box(frame: &mut TextFrame, [top, left, bottom, right]: [f32; 4]) {
    frame.bounds = Bounds {
        top,
        left,
        bottom,
        right,
    };
    let corners = [(left, top), (left, bottom), (right, bottom), (right, top)];
    for (a, at) in frame.anchors.iter_mut().zip(corners) {
        (a.anchor, a.left, a.right) = (at, at, at);
    }
}

/// The document's links to addresses, each destination named by its address:
/// the documents placed on one page number theirs alike.
fn links(
    document: &Document,
) -> (
    Vec<paged_model::Hyperlink>,
    Vec<paged_model::HyperlinkDestination>,
) {
    let mut links = Vec::new();
    let mut destinations: Vec<paged_model::HyperlinkDestination> = Vec::new();
    for link in &document.designmap.hyperlinks {
        let to = document.designmap.hyperlink_destinations.iter();
        let url = to
            .filter(|d| Some(&d.self_id) == link.destination.as_ref())
            .find_map(|d| match &d.kind {
                HyperlinkDestinationKind::Url(url) => Some(url),
                _ => None,
            });
        let Some(url) = url else {
            continue;
        };
        let id = format!("HyperlinkURLDestination/{}", url.replace('%', "%25"));
        links.push(paged_model::Hyperlink {
            destination: Some(id.clone()),
            ..link.clone()
        });
        if destinations.iter().all(|d| d.self_id != id) {
            destinations.push(paged_model::HyperlinkDestination {
                self_id: id,
                kind: HyperlinkDestinationKind::Url(url.clone()),
            });
        }
    }
    (links, destinations)
}

fn plain_text(story: &Story) -> String {
    let lines = story.paragraphs.iter();
    let line =
        |p: &paged_model::Paragraph| -> String { p.runs.iter().map(|r| r.text.as_str()).collect() };
    lines.map(line).collect::<Vec<_>>().join("\n")
}
