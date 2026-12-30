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

//! paged.doc — a Word document as the engine's document (ADR 029, 606,
//! 625), built whole in Rust with the engine's own model crates.
//!
//! A Word document is lowered as ONE STORY PER SECTION that starts a page:
//! each such section gets a page of its size with its margins, its margin
//! box as the text frame, and a story holding its paragraphs, tables,
//! pictures and notes ([`body`]). The frame's first baseline is
//! `LeadingOffset` with zero insets: Word fits a line only when its whole
//! line box fits, which is what that expresses.
//!
//! Each story has a GROW RULE (engine ADR 1022): it adds pages while it
//! oversets, after its last frame, so section 1's pages land before section
//! 2's, where Word puts them. Grown pages are derived; the document holds
//! the rule.
//!
//! A `continuous` / `nextColumn` section that Word continues on the same page
//! JOINS the story before it (no page of its own) when the native model can
//! say what Word does there; `docx_lower::sections` decides, measured against
//! Word (`docx-conformance/fixtures/continuous.word.json`), and the lowering
//! assigns each section the same story index, so save-back stays aligned
//! with the document.
//!
//! What the document states differently from Word, or leaves out, is in
//! [`Built::losses`].

pub mod body;
pub mod catalog;
pub mod endnote;
pub mod items;
pub mod look;
pub mod native;
mod props;

use std::sync::LazyLock;

use docx_core::{DocxDocument, Section};
use docx_lower::ir::{Diagnostic, LoweredDoc, LoweredSection};
use docx_lower::sections::{LowerOptions, StoryColumns};
use paged_model::{FlowGrowRule, SectionStart};
use paged_scene::{Document, ParsedStory};

/// A Word document as the engine's document.
#[derive(Debug, Clone)]
pub struct Built {
    pub document: Document,
    /// The body's stories, in section order (a section that joins the story
    /// before it has none of its own, see [`story_sections`]).
    pub stories: Vec<String>,
    /// The first page's width and height, pt.
    pub size: (f32, f32),
    /// What it states differently from Word or leaves out.
    pub losses: Vec<Diagnostic>,
}

/// Id of native story `k` (0-based).
pub fn section_story_id(k: usize) -> String {
    format!("docx_s{k}")
}

/// Id of the text frame on story `k`'s authored page (the bundle binds the
/// Word source to story 0's frame).
pub fn section_frame_id(k: usize) -> String {
    format!("docx_f{k}")
}

/// Id of story `k`'s authored page.
pub fn section_page_id(k: usize) -> String {
    format!("docx_p{k}")
}

/// Id of the spread holding story `k`'s authored page.
pub fn section_spread_id(k: usize) -> String {
    format!("docx_sp{k}")
}

fn twips(v: i32) -> f32 {
    v as f32 / 20.0
}

/// A page's margins and column grid, in points.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Margins {
    pub top: f32,
    pub bottom: f32,
    pub left: f32,
    pub right: f32,
    pub column_count: u32,
    pub column_gutter: f32,
}

/// One skeleton story's authored page: its size, margins, and the frame on
/// its margin box. Points, page coordinates (origin top-left).
#[derive(Debug, Clone, PartialEq)]
pub struct SkeletonPage {
    pub story_id: String,
    pub page_id: String,
    pub spread_id: String,
    pub frame_id: String,
    pub width: f32,
    pub height: f32,
    pub margins: Margins,
    /// The master the page shows (doc ADR 611): its section's first
    /// master, else its master. The grow rule the bundle sets names the
    /// masters of every page of the story (engine ADR 1022).
    pub master: Option<String>,
    /// `w:pgNumType/@w:start`: the section restarts its page numbers.
    pub page_number_start: Option<i32>,
    /// `w:pgNumType/@w:fmt` (`lowerRoman`, …).
    pub page_number_format: Option<String>,
}

impl SkeletonPage {
    /// The frame's bounds, `[top, left, bottom, right]`: the margin box.
    pub fn frame_bounds(&self) -> [f32; 4] {
        let m = &self.margins;
        [m.top, m.left, self.height - m.bottom, self.width - m.right]
    }
}

/// The first section of every native story, in story order, with the
/// story frame's columns: a section that joins the story before it
/// (`docx_lower::sections`) gets no page of its own, and a story whose
/// sections change the columns mid-page gets the frame columns the lowering
/// chose for it (span or split columns, ADR 029).
pub fn story_sections(doc: &DocxDocument, options: LowerOptions) -> Vec<(&Section, StoryColumns)> {
    static WORDS_OWN: LazyLock<Section> = LazyLock::new(Section::default);
    // A body without any `sectPr` is one section with Word's page.
    if doc.sections.is_empty() {
        let frame = StoryColumns {
            count: 1,
            gutter_pt: 0.0,
        };
        return vec![(&WORDS_OWN, frame)];
    }
    let placements =
        docx_lower::sections::place_sections_with(&doc.sections, options, &mut Vec::new());
    let mut out = Vec::new();
    for (sec, p) in doc.sections.iter().zip(&placements) {
        if p.story == out.len() {
            out.push((sec, p.frame));
        }
    }
    out
}

