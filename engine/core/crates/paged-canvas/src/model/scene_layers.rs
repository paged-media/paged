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

//! Scene layers, pixel layers, scene images and the image resources and tiles.

use super::*;

impl CanvasModel {
    /// C-1 — register (or replace) the plugin scene layer for the frame
    /// `element_id` (its IDML `Self` id) and rebuild so the next snapshot
    /// renders it inside that frame. Ephemeral — not a document mutation,
    /// not written to `source_idml`. A layer whose id matches no frame is
    /// stored harmlessly (it lowers the day that frame exists).
    pub fn set_scene_layer(
        &mut self,
        element_id: String,
        layer: paged_compose::SceneLayer,
    ) -> Result<(), crate::channel::LoadError> {
        self.set_scene_layer_as(None, element_id, layer)
    }

    /// C-1 — submit a scene layer ON BEHALF OF a named plugin (C-34).
    ///
    /// A frame's in-frame render belongs to ONE content type, and this
    /// door used to be an unconditional `insert`: plugin A could clear
    /// or overwrite plugin B's render on B's own frame. When both sides
    /// name themselves, a foreign overwrite is now refused.
    ///
    /// Same posture as the other caller gates, stated rather than
    /// implied: `caller: None` records no ownership and enforces
    /// nothing, so the host's own submissions and every pre-C-34 caller
    /// behave exactly as before. It lets a correct caller prove it is
    /// correct; it is not a boundary against a hostile one.
    ///
    /// **REACHABLE FROM THE WIRE** — `SubmitSceneLayer` carries an
    /// optional `caller` and the worker routes it here. Same additive
    /// posture as the parts door above, and likewise no protocol bump
    /// (RFI C-34).
    pub fn set_scene_layer_as(
        &mut self,
        caller: Option<&str>,
        element_id: String,
        layer: paged_compose::SceneLayer,
    ) -> Result<(), crate::channel::LoadError> {
        self.put_scene_layer(caller, element_id, layer, false)
    }

    /// Engine ADR 1545 — make `layers` the scene layers `caller` has, whole,
    /// and `faces` the scene-scoped faces, with one rebuild for all of it: a
    /// host that draws a document's module content before it writes a file.
    /// A frame another caller has a layer on keeps that one.
    pub fn replace_scene_layers_as(
        &mut self,
        caller: &str,
        layers: Vec<(String, paged_compose::SceneLayer)>,
        faces: Vec<FontEntry>,
    ) -> Result<(), crate::channel::LoadError> {
        let owned = self.scene_layer_owner.iter();
        let owned: Vec<String> = owned
            .filter(|(_, owner)| *owner == caller)
            .map(|(frame, _)| frame.clone())
            .collect();
        for frame in &owned {
            self.scene_layers.remove(frame);
            self.scene_layer_owner.remove(frame);
        }
        for (frame, layer) in layers {
            if !self.scene_layers.contains_key(&frame) {
                self.scene_layer_owner
                    .insert(frame.clone(), caller.to_string());
                self.scene_layers.insert(frame, layer);
            }
        }
        self.scene_font_resolver = build_font_resolver(&faces, None, None);
        self.scene_font_registry = faces;
        self.pending_dirty_scope = DirtyScope::Everything;
        self.rebuild_after_mutation()
    }

    /// Store `layer` on `element_id` for `caller` and rebuild; `picture`
    /// says the layer is the frame's picture (the scene-image door).
    fn put_scene_layer(
        &mut self,
        caller: Option<&str>,
        element_id: String,
        layer: paged_compose::SceneLayer,
        picture: bool,
    ) -> Result<(), crate::channel::LoadError> {
        if let (Some(caller), Some(owner)) = (caller, self.scene_layer_owner.get(&element_id)) {
            if owner != caller {
                return Err(crate::channel::LoadError::Scene(format!(
                    "frame {element_id:?} carries a scene layer owned by {owner:?}; \
                     {caller:?} may not replace it"
                )));
            }
        }
        if let Some(caller) = caller {
            self.scene_layer_owner
                .insert(element_id.clone(), caller.to_string());
        }
        // Any other layer lies over the frame's picture.
        if picture {
            self.scene_pictures.insert(element_id.clone());
        } else {
            self.scene_pictures.remove(&element_id);
        }
        self.scene_layers.insert(element_id, layer);
        self.rebuild_after_mutation()
    }

