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

//! Placed images: placing, replacing and relinking.

use super::*;

impl CanvasModel {
    pub(super) fn translate_images(&self, mutation: &Mutation) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        match mutation {
            // v43 (D-14) — asset placement. Resolves the element id to
            // its frame kind; the apply layer rejects non-graphic
            // frames (TextFrame / GraphicLine).
            Mutation::PlaceImage {
                element_id,
                uri,
                fit,
            } => {
                let node = self.resolve_frame_node_id(element_id)?;
                Some(Operation::PlaceImage {
                    frame: node,
                    image_uri: Some(uri.clone()),
                    fit: fit.clone(),
                })
            }
            // v50 (C-1 Stage B) — pixel save-back. Resolves the element id
            // to its frame kind; the apply layer rejects non-graphic frames
            // and captures the prior bytes/flag for the inverse.
            Mutation::ReplaceImageBytes { element_id, bytes } => {
                let node = self.resolve_frame_node_id(element_id)?;
                Some(Operation::ReplaceImageBytes {
                    frame: node,
                    bytes: bytes.as_ref().map(|b| b.0.clone()),
                    // Forward op — the apply layer captures the prior flag.
                    prior_has_image_element: None,
                })
            }
            // v81 (engine ADR 1308) — relink: the new source, its bytes
            // when the host has them, the picture's transform kept at the
            // size it had, the old source's metadata dropped.
            Mutation::RelinkImage {
                element_id,
                uri,
                bytes,
            } => {
                // A picture anchored in the text (ADR 208) is a Rectangle the
                // page-item lookup does not reach, named by its bare id or
                // its `kind:id` address as every frame argument is.
                let address = element_id
                    .contains(':')
                    .then(|| paged_wire::Address::parse(element_id).ok())
                    .flatten();
                let bare = address
                    .as_ref()
                    .and_then(|a| a.page_item_id())
                    .map_or_else(|| element_id.clone(), str::to_string);
                let anchored = || {
                    self.scene
                        .stories
                        .iter()
                        .any(|s| {
                            paged_model::anchored_frame_in(&s.story.paragraphs, &bare).is_some()
                        })
                        .then(|| paged_mutate::NodeId::Rectangle(bare.clone()))
                };
                let node = self.resolve_frame_node_id(element_id).or_else(anchored)?;
                let id = match &node {
                    paged_mutate::NodeId::Rectangle(id)
                    | paged_mutate::NodeId::Oval(id)
                    | paged_mutate::NodeId::Polygon(id) => id.clone(),
                    _ => String::new(),
                };
                let bytes = bytes.as_ref().map(|b| b.0.clone());
                let new_size = match &bytes {
                    Some(b) => paged_raster::probe(b).ok().map(|i| (i.width, i.height)),
                    None => self
                        .image_decode_cache
                        .borrow()
                        .get(uri)
                        .map(|img| (img.width, img.height))
                        // A link the host reads from disk (engine ADR 1330):
                        // its size from the file.
                        .or_else(|| {
                            let bytes = self.asset_source.as_ref()?.link(uri)?;
                            let info = paged_raster::probe(&bytes).ok()?;
                            Some((info.width, info.height))
                        }),
                };
                Some(Operation::RelinkImage {
                    image_transform: self.relinked_image_transform(&id, new_size),
                    frame: node,
                    image_uri: Some(uri.clone()),
                    bytes,
                    metadata_json: None,
                    has_image_element: None,
                })
            }
            _ => None,
        }
    }
}
