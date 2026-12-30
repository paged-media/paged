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

//! The text of one page, to place into another document (publish ADR 661):
//! the frames the structure reader makes of it, each with its formatting on
//! the text itself, since the document it lands in has styles of its own.

use std::collections::BTreeSet;

use paged_model::{CharacterRun, Paragraph, Story, StyleSheet, TextFrame};

use super::read::Pages;
use super::{build, FontBook, Layout, Recipe};
use crate::lower::IDENTITY;
use crate::vectors::ir::VectorPage;
use crate::vectors::Reader;

/// A frame of a page's text, in the page's points.
#[derive(Debug, Clone)]
pub struct LiveText {
    pub frame: TextFrame,
    pub story: Story,
    /// The font families it is set in.
    pub families: BTreeSet<String>,
}

/// The text of `page`, read by `reader`, as frames. The page's items are
/// marked as text or as outlines, as reading the whole file marks them;
/// turned text and text stepping round a picture stay outlines.
pub fn live_text(reader: &Reader, page: &mut VectorPage) -> Vec<LiveText> {
    let recipe = Recipe {
        layout: Layout::Single,
        masters: Some(false),
        threads: Some(false),
        ..Recipe::default()
    };
    let size = (page.page_index, page.width_pt, page.height_pt);
    let mut pages = Pages::new(reader, recipe, &[size]);
    pages.text(0, page.page_index, 0.0, page);
    for blocks in &mut pages.spread_blocks {
        blocks.retain(|(_, b)| b.turn == 0.0 && b.wraps.is_empty());
    }
    let Ok(read) = build(pages, &FontBook::default()) else {
        return Vec::new();
    };
    let doc = read.document;
    let frames = doc.spreads.into_iter().flat_map(|s| s.spread.text_frames);
    let mut out = Vec::new();
    for frame in frames.filter(|f| f.item_transform == Some(IDENTITY)) {
        let of = frame.parent_story.as_deref();
        let Some(story) = doc.stories.iter().find(|s| Some(s.self_id.as_str()) == of) else {
            continue;
        };
        let mut story = story.story.clone();
        for p in &mut story.paragraphs {
            own_formatting(p, &doc.styles);
        }
        let runs = story.paragraphs.iter().flat_map(|p| &p.runs);
        let families = runs.filter_map(|r| r.font.clone()).collect();
        out.push(LiveText {
            frame,
            story,
            families,
        });
    }
    out
}

/// Put what `p`'s styles say on the paragraph and its runs.
fn own_formatting(p: &mut Paragraph, sheet: &StyleSheet) {
    let style = p.paragraph_style.take().unwrap_or_default();
    let style = sheet.resolve_paragraph(&style);
    p.justification = p.justification.or(style.justification);
    p.first_line_indent = p.first_line_indent.or(style.first_line_indent);
    p.left_indent = p.left_indent.or(style.left_indent);
    p.space_before = p.space_before.or(style.space_before);
    p.space_after = p.space_after.or(style.space_after);
    p.hyphenation = p.hyphenation.or(style.hyphenation);
    for r in &mut p.runs {
        let own = r.character_style.take().unwrap_or_default();
        let own = sheet.resolve_character(&own);
        let or = |r: Option<String>, c: Option<String>, p: &Option<String>| r.or(c).or(p.clone());
        r.font = or(r.font.take(), own.font, &style.font);
        r.font_style = or(r.font_style.take(), own.font_style, &style.font_style);
        r.fill_color = or(r.fill_color.take(), own.fill_color, &style.fill_color);
        r.capitalization = or(
            r.capitalization.take(),
            own.capitalization,
            &style.capitalization,
        );
        r.point_size = r.point_size.or(own.point_size).or(style.point_size);
        r.leading = r.leading.or(own.leading).or(style.leading);
        r.tracking = r.tracking.or(own.tracking).or(style.tracking);
        r.baseline_shift = r.baseline_shift.or(own.baseline_shift);
        r.horizontal_scale = r
            .horizontal_scale
            .or(own.horizontal_scale)
            .or(style.horizontal_scale);
        r.no_break = r.no_break.or(own.no_break);
    }
}

impl LiveText {
    /// The frame `scale` times as large, its text with it.
    pub fn scaled(mut self, scale: f32) -> LiveText {
        if scale == 1.0 {
            return self;
        }
        let b = &mut self.frame.bounds;
        for v in [&mut b.top, &mut b.left, &mut b.bottom, &mut b.right] {
            *v *= scale;
        }
        let by = |v: &mut Option<f32>| *v = v.map(|v| v * scale);
        by(&mut self.frame.minimum_first_baseline_offset);
        for p in &mut self.story.paragraphs {
            for v in [
                &mut p.first_line_indent,
                &mut p.left_indent,
                &mut p.space_before,
                &mut p.space_after,
            ] {
                by(v);
            }
            for t in &mut p.tab_list {
                t.position *= scale;
            }
            for r in &mut p.runs {
                let CharacterRun {
                    point_size,
                    leading,
                    baseline_shift,
                    ..
                } = r;
                for v in [point_size, leading, baseline_shift] {
                    by(v);
                }
            }
        }
        self.story.optical_margin_size *= scale;
        self
    }
}
