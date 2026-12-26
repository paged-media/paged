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

//! Engine ADR 1397 — the frame and spread edits that lower against the
//! scene when they apply: removing a frame's picture, fitting a frame as a
//! mutation of its own (so a batch places and fits in one undo step), the
//! refit of an auto-fit frame its resize carries, and the copy of a whole
//! spread.

use super::*;
use paged_mutate::{NodeId, Operation, PropertyPath, Value};

fn refuse(what: String) -> crate::channel::WorkerError {
    crate::channel::WorkerError::NotImplemented { what }
}

impl CanvasModel {
    /// `removePicture`: the graphic frame `element_id` emptied of its
    /// picture — its link, its bytes, its image element and the picture's
    /// transform — and kept, in one step whose undo brings the picture
    /// back. Refused for a frame that shows no picture.
    pub(super) fn lower_remove_picture(
        &self,
        element_id: &str,
    ) -> Result<Operation, crate::channel::WorkerError> {
        let node = self.picture_frame(element_id).ok_or_else(|| {
            refuse(format!(
                "removePicture: {element_id} is not a graphic frame"
            ))
        })?;
        if !self.frame_shows_picture(&node) {
            return Err(refuse(format!(
                "removePicture: {element_id} shows no picture"
            )));
        }
        Ok(Operation::RelinkImage {
            frame: node,
            image_uri: None,
            bytes: None,
            image_transform: None,
            metadata_json: None,
            has_image_element: Some(false),
        })
    }

    /// Whether the graphic frame `node` holds a picture: a link, bytes or
    /// an image element of its own (a picture anchored in the text, by its
    /// link or bytes).
    fn frame_shows_picture(&self, node: &NodeId) -> bool {
        let (NodeId::Rectangle(id) | NodeId::Oval(id) | NodeId::Polygon(id)) = node else {
            return false;
        };
        let holds = |link: &Option<String>, bytes: &Option<bytes::Bytes>, element: bool| {
            link.is_some() || bytes.is_some() || element
        };
        let is = |sid: &Option<String>| sid.as_deref() == Some(id.as_str());
        let on_spread = self.scene.spreads.iter().find_map(|p| {
            let s = &p.spread;
            match node {
                NodeId::Rectangle(_) => s
                    .rectangles
                    .iter()
                    .find(|f| is(&f.self_id))
                    .map(|f| holds(&f.image_link, &f.image_bytes, f.has_image_element)),
                NodeId::Oval(_) => s
                    .ovals
                    .iter()
                    .find(|f| is(&f.self_id))
                    .map(|f| holds(&f.image_link, &f.image_bytes, f.has_image_element)),
                _ => s
                    .polygons
                    .iter()
                    .find(|f| is(&f.self_id))
                    .map(|f| holds(&f.image_link, &f.image_bytes, f.has_image_element)),
            }
        });
        on_spread.unwrap_or_else(|| {
            self.scene.stories.iter().any(|s| {
                paged_model::anchored_frame_in(&s.story.paragraphs, id)
                    .is_some_and(|af| holds(&af.image_link, &af.image_bytes, false))
            })
        })
    }

    /// `fitFrame`: the fit of [`Self::fit_frame_mutation`] as the operation
    /// it translates to, lowered when it applies so a batch that placed the
    /// picture first fits the picture it placed.
    pub(super) fn lower_fit_frame(
        &self,
        element_id: &str,
        fit: &str,
    ) -> Result<Operation, crate::channel::WorkerError> {
        use crate::element_selection::ElementId;
        let id = match self.resolve_frame_node_id(element_id) {
            Some(NodeId::Rectangle(id)) => ElementId::Rectangle(id),
            Some(NodeId::Oval(id)) => ElementId::Oval(id),
            Some(NodeId::Polygon(id)) => ElementId::Polygon(id),
            _ => {
                return Err(refuse(format!(
                    "fitFrame: {element_id}: only a graphic frame (rectangle, oval, polygon) fits"
                )))
            }
        };
        let set = self
            .fit_frame_mutation(&id, fit)
            .map_err(|e| refuse(format!("fitFrame: {e}")))?;
        self.try_translate_frame_mutation_to_operation(&set, &mut 0)
            .ok_or_else(|| refuse(format!("fitFrame: {element_id} could not be fitted")))
    }