/// The story ids of the skeleton, in story order (the pour's targets).
pub fn story_ids(doc: &DocxDocument) -> Vec<String> {
    story_ids_with(doc, LowerOptions::default())
}

/// [`story_ids`] for an engine that can lay out what `options` says.
pub fn story_ids_with(doc: &DocxDocument, options: LowerOptions) -> Vec<String> {
    (0..story_sections(doc, options).len())
        .map(section_story_id)
        .collect()
}

/// The skeleton's pages, one per native story, in story order.
pub fn skeleton_pages(doc: &DocxDocument) -> Vec<SkeletonPage> {
    skeleton_pages_with(doc, LowerOptions::default())
}

/// [`skeleton_pages`] for an engine that can lay out what `options` says.
pub fn skeleton_pages_with(doc: &DocxDocument, options: LowerOptions) -> Vec<SkeletonPage> {
    let (_, section_masters) = masters_with(doc, options);
    story_sections(doc, options)
        .into_iter()
        .enumerate()
        .map(|(k, (sec, frame))| SkeletonPage {
            master: doc
                .sections
                .iter()
                .position(|s| std::ptr::eq(s, sec))
                .and_then(|i| section_masters.get(i).cloned().flatten())
                .and_then(|m| m.first_master.or(m.master)),
            page_number_start: sec.page_number_start,
            page_number_format: sec.page_number_format.clone(),
            story_id: section_story_id(k),
            page_id: section_page_id(k),
            spread_id: section_spread_id(k),
            frame_id: section_frame_id(k),
            width: twips(sec.page_width),
            height: twips(sec.page_height),
            margins: Margins {
                top: twips(sec.margin_top),
                bottom: twips(sec.margin_bottom),
                left: twips(sec.margin_left),
                right: twips(sec.margin_right),
                column_count: frame.count.max(1),
                column_gutter: frame.gutter_pt,
            },
        })
        .collect()
}

/// The masters the skeleton writes and the masters each section's pages
/// take (doc ADR 611, `docx_lower::structure::plan_masters`), as the
/// lowering plans them.
pub fn masters_with(
    doc: &DocxDocument,
    options: LowerOptions,
) -> (
    Vec<docx_lower::ir::LoweredMaster>,
    Vec<Option<docx_lower::ir::LoweredSectionMasters>>,
) {
    let placements =
        docx_lower::sections::place_sections_with(&doc.sections, options, &mut Vec::new());
    docx_lower::structure::plan_masters(doc, &placements)
}