    /// C-1 — drop the scene layer for `element_id` (no-op if none) and
    /// rebuild so the frame returns to its native content.
    pub fn clear_scene_layer(&mut self, element_id: &str) -> Result<(), crate::channel::LoadError> {
        if self.scene_layers.remove(element_id).is_some() {
            // The claim goes with the layer — a frame with no render has
            // no owner, so the next submitter starts clean.
            self.scene_layer_owner.remove(element_id);
            self.scene_pictures.remove(element_id);
            self.rebuild_after_mutation()?;
        }
        Ok(())
    }

    /// C-1 — the indices of the built pages a frame's scene layer is
    /// drawn on (each page of the spread the frame reaches into). Empty
    /// when the frame carries no layer, has no items, or draws
    /// nowhere. A submit re-encodes the union of this before and after.
    pub fn pages_showing_scene_layer(&self, element_id: &str) -> Vec<usize> {
        self.built
            .pages
            .iter()
            .enumerate()
            .filter(|(_, p)| p.scene_layer_frames.iter().any(|f| f == element_id))
            .map(|(i, _)| i)
            .collect()
    }

    /// v68 — the faces a frame's scene-layer text runs named that the
    /// last build could not resolve (drawn in the default font instead),
    /// as `"Family Style"` labels. Empty when every named family resolved
    /// or the frame carries no layer.
    pub fn scene_layer_font_fallbacks(&self, element_id: &str) -> Vec<String> {
        self.built.diagnostics.scene_font_fallbacks(element_id)
    }

    /// C-1 — the frame ids that currently carry a plugin scene layer
    /// (test/introspection aid).
    pub fn scene_layer_ids(&self) -> Vec<&str> {
        self.scene_layers.keys().map(String::as_str).collect()
    }

    /// C-1 Stage B — register (or replace) a plugin PIXEL layer for the
    /// frame `element_id`. A `PixelLayer` IS a `SceneLayer` once lowered (a
    /// set of `SceneItem::Image` tiles), so it stores in the SAME
    /// `scene_layers` registry and composites through the EXISTING Stage-A
    /// image lane — no new storage, no new rasterizer path. Malformed tiles
    /// are dropped by `into_scene_layer`. Ephemeral like `set_scene_layer`:
    /// re-streamed per drag, not a document mutation, not written to
    /// `source_idml`.
    pub fn set_pixel_layer(
        &mut self,
        element_id: String,
        layer: paged_compose::PixelLayer,
    ) -> Result<(), crate::channel::LoadError> {
        self.set_scene_layer(element_id, layer.into_scene_layer())
    }

    /// C-1 Stage B — drop the pixel (or scene) layer for `element_id`
    /// (no-op if none) and rebuild. A pixel layer lowers into the same
    /// registry as a scene layer, so this is an alias of
    /// [`Self::clear_scene_layer`].
    pub fn clear_pixel_layer(&mut self, element_id: &str) -> Result<(), crate::channel::LoadError> {
        self.clear_scene_layer(element_id)
    }

    /// v66 — the binary scene-image door: make the frame's scene layer ONE
    /// image, taking ownership of `rgba` (the bytes the host transferred;
    /// no JSON, no per-byte parse). Same caller gate and ephemeral posture
    /// as [`Self::set_scene_layer_as`]. A malformed buffer is refused here
    /// rather than stored and silently skipped at lowering.
    #[allow(clippy::too_many_arguments)]
    pub fn set_scene_image_as(
        &mut self,
        caller: Option<&str>,
        element_id: String,
        rgba: bytes::Bytes,
        width: u32,
        height: u32,
        dest: (f32, f32, f32, f32),
    ) -> Result<(), crate::channel::LoadError> {
        let (x, y, w, h) = dest;
        if width == 0
            || height == 0
            || w <= 0.0
            || h <= 0.0
            || rgba.len() != (width as usize) * (height as usize) * 4
        {
            return Err(crate::channel::LoadError::Scene(format!(
                "scene image for {element_id:?}: {} bytes for {width}x{height}, dest {w}x{h}",
                rgba.len()
            )));
        }
        let layer = paged_compose::SceneLayer {
            items: vec![paged_compose::SceneItem::Image {
                rgba,
                width,
                height,
                x,
                y,
                w,
                h,
            }],
        };
        // The image is the frame's picture as the module has it: what it
        // hides or erases shows what is behind the frame, not the picture
        // as placed (engine ADR 108).
        self.put_scene_layer(caller, element_id, layer, true)
    }

    /// The frames whose scene layer is their picture (the scene-image
    /// door), sorted (test/introspection aid).
    pub fn scene_picture_ids(&self) -> Vec<&str> {
        let mut ids: Vec<&str> = self.scene_pictures.iter().map(String::as_str).collect();
        ids.sort_unstable();
        ids
    }

