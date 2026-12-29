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

use docx_lower::ir::{Diagnostic, LossSeverity, LoweredDoc};
use paged_model::{Bounds, HyperlinkDestinationKind, Spread, Story, TextFrame};
use paged_scene::snippet::{ItemSnippet, SnippetPart, SnippetResources, SNIPPET_FORMAT};
use paged_scene::Document;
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
    /// What the placed text states differently from Word, or leaves out.
    pub losses: Vec<Diagnostic>,
}

/// Read a Word, RTF or OpenDocument file to place it on a page, in the box
/// `area` (`[top, left, bottom, right]` on the page) or, without one, where
/// its own first page has its text.
pub fn place(bytes: &[u8], name: &str, area: Option<[f32; 4]>) -> Result<Placed, String> {
    let (mut session, file) = DocSession::open_file(bytes, name)?;
    session.set_placed(true);
    session.place(file, area)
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
    fn place(&self, file: OpenReport, area: Option<[f32; 4]>) -> Result<Placed, String> {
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
        let label = Label {
            part: "placed/source.docx".into(),
            blocks: Some(lowered.story.blocks.len()),
            file_name: Some(file.save_name.clone()),
            mid_page_columns: Some(self.options().mid_page_columns),
            table_paragraphs: Some(true),
            ..Label::default()
        };
        label.put(&mut spread, &id);

        let mut stories = document.stories.clone();
        for s in &mut stories {
            // The frame stays one frame.
            s.story.grow = None;
        }
        let (hyperlinks, destinations) = links(&document);
        let palette = document.palette;
        let styles = document.styles;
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
            resources: SnippetResources {
                colors: palette.colors.into_iter().collect(),
                swatches: palette.swatches.into_iter().collect(),
                gradients: palette.gradients.into_iter().collect(),
                paragraph_styles: styles.paragraph_styles.into_iter().collect(),
                character_styles: styles.character_styles.into_iter().collect(),
                object_styles: styles.object_styles.into_iter().collect(),
                stroke_styles: styles.stroke_styles.into_iter().collect(),
                ..SnippetResources::default()
            },
            parts: vec![SnippetPart {
                path: format!("{PREFIX}{}", label.part),
                bytes: Some(self.source().to_vec().into()),
            }],
        };
        let mut losses: Vec<Diagnostic> = file.notes();
        losses.extend(lowered.diagnostics);
        losses.extend(built.losses);
        Ok(Placed {
            items: snippet.spread.frames_in_order.len() as u32,
            snippet: serde_json::to_string(&snippet).map_err(|e| e.to_string())?,
            report: Report { file, losses },
        })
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