    /// `duplicateSpread`: the whole spread `spread` (its id, or one of its
    /// pages') copied right after itself, every page of it, as the
    /// `DuplicatePage` redo it lowers to.
    pub(super) fn lower_duplicate_spread(
        &self,
        spread: &str,
    ) -> Result<Operation, crate::channel::WorkerError> {
        let (page, json) = paged_mutate::spread_copy(&self.scene, spread)
            .map_err(|e| refuse(format!("duplicateSpread: {e}")))?;
        Ok(Operation::DuplicatePage {
            page,
            clone_spread_json: Some(json),
        })
    }

    /// `op`, with the refit of every auto-fit graphic frame (`frameAutoFit`
    /// of a rectangle, oval or polygon) whose box it sets: the picture
    /// fitted again to the new box by the frame's fitting
    /// (`frameFittingType`) at its reference point, in the same step. A
    /// frame with no fitting, or no picture of a known size, keeps its
    /// picture as it is. The refit follows from the author's rule, so `op`
    /// is checked against the session's policy before it gains one.
    pub(super) fn with_auto_fit(&self, op: Operation) -> Operation {
        let mut fits = Vec::new();
        let mut scan = |op: &Operation| {
            if let Operation::SetProperty {
                node: node @ (NodeId::Rectangle(id) | NodeId::Oval(id) | NodeId::Polygon(id)),
                path: PropertyPath::FrameBounds,
                value: Value::Bounds([top, left, bottom, right]),
            } = op
            {
                let bounds = paged_model::Bounds {
                    top: *top,
                    left: *left,
                    bottom: *bottom,
                    right: *right,
                };
                if let Some(t) = self.auto_fit_transform(id, bounds) {
                    fits.push(Operation::SetProperty {
                        node: node.clone(),
                        path: PropertyPath::ImageContentTransform,
                        value: Value::Transform(Some(t)),
                    });
                }
            }
        };
        match &op {
            Operation::Batch { ops } => ops.iter().for_each(&mut scan),
            other => scan(other),
        }
        if fits.is_empty() {
            return op;
        }
        let mut ops = match op {
            Operation::Batch { ops } => ops,
            other => vec![other],
        };
        ops.extend(fits);
        Operation::Batch { ops }
    }

    /// The picture transform the auto-fit graphic frame `id` takes in the box
    /// `bounds`; `None` when it does not auto-fit, has no fit, or shows no
    /// picture of a known size.
    fn auto_fit_transform(&self, id: &str, bounds: paged_model::Bounds) -> Option<[f32; 6]> {
        let fitting = self.scene.spreads.iter().find_map(|p| {
            let s = &p.spread;
            let is = |sid: &Option<String>| sid.as_deref() == Some(id);
            let mut rules = s
                .rectangles
                .iter()
                .map(|f| (&f.self_id, &f.frame_fitting))
                .chain(s.ovals.iter().map(|f| (&f.self_id, &f.frame_fitting)))
                .chain(s.polygons.iter().map(|f| (&f.self_id, &f.frame_fitting)));
            rules
                .find(|(sid, _)| is(sid))
                .and_then(|(_, ff)| ff.clone())
        })?;
        if fitting.auto_fit != Some(true) {
            return None;
        }
        let mode =
            paged_model::fitting::FitMode::from_idml(fitting.fitting_on_empty_frame.as_deref()?)?;
        let (w, h) = self.picture_pixel_size(id)?;
        paged_model::fitting::fit_transform(
            mode,
            fitting.reference_point.as_deref(),
            bounds,
            w as f32,
            h as f32,
        )
    }
}