    /// v66 — patch rectangles of the frame's retained scene image in place
    /// (the brush-preview lane: a stroke dirties a window, not the image).
    ///
    /// `rects` holds four `u32`s per tile — `x, y, w, h` in IMAGE pixels —
    /// and `rgba` the tiles' tightly packed pixels back to back, in the
    /// same order. The whole call is validated before any byte moves, so a
    /// bad tile leaves the image as it was. The target is the first
    /// `SceneItem::Image` of the frame's layer (a layer the binary door
    /// set holds exactly one).
    ///
    /// The buffer is patched in place when nothing else holds it; when the
    /// last build's display list still shares it (the usual case: lowering
    /// clones the refcount) the patch copies it once inside the engine —
    /// copy-on-write — and the copy is counted in
    /// [`Self::scene_image_copies`].
    pub fn patch_scene_image_as(
        &mut self,
        caller: Option<&str>,
        element_id: &str,
        rects: &[u32],
        rgba: &[u8],
    ) -> Result<(), crate::channel::LoadError> {
        let fail = |why: String| {
            Err(crate::channel::LoadError::Scene(format!(
                "scene image tiles for {element_id:?}: {why}"
            )))
        };
        if let (Some(caller), Some(owner)) = (caller, self.scene_layer_owner.get(element_id)) {
            if owner != caller {
                return fail(format!(
                    "the frame's scene layer is owned by {owner:?}, not {caller:?}"
                ));
            }
        }
        if !rects.len().is_multiple_of(4) {
            return fail(format!(
                "{} rect values is not a multiple of 4",
                rects.len()
            ));
        }
        let Some(layer) = self.scene_layers.get_mut(element_id) else {
            return fail("the frame carries no scene layer".into());
        };
        let Some(paged_compose::SceneItem::Image {
            rgba: target,
            width,
            height,
            ..
        }) = layer
            .items
            .iter_mut()
            .find(|i| matches!(i, paged_compose::SceneItem::Image { .. }))
        else {
            return fail("the frame's scene layer holds no image".into());
        };
        let (iw, ih) = (*width as u64, *height as u64);
        let mut need: u64 = 0;
        for r in rects.as_chunks::<4>().0 {
            let (x, y, w, h) = (r[0] as u64, r[1] as u64, r[2] as u64, r[3] as u64);
            if w == 0 || h == 0 || x + w > iw || y + h > ih {
                return fail(format!("tile {x},{y} {w}x{h} outside the {iw}x{ih} image"));
            }
            need += w * h * 4;
        }
        if need != rgba.len() as u64 {
            return fail(format!("tiles need {need} bytes, got {}", rgba.len()));
        }
        let shared = std::mem::take(target);
        let mut buf = match shared.try_into_mut() {
            Ok(unique) => unique,
            Err(shared) => {
                self.scene_image_copies += 1;
                bytes::BytesMut::from(&shared[..])
            }
        };
        let stride = iw as usize * 4;
        let mut src = 0usize;
        for r in rects.as_chunks::<4>().0 {
            let (x, y, w, h) = (r[0] as usize, r[1] as usize, r[2] as usize, r[3] as usize);
            let row = w * 4;
            for j in 0..h {
                let dst = (y + j) * stride + x * 4;
                buf[dst..dst + row].copy_from_slice(&rgba[src..src + row]);
                src += row;
            }
        }
        *target = buf.freeze();
        self.rebuild_after_mutation()
    }

    /// v66 — how many times a tile patch had to copy a shared scene image
    /// (see [`Self::patch_scene_image_as`]). A count for budgets and tests.
    pub fn scene_image_copies(&self) -> u64 {
        self.scene_image_copies
    }

    /// v66 — the built pages whose display list draws the frame's current
    /// scene image, found by the buffer itself (lowering shares it), so a
    /// frame on a master page answers every page that shows it. Empty when
    /// the frame draws nowhere. The GPU cache re-encodes exactly these.
    pub fn pages_showing_scene_image(&self, element_id: &str) -> Vec<usize> {
        let Some(ptr) = self.scene_layers.get(element_id).and_then(|l| {
            l.items.iter().find_map(|i| match i {
                paged_compose::SceneItem::Image { rgba, .. } if !rgba.is_empty() => {
                    Some(rgba.as_ptr())
                }
                _ => None,
            })
        }) else {
            return Vec::new();
        };
        self.built
            .pages
            .iter()
            .enumerate()
            .filter(|(_, p)| p.list.images.iter().any(|img| img.rgba.as_ptr() == ptr))
            .map(|(i, _)| i)
            .collect()
    }

