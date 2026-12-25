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

//! What a deletion keeps of a story for its undo.

use paged_scene::Document;
use serde::{Deserialize, Serialize};

use crate::mutate::TextOp;

/// v69 — paragraphs captured by a `DeleteRange` for its undo. Compared by
/// their serialisation (`CharacterRun` has no `PartialEq`; same approach as
/// `mutate::runs_mergeable`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParagraphSnapshot {
    pub paragraphs: Vec<paged_model::Paragraph>,
    /// The story's text destinations and tagged ranges as they stood: a
    /// deletion moves the ones inside it to the cut, which no longer says
    /// where they came from. `None` for a cell, or a story with neither.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchors: Option<StoryAnchors>,
}

/// What of a story stands at places in its text without being part of it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoryAnchors {
    pub destinations: Vec<paged_model::StoryDestination>,
    pub xml_elements: Vec<paged_model::xml::XmlElement>,
}

impl StoryAnchors {
    /// What the undo of a body deletion puts back in the text, exactly as
    /// the deletion found it.
    pub(crate) fn restored_by(op: &TextOp) -> Option<&StoryAnchors> {
        match op {
            TextOp::InsertText {
                cell: None,
                restore: Some(snapshot),
                ..
            } => snapshot.anchors.as_ref(),
            _ => None,
        }
    }

    pub(crate) fn put_back(&self, doc: &mut Document, story_id: &str) {
        if let Some(s) = doc.stories.iter_mut().find(|s| s.self_id == story_id) {
            s.story.destinations = self.destinations.clone();
            s.story.xml_elements = self.xml_elements.clone();
        }
    }

    /// The anchors of the story `op` deletes body text from.
    pub(crate) fn before(doc: &Document, op: &TextOp) -> Option<StoryAnchors> {
        match op {
            TextOp::DeleteRange {
                story_id,
                cell: None,
                ..
            } => doc
                .stories
                .iter()
                .find(|s| &s.self_id == story_id)
                .and_then(|s| StoryAnchors::of(&s.story)),
            _ => None,
        }
    }

    /// `inverse`, a deletion's undo, carries `anchors`.
    pub(crate) fn keep(anchors: Option<StoryAnchors>, inverse: &mut TextOp) {
        if let TextOp::InsertText {
            restore: Some(snapshot),
            ..
        } = inverse
        {
            snapshot.anchors = anchors;
        }
    }

    fn of(story: &paged_model::Story) -> Option<StoryAnchors> {
        (!(story.destinations.is_empty() && story.xml_elements.is_empty())).then(|| StoryAnchors {
            destinations: story.destinations.clone(),
            xml_elements: story.xml_elements.clone(),
        })
    }
}

impl PartialEq for ParagraphSnapshot {
    fn eq(&self, other: &Self) -> bool {
        serde_json::to_vec(self).ok() == serde_json::to_vec(other).ok()
    }
}