/// The Word document `doc`, lowered as `lowered` with `options`, as the
/// engine's document called `name`.
pub fn document(
    doc: &DocxDocument,
    lowered: &LoweredDoc,
    name: &str,
    options: LowerOptions,
) -> Built {
    let body::NativeStories {
        stories,
        links,
        comments,
        destinations,
        parts,
        extra,
        keep_styles,
        endnotes,
        looks,
        mut losses,
    } = body::native_stories(lowered);
    let pages = skeleton_pages_with(doc, options);
    let (masters, _) = masters_with(doc, options);
    let mut document = native::skeleton_document_with(&pages, &masters, name);
    add_properties(&mut document, doc);
    // Doc ADR 614: the floats and text boxes placed as page items.
    let items: Vec<_> = docx_lower::objects::plan_page_items(doc, options)
        .into_iter()
        .map(|(_, item)| item)
        .collect();
    items::add_page_items(&mut document, &items);
    // The theme, swatches and styles the paragraphs name.
    catalog::apply_catalog(&mut document, lowered, &keep_styles, &mut losses);
    // Doc ADR 619 — the swatches the looks of pictures and text boxes paint
    // with (the colours the lowering did not mint, the gradients).
    looks.make(&mut document);
    // Doc ADR 611 — each master frame's story holds its part, and each text
    // box's its paragraphs. A story made for a frame in the text has no part
    // of its own yet: the writer gives it one.
    for (id, paragraphs) in parts.into_iter().chain(extra) {
        match document.stories.iter_mut().find(|s| s.self_id == id) {
            // An empty part keeps the story's one empty paragraph.
            Some(_) if paragraphs.is_empty() => {}
            Some(parsed) => parsed.story.paragraphs = paragraphs,
            None => document.stories.push(ParsedStory {
                src: String::new(),
                self_id: id,
                story: paged_model::Story {
                    paragraphs,
                    ..paged_model::Story::default()
                },
            }),
        }
    }
    for l in links {
        document
            .designmap
            .hyperlink_destinations
            .push(paged_model::HyperlinkDestination {
                self_id: l.destination_id.clone(),
                kind: paged_model::HyperlinkDestinationKind::Url(l.url),
            });
        document.designmap.hyperlinks.push(paged_model::Hyperlink {
            self_id: l.hyperlink_id,
            name: None,
            source: Some(l.source_id),
            destination: Some(l.destination_id),
        });
    }
    let starts = lowered.story_starts();
    for (k, ((paragraphs, comments), destinations)) in stories
        .into_iter()
        .zip(comments)
        .zip(destinations)
        .enumerate()
    {
        let Some(page) = pages.get(k) else {
            debug_assert!(false, "a story for every page");
            break;
        };
        let Some(parsed) = document
            .stories
            .iter_mut()
            .find(|s| s.self_id == page.story_id)
        else {
            continue;
        };
        if !paragraphs.is_empty() {
            parsed.story.paragraphs = paragraphs;
        }
        parsed.story.comments = comments;
        parsed.story.destinations = destinations;
        let section = lowered
            .sections
            .iter()
            .find(|s| s.first_block == starts[k])
            .unwrap_or(&lowered.section);
        parsed.story.grow = Some(grow_rule(section));
    }
    // Doc ADR 625 — the endnote story, a page at the end holding the
    // endnotes the paragraphs reference.
    endnote::add_endnote_story(&mut document, &endnotes);
    note_options(&mut document, lowered);
    // Doc ADR 613 — a document Word tracks changes in keeps tracking them.
    document.designmap.document_preference.track_changes = lowered.track_changes.then_some(true);
    let size = pages
        .first()
        .map(|p| (p.width, p.height))
        .unwrap_or((612.0, 792.0));
    Built {
        document,
        stories: pages.into_iter().map(|p| p.story_id).collect(),
        size,
        losses,
    }
}

/// The rule a section's story grows pages by (engine ADR 1022): the masters
/// they take and the page the section starts on (doc ADR 611), with the
/// section frame's options (`LeadingOffset`, zero insets, columns) on every
/// page: Word's line-box fit.
fn grow_rule(section: &LoweredSection) -> FlowGrowRule {
    let masters = section.masters.clone().unwrap_or_default();
    FlowGrowRule {
        max_pages: None,
        copy_frame_options: true,
        master: masters.master,
        first_master: masters.first_master,
        even_master: masters.even_master,
        section_start: match section.section_start.as_deref() {
            Some("oddPage") => SectionStart::OddPage,
            Some("evenPage") => SectionStart::EvenPage,
            _ => SectionStart::NewPage,
        },
    }
}

/// Doc ADR 611 — the document's footnote numbering from the first section's
/// `w:footnotePr` (the engine's options are document-wide; other sections'
/// differing options are a diagnostic of the lowering).
fn note_options(document: &mut Document, lowered: &LoweredDoc) {
    if lowered.notes.iter().all(|n| n.endnote) {
        return;
    }
    let first = lowered.sections.first().unwrap_or(&lowered.section);
    let Some(n) = &first.footnote_numbering else {
        return;
    };
    let options = &mut document.designmap.footnote_options;
    options.numbering_style = match n.num_fmt.as_deref() {
        Some("lowerRoman") => Some("LowerRoman".into()),
        Some("upperRoman") => Some("UpperRoman".into()),
        Some("lowerLetter") => Some("LowerLetters".into()),
        Some("upperLetter") => Some("UpperLetters".into()),
        Some("chicago") => Some("Asterisks".into()),
        _ => None,
    };
    options.start_at = n.num_start.filter(|n| *n >= 1);
    options.restart_numbering = match n.num_restart.as_deref() {
        Some("continuous") => Some("DontRestart".into()),
        Some("eachSect") => Some("SectionRestart".into()),
        Some("eachPage") => Some("PageRestart".into()),
        _ => None,
    };
}

/// The imported document properties as the document label
/// `paged_ooxml::docprops::LABEL_KEY` (nothing when the package had none).
fn add_properties(document: &mut Document, doc: &DocxDocument) {
    if let Some(v) = paged_ooxml::docprops::label_value(&doc.properties) {
        document
            .designmap
            .labels
            .push((paged_ooxml::docprops::LABEL_KEY.to_string(), v));
    }
}