    /// C-6 — parse the frame `Self` id out of a claim's
    /// `x-paged-image:<frame>` namespace. A bare id (no namespace prefix)
    /// is treated as the frame id itself, so a caller may claim by frame
    /// id directly. Returns the frame id slice.
    fn frame_id_from_image_id(image_id: &str) -> &str {
        image_id.strip_prefix("x-paged-image:").unwrap_or(image_id)
    }

    /// C-6 — register (or replace) an image-resource claim for the frame
    /// encoded in `image_id`'s `x-paged-image:<frame>` namespace, then
    /// rebuild so the next snapshot assembles whatever tiles are cached. A
    /// fresh claim has no tiles, so the rebuild emits `ResourceTilesNeeded`
    /// (read via [`Self::take_resource_tiles_needed`]); the whole-image
    /// lane paints meanwhile. Ephemeral — not a document mutation.
    pub fn claim_image_resource(
        &mut self,
        image_id: String,
        levels: u8,
        tile_size: u32,
        base_width: u32,
        base_height: u32,
        revision: u64,
    ) -> Result<(), crate::channel::LoadError> {
        let frame_id = Self::frame_id_from_image_id(&image_id).to_string();
        let pyramid = paged_renderer::ResourcePyramid {
            base_width,
            base_height,
            levels: levels.max(1),
            tile_size: tile_size.max(1),
        };
        self.resource_tiles
            .claim(frame_id, image_id, pyramid, revision);
        self.rebuild_after_mutation()
    }

    /// C-6 — drop the claim for `image_id` (frees its cached tiles) and
    /// rebuild so the frame returns to its native whole-image lane. No-op
    /// (no rebuild) when nothing was claimed.
    pub fn release_image_resource(
        &mut self,
        image_id: &str,
    ) -> Result<(), crate::channel::LoadError> {
        let frame_id = Self::frame_id_from_image_id(image_id).to_string();
        if self.resource_tiles.release(&frame_id) {
            self.rebuild_after_mutation()?;
        }
        Ok(())
    }

    /// C-6 — fill the LRU tile cache for `image_id` at `level` and rebuild
    /// so the next snapshot consumes the new tiles at that level. A stale
    /// `generation` (the pyramid moved on) is dropped without a rebuild.
    /// Returns `true` when the claim matched (tiles accepted, rebuilt).
    pub fn submit_resource_tiles(
        &mut self,
        image_id: &str,
        level: u8,
        tiles: Vec<crate::channel::ProviderTileWire>,
        generation: u64,
    ) -> Result<bool, crate::channel::LoadError> {
        let accepted = self
            .resource_tiles
            .submit(image_id, level, tiles, generation);
        if accepted {
            self.rebuild_after_mutation()?;
        }
        Ok(accepted)
    }

    /// C-6 — set the camera scale (px-per-pt) the next rebuild assembles
    /// resource tiles at. Changing it rebuilds (a coarser/finer level may
    /// now be wanted). The dispatch pushes the live camera scale here so
    /// pan/zoom re-picks the mip level. No-op (no rebuild) when unchanged.
    pub fn set_resource_render_scale(
        &mut self,
        scale: f32,
    ) -> Result<(), crate::channel::LoadError> {
        if (self.resource_render_scale - scale).abs() > f32::EPSILON {
            self.resource_render_scale = scale;
            self.rebuild_after_mutation()?;
        }
        Ok(())
    }

    /// C-6 — the tile-miss requests the most recent build produced (the
    /// `ResourceTilesNeeded` the worker emits over the wire). Read after a
    /// claim / submit / camera-scale rebuild. Returns a clone (the build's
    /// side-channel is retained until the next rebuild overwrites it).
    pub fn resource_tiles_needed(&self) -> Vec<paged_renderer::ResourceTilesNeeded> {
        self.built.resource_tiles_needed.clone()
    }

    /// C-6 — whether the frame encoded in `image_id` (or a bare frame id)
    /// currently carries an image-resource claim (test/introspection aid).
    pub fn is_resource_claimed(&self, image_id: &str) -> bool {
        let frame_id = Self::frame_id_from_image_id(image_id);
        self.resource_tiles.is_claimed(frame_id)
    }

    /// C-6 — the cached-tile footprint in bytes (test/introspection aid
    /// for the LRU budget).
    pub fn resource_tile_bytes(&self) -> usize {
        self.resource_tiles.used_bytes()
    }
}
