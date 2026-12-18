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

//! The list a paragraph is numbered in (engine ADR 1390): its list, level
//! and the label the composer sets.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::model::CanvasModel;

/// One paragraph of `LookupQuery::Numbering`'s answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct ParagraphNumbering {
    /// The paragraph's index in its story.
    pub paragraph: u32,
    /// `BulletList`, `NumberedList` or `NoList`, the paragraph's own value
    /// over its style's.
    pub list_type: Option<String>,
    /// The `NumberingList` the paragraph counts in (`None`: the
    /// document's default list).
    pub list: Option<String>,
    /// The list level, 1 to 9.
    pub level: u32,
    /// The bullet or number the composer sets, `None` for none. A list
    /// that continues across stories counts on from the stories before
    /// this one, as the page prints it.
    pub label: Option<String>,
}

impl CanvasModel {
    pub(crate) fn paragraph_numbering(
        &self,
        story_id: &str,
        start: Option<u32>,
        end: Option<u32>,
    ) -> Vec<ParagraphNumbering> {
        let Some(story) = self.scene.stories.iter().find(|s| s.self_id == story_id) else {
            return Vec::new();
        };
        let labels = paged_renderer::pipeline::printed_list_labels(&self.scene, story_id);
        let (start, end) = (start.unwrap_or(0), end.unwrap_or(u32::MAX));
        let mut at = 0u32;
        let mut out = Vec::new();
        for (i, para) in story.story.paragraphs.iter().enumerate() {
            let len: u32 = para
                .runs
                .iter()
                .map(|r| r.text.chars().count() as u32)
                .sum();
            let (from, to) = (at, at + len);
            at = to;
            // A caret (start == end) keeps the paragraph it is in.
            let touched = if start == end {
                start >= from && start <= to
            } else {
                to > start && from < end
            };
            if !touched {
                continue;
            }
            let rp = self.scene.resolved_paragraph_attrs(para);
            out.push(ParagraphNumbering {
                paragraph: i as u32,
                list_type: rp.bullets_list_type.clone(),
                list: rp.applied_numbering_list.clone().filter(|l| !l.is_empty()),
                level: rp.list_level.level.unwrap_or(1),
                label: labels.get(i).cloned().flatten(),
            });
        }
        out
    }
}
