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

//! Engine ADR 1397 — a text frame's text paint, as the frame selected as
//! an object sets it ("formatting affects text"): `frameTextFillColor` and
//! `frameTextFillTint` read and write the character fill of the text the
//! frame shows (its share of the thread, as `frameText` reads it), one
//! story-range write, one undo step.

use paged_mutate::{PropertyPath, Value};

use paged_wire::{ElementId, VirtualTarget};

use super::virtual_set::ReadError;
use super::CanvasModel;

/// Each frame path and the character path it reaches.
const FRAME_TEXT_PAINT: [(&str, PropertyPath, &str); 2] = [
    (
        "frameTextFillColor",
        PropertyPath::CharacterFillColor,
        "characterFillColor",
    ),
    (
        "frameTextFillTint",
        PropertyPath::CharacterFillTint,
        "characterFillTint",
    ),
];

impl CanvasModel {
    /// The range of the text frame `address` shows, as a story range, and
    /// the character path `path` reaches; `None` for another path or
    /// target, `Some(Err)` for a frame that is not a text frame.
    fn frame_text_target(
        &self,
        address: &VirtualTarget,
        path: &str,
    ) -> Option<Result<(ElementId, PropertyPath, &'static str), String>> {
        let (_, character, name) = FRAME_TEXT_PAINT.iter().find(|(p, _, _)| *p == path)?;
        let VirtualTarget::Element { element_id } = address else {
            return None;
        };
        let ElementId::TextFrame(id) = element_id else {
            return Some(Err("only a text frame has text to paint".to_string()));
        };
        let Some((story_id, start, end)) = self.frame_char_range(id) else {
            return Some(Err("not a text frame".to_string()));
        };
        if start == end {
            return Some(Err("the frame shows no text".to_string()));
        }
        Some(Ok((
            ElementId::StoryRange {
                story_id,
                start,
                end,
                cell: None,
                paragraph: None,
            },
            *character,
            name,
        )))
    }

    /// A frame text paint path written: the character path over the text
    /// the frame shows.
    pub(crate) fn resolve_frame_text_paint(
        &self,
        address: &VirtualTarget,
        path: &str,
        value: &Value,
        what: &str,
    ) -> Option<Result<crate::channel::Mutation, String>> {
        let target = self.frame_text_target(address, path)?;
        Some(
            target
                .map(
                    |(element_id, path, _)| crate::channel::Mutation::SetElementProperty {
                        element_id,
                        path,
                        value: value.clone(),
                    },
                )
                .map_err(|e| format!("{what}: {e}")),
        )
    }

    /// A frame text paint path read: the character path's value over the
    /// text the frame shows (mixed when its runs disagree).
    pub(crate) fn frame_text_paint(
        &self,
        address: &VirtualTarget,
        path: &str,
    ) -> Option<Result<Value, ReadError>> {
        let target = self.frame_text_target(address, path)?;
        Some(match target {
            Ok((element_id, _, name)) => {
                self.get_property(&VirtualTarget::Element { element_id }, name)
            }
            Err(e) => Err(ReadError::NotFound(format!("frame.{path}: {e}"))),
        })
    }
}
