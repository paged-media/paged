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

//! Where a gesture's targets lie while it runs, and what is selected when
//! it ends (engine ADR 1518).
//!
//! The preview is written into the scene, so the scene knows where every
//! dragged item is at each update. A host that draws a frame and handles
//! around the selection, or shows its measures, reads them here instead of
//! repeating the gesture's arithmetic.

use paged_mutate::{NodeId, Operation};

use crate::channel::ElementGeometryItem;
use crate::element_selection::ElementId;
use crate::gesture::GestureSession;
use crate::CanvasModel;

/// The copy an Alt-drag makes: the ops that paste it, and each dragged root
/// with its copy.
#[derive(Debug, Clone, Default)]
pub(crate) struct DuplicateOps {
    pub(crate) ops: Vec<Operation>,
    pub(crate) copies: Vec<(NodeId, NodeId)>,
}

/// The copy a preview has put into the scene: the inverse ops that take it
/// out again, newest last, and each dragged root with its copy.
#[derive(Debug, Clone, Default)]
pub(crate) struct PreviewCopies {
    pub(crate) inverses: Vec<Operation>,
    pub(crate) copies: Vec<(NodeId, NodeId)>,
}

/// The copies of `targets`, in the targets' order. A target without one of
/// its own (a member of a copied group) is left out.
pub(crate) fn copies_of(targets: &[ElementId], copies: &[(NodeId, NodeId)]) -> Vec<ElementId> {
    let copy_of = |id: &ElementId| copy_of(id, copies);
    targets.iter().filter_map(copy_of).collect()
}

fn copy_of(id: &ElementId, copies: &[(NodeId, NodeId)]) -> Option<ElementId> {
    let (_, copy) = copies.iter().find(|(n, _)| n.self_id() == id.raw_id())?;
    crate::model::page_item_element_id(copy)
}

impl CanvasModel {
    /// Where the running gesture's targets lie in its preview, one item per
    /// target in the order the gesture was given them: a group answers as a
    /// group, not as its members. While an Alt-drag previews its copy, a
    /// target answers with its copy's place, under the target's own id.
    /// Empty when no gesture runs.
    pub fn gesture_geometry(&self) -> Vec<ElementGeometryItem> {
        let Some(session) = self.active_gesture.as_ref() else {
            return Vec::new();
        };
        let copies = session.preview_copies.as_ref();
        let place = |target: &ElementId| {
            let copy = copies.and_then(|p| copy_of(target, &p.copies));
            let shown = copy.as_ref().unwrap_or(target);
            let mut item = self.element_geometry(std::slice::from_ref(shown)).pop()?;
            item.id = target.clone();
            Some(item)
        };
        session.targets.iter().filter_map(place).collect()
    }

    /// The copies an Alt-drag made are the selection it leaves (engine ADR
    /// 193, amendment 3).
    pub(crate) fn select_copies(&mut self, session: &GestureSession, copies: &[(NodeId, NodeId)]) {
        let selected = copies_of(&session.targets, copies);
        if !selected.is_empty() {
            self.element_selection.set(selected);
        }
    }
}
