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

//! What the pixel tools write: the active layer's pixels, or a MASK as a
//! grey plate. The mask is the layer's own, a channel
//! ([`masking_ops`](super::masking_ops)) or, on a smart object, the mask
//! of its smart filters (image ADR 494).
//!
//! PAINTING A FILTER MASK. The filters are a GPU pass the bundle drives,
//! so a stroke cannot run them. The last pass over the object being
//! painted leaves its two plates here (the unfiltered render and the
//! filters' result), and the mask only mixes the two: per pointer sample
//! for the preview, once for the commit, and for an undo. Plates of an
//! object that changed since are not used; its pass is then due again.

use std::sync::Arc;

use image_core::Region;
use image_gpu::coverage::SelectionCoverage;
use image_gpu::GpuContext;
use image_graph::journal::{FlatImage, RecordOutcome};

use super::mask::LayerMask;
use super::{mask_scope, mask_to_grey, LayerKind, LayerStack, SmartSource};
use crate::ingest::IngestError;
use crate::pixels::{LayerPixels, Pixels};
use crate::smart::SmartFilterStack;

/// The journal scope bit of a filter mask, beside the layer's own mask and
/// the channels.
pub(super) const FILTER_MASK_SCOPE_BIT: u64 = 1 << 34;

/// The filter mask being painted.
#[derive(Debug, Clone)]
pub struct FilterMaskTarget {
    /// The smart object's layer id.
    layer: u32,
    plates: Option<Arc<FilterPlates>>,
}

/// A filter pass's two ends, canvas-sized RGBA8, and what it ran over.
#[derive(Debug)]
struct FilterPlates {
    of: Box<SmartSource>,
    base: Vec<u8>,
    filtered: Vec<u8>,
}

impl FilterPlates {
    /// Is `src` still what the pass ran over? The filter mask and its
    /// switch may differ: they come after it.
    fn hold(&self, src: &SmartSource, len: usize) -> bool {
        let same_file = match (&self.of.file, &src.file) {
            (Some(a), Some(b)) => Arc::ptr_eq(a, b),
            (None, None) => Arc::ptr_eq(&self.of.rgba, &src.rgba),
            _ => false,
        };
        let filters =
            |s: &SmartSource| s.filters.as_deref().map(|f| (f.enabled, f.filters.clone()));
        self.base.len() == len
            && same_file
            && self.of.placement == src.placement
            && filters(&self.of) == filters(src)
    }
}

impl LayerStack {
    /// Make `index` the active layer and choose what pixel tools write on
    /// it: its pixels (`mask == false`) or its MASK. Choosing the mask of
    /// a layer that has none is an error rather than a silent fall back
    /// to pixels — a stroke the user meant for a mask landing in the
    /// image would be the worst outcome.
    pub fn set_edit_target(&mut self, index: usize, mask: bool) -> Result<(), IngestError> {
        if mask && !self.has_mask(index) {
            return Err(IngestError::Unsupported(format!(
                "layer {index} has no mask to edit — add a layer mask first"
            )));
        }
        self.set_active(index)?;
        self.edit_mask = mask;
        self.masking.edit_channel = None;
        self.masking.filter_mask = None;
        Ok(())
    }

    /// Do pixel tools currently write the ACTIVE layer's mask? True only
    /// while the mask target was chosen AND the layer still has a mask
    /// (an undo or a delete can take the mask away under the target).
    pub fn edit_target_is_mask(&self) -> bool {
        self.edit_channel().is_some()
            || self.filter_mask_target().is_some()
            || (self.edit_mask && self.layers[self.active].mask.is_some())
    }

    /// The edit target's wire name.
    pub fn edit_target_name(&self) -> &'static str {
        if self.edit_target_is_mask() {
            "mask"
        } else {
            "pixels"
        }
    }

    /// The active layer's mask as an OPAQUE GREY RGBA8 plate (`v, v, v,
    /// 255` per texel) — the buffer a stroke paints when the edit target
    /// is the mask. Painting a mask is then painting a grey image through
    /// the very same stroke compositor; [`mask_from_grey`] reads it back.
    pub fn active_mask_as_grey(&self) -> Option<Arc<[u8]>> {
        if let Some(ch) = self.edit_channel() {
            return Some(mask_to_grey(&ch.data));
        }
        if let Some(i) = self.filter_mask_target() {
            return Some(mask_to_grey(&*self.filter_mask_plate(i)?));
        }
        let m = self.layers[self.active].mask.as_ref()?;
        Some(mask_to_grey(&m.to_canvas()))
    }

    /// Replace the ACTIVE layer's MASK, journaling the tiles `damage`
    /// covers first — the mask twin of [`Self::edit_active`].
    ///
    /// The journal entry's scope is `layer id | MASK_SCOPE_BIT`, so the
    /// one undo list replays it into the MASK of the right layer, even
    /// when another layer (or that layer's pixels) is the target by then.
    /// The journal is depth-agnostic, so a one-byte-per-texel mask needs
    /// nothing from `image-graph` beyond `FlatImage`'s texel size.
    pub fn edit_active_mask(
        &mut self,
        label: &str,
        damage: Region,
        mask: SelectionCoverage,
    ) -> Result<RecordOutcome, IngestError> {
        let (w, h) = (self.width, self.height);
        if mask.width() != w || mask.height() != h {
            return Err(IngestError::Decode(format!(
                "mask edit is {}×{} for a {w}×{h} canvas",
                mask.width(),
                mask.height()
            )));
        }
        if self.edit_channel().is_some() {
            return self.edit_channel_data(label, damage, mask);
        }
        if let Some(i) = self.filter_mask_target() {
            return self.edit_filter_mask(i, label, damage, mask);
        }
        let active = &self.layers[self.active];
        active.pixels_editable()?;
        let Some(old) = active.mask.as_ref() else {
            return Err(IngestError::Unsupported(format!(
                "layer \"{}\" has no mask to edit",
                active.name
            )));
        };
        let clipped = damage
            .intersect(Region::new(0, 0, w, h))
            .unwrap_or(Region::new(0, 0, 0, 0));
        let outcome = {
            // A bounded mask is edited at canvas size (ADR 464).
            let old = old.canvas();
            let view = FlatImage::new(w, h, 1, old.data())
                .ok_or_else(|| IngestError::Decode("layer mask is mis-sized".into()))?;
            self.journal
                .record(label, mask_scope(active.id), &view, clipped)
        };
        self.layers[self.active].mask = Some(Arc::new(mask).into());
        if matches!(outcome, RecordOutcome::Recorded { .. }) {
            self.push_pixel_step();
        }
        self.sync_with_journal();
        Ok(outcome)
    }

    /// Fold the stack with the ACTIVE layer's mask replaced by `mask` for
    /// this composite only — how a mask stroke in flight previews. The
    /// stack is restored before returning, whatever the outcome; nothing
    /// about the fold itself changes (the mask is an ordinary mask).
    pub async fn composite_with_active_mask(
        &mut self,
        ctx: Option<&GpuContext>,
        mask: Arc<SelectionCoverage>,
    ) -> Result<Arc<[u8]>, IngestError> {
        if self.edit_channel().is_some() {
            // A channel is not part of the composite: the stroke in
            // flight shows through the display view (`channel_preview`).
            self.masking.channel_preview = Some(mask);
            return self.composite(ctx, None).await;
        }
        let i = self.active;
        if self.filter_mask_target().is_some() {
            let shown = self.filtered_through(i, Some(&mask.into()));
            let saved = shown.map(|px| std::mem::replace(&mut self.layers[i].rgba, px));
            let out = self.composite(ctx, None).await;
            if let Some(px) = saved {
                self.layers[i].rgba = px;
            }
            return out;
        }
        let saved = self.layers[i].mask.replace(mask.into());
        let out = self.composite(ctx, None).await;
        self.layers[i].mask = saved;
        out
    }

    /// Replay one MASK journal entry into layer `id`'s mask. The layer
    /// becomes active with its MASK as the edit target, so the change is
    /// visibly where it happened.
    pub(super) fn apply_mask_entry(&mut self, id: u64, undo: bool) -> Option<String> {
        let idx = self.layers.iter().position(|l| u64::from(l.id) == id)?;
        let (w, h) = (self.width, self.height);
        let mut buf: Vec<u8> = self.layers[idx].mask.as_ref()?.canvas().data().to_vec();
        let label = {
            let mut view = FlatImage::new(w, h, 1, buf.as_mut_slice())?;
            if undo {
                self.journal.undo(&mut view)
            } else {
                self.journal.redo(&mut view)
            }
        }?;
        self.layers[idx].mask = Some(Arc::new(SelectionCoverage::from_data(w, h, buf)?).into());
        self.active = idx;
        self.edit_mask = true;
        self.masking.filter_mask = None;
        Some(label)
    }

    // ── a smart object's filter mask ────────────────────────────────

    /// Aim the pixel tools at the FILTER MASK of smart object `index`.
    /// Its filters then run once ([`LayerStack::smart_land_filters`]) for
    /// the strokes to mix.
    pub fn set_filter_mask_target(&mut self, index: usize) -> Result<(), IngestError> {
        let no = |m: String| Err(IngestError::Unsupported(m));
        let Some(l) = self.layers.get(index) else {
            return no(format!("no layer {index}"));
        };
        let Some(src) = l.smart_source() else {
            return no(format!("layer \"{}\" is not a smart object", l.name));
        };
        let Some(filters) = src.filters.as_deref().filter(|f| !f.filters.is_empty()) else {
            return no(format!("\"{}\" has no smart filters to mask", l.name));
        };
        if src.warped {
            return no(format!(
                "\"{}\" is warped, which paged does not draw: it keeps Photoshop's render",
                l.name
            ));
        }
        filters.drawable().map_err(IngestError::Unsupported)?;
        let layer = l.id;
        self.set_active(index)?;
        self.edit_mask = false;
        self.masking.edit_channel = None;
        self.masking.filter_mask = Some(FilterMaskTarget {
            layer,
            plates: None,
        });
        Ok(())
    }

    /// The smart object whose filter mask the pixel tools write: the
    /// active layer, while it still has filters.
    pub fn filter_mask_target(&self) -> Option<usize> {
        let t = self.masking.filter_mask.as_ref()?;
        let l = &self.layers[self.active];
        let filtered = l.smart_source().is_some_and(|s| s.filters.is_some());
        (l.id == t.layer && filtered).then_some(self.active)
    }

    /// The filter mask of `index` at canvas size; white where it has none.
    fn filter_mask_plate(&self, index: usize) -> Option<Arc<SelectionCoverage>> {
        let f = self.layers[index].smart_source()?.filters.as_deref()?;
        Some(match &f.mask {
            Some(m) => m.to_canvas(),
            None => Arc::new(SelectionCoverage::full(self.width, self.height)),
        })
    }

    /// Keep a pass's ends while its object's filter mask is the target.
    pub(super) fn keep_filter_plates(&mut self, index: usize, base: &[u8], filtered: &[u8]) {
        if self.filter_mask_target() != Some(index) {
            return;
        }
        let Some(src) = self.layers[index].smart_source() else {
            return;
        };
        let plates = FilterPlates {
            of: Box::new(src.clone()),
            base: base.to_vec(),
            filtered: filtered.to_vec(),
        };
        if let Some(t) = &mut self.masking.filter_mask {
            t.plates = Some(Arc::new(plates));
        }
    }

    /// Smart object `index` drawn through `mask` from the kept plates.
    /// `None`: there are none for it as it is now.
    fn filtered_through(&self, index: usize, mask: Option<&LayerMask>) -> Option<LayerPixels> {
        let src = self.layers[index].smart_source()?;
        let len = self.width as usize * self.height as usize * 4;
        let t = self.masking.filter_mask.as_ref()?;
        let plates = t.plates.as_ref().filter(|p| p.hold(src, len))?;
        let mask = mask.filter(|_| src.filters.as_deref().is_some_and(|f| f.mask_enabled));
        let px =
            crate::smart::through_filter_mask(&plates.base, &plates.filtered, mask, self.width);
        Some(Pixels::from_rgba8(Arc::from(px.into_boxed_slice())).into())
    }

    /// Take `mask` as the filter mask of `index` and draw the object
    /// through it, or leave its filters due.
    fn take_filter_mask(&mut self, index: usize, mask: SelectionCoverage) {
        let mask = Some(LayerMask::from(Arc::new(mask))).filter(|m| !m.is_all_one());
        let shown = self.filtered_through(index, mask.as_ref());
        let layer = &mut self.layers[index];
        let LayerKind::Smart(src) = &mut layer.kind else {
            return;
        };
        if let Some(f) = &src.filters {
            src.filters = Some(Arc::new(SmartFilterStack {
                mask,
                ..(**f).clone()
            }));
        }
        src.pending_filters = shown.is_none() && src.live_filters().is_some();
        if let Some(px) = shown {
            layer.rgba = px;
        }
    }

    /// The filter mask's twin of [`Self::edit_active_mask`].
    fn edit_filter_mask(
        &mut self,
        index: usize,
        label: &str,
        damage: Region,
        mask: SelectionCoverage,
    ) -> Result<RecordOutcome, IngestError> {
        let (w, h) = (self.width, self.height);
        self.layers[index].pixels_editable()?;
        let bad = || IngestError::Decode("the filter mask is mis-sized".into());
        let old = self.filter_mask_plate(index).ok_or_else(bad)?;
        let clipped = damage
            .intersect(Region::new(0, 0, w, h))
            .unwrap_or(Region::new(0, 0, 0, 0));
        let scope = FILTER_MASK_SCOPE_BIT | u64::from(self.layers[index].id);
        let view = FlatImage::new(w, h, 1, old.data()).ok_or_else(bad)?;
        let outcome = self.journal.record(label, scope, &view, clipped);
        self.take_filter_mask(index, mask);
        if matches!(outcome, RecordOutcome::Recorded { .. }) {
            self.push_pixel_step();
        }
        self.sync_with_journal();
        Ok(outcome)
    }

    /// Replay one FILTER MASK entry into smart object `id`, which becomes
    /// active with its filter mask as the target.
    pub(super) fn apply_filter_mask_entry(&mut self, id: u64, undo: bool) -> Option<String> {
        let idx = self.layers.iter().position(|l| u64::from(l.id) == id)?;
        let (w, h) = (self.width, self.height);
        let mut buf = self.filter_mask_plate(idx)?.data().to_vec();
        let label = {
            let mut view = FlatImage::new(w, h, 1, buf.as_mut_slice())?;
            if undo {
                self.journal.undo(&mut view)
            } else {
                self.journal.redo(&mut view)
            }
        }?;
        self.active = idx;
        self.edit_mask = false;
        self.masking.edit_channel = None;
        let layer = self.layers[idx].id;
        if self.masking.filter_mask.as_ref().map(|t| t.layer) != Some(layer) {
            self.masking.filter_mask = Some(FilterMaskTarget {
                layer,
                plates: None,
            });
        }
        self.take_filter_mask(idx, SelectionCoverage::from_data(w, h, buf)?);
        Some(label)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::smart::SmartFilterEntry;

    const N: u32 = 16;

    /// A grey smart object over a backdrop, one filter on it whose result
    /// is white, its filter mask the target.
    fn painted() -> (LayerStack, Vec<u8>, Vec<u8>) {
        let px = |v: u8| Arc::<[u8]>::from([v, v, v, 255].repeat((N * N) as usize));
        let mut s = LayerStack::from_image(N, N, px(0)).expect("stack");
        s.add_with_pixels("Add", "object", px(100)).expect("add");
        s.make_smart(1).expect("smart");
        let filters = SmartFilterStack {
            filters: vec![SmartFilterEntry {
                id: "gaussianBlur".into(),
                values: r#"{"radius":2}"#.into(),
                name: "Blur".into(),
                enabled: true,
                opacity: 1.0,
                mode: "normal".into(),
                psd: None,
            }],
            ..SmartFilterStack::default()
        };
        s.smart_set_filters("Smart Filters", 1, filters)
            .expect("set");
        s.set_filter_mask_target(1).expect("target");
        let base = s.smart_base(1).expect("base");
        let filtered = px(255).to_vec();
        s.smart_land_filters(1, &base, &filtered).expect("land");
        (s, base, filtered)
    }

    /// The left half hidden.
    fn half() -> SelectionCoverage {
        let data = (0..N * N).map(|i| if i % N < N / 2 { 0 } else { 255 });
        SelectionCoverage::from_data(N, N, data.collect()).expect("mask")
    }

    fn reds(s: &LayerStack) -> [u8; 2] {
        let px = s.layers()[1].rgba.canvas().to_rgba8().into_owned();
        [px[0], px[(N as usize - 1) * 4]]
    }

    fn paint(s: &mut LayerStack) {
        let all = Region::new(0, 0, N, N);
        s.edit_active_mask("Paint mask", all, half())
            .expect("paint");
    }

    #[test]
    fn a_stroke_on_the_filter_mask_is_one_step_and_mixes_the_kept_plates() {
        let (mut s, ..) = painted();
        assert!(s.edit_target_is_mask());
        let grey = s.active_mask_as_grey().expect("plate");
        assert!(grey.iter().all(|v| *v == 255), "no mask is a white one");
        assert_eq!(reds(&s), [255, 255]);

        paint(&mut s);
        assert_eq!(reds(&s), [100, 255]);
        assert!(s.smart_pending().is_empty(), "no pass is due");
        assert_eq!(s.undo_label(), Some("Paint mask"));

        s.undo().expect("undo");
        assert_eq!(reds(&s), [255, 255]);
        let filters = |s: &LayerStack| {
            let src = s.layers()[1].smart_source().expect("smart");
            src.filters.clone().expect("filters")
        };
        assert!(filters(&s).mask.is_none());
        s.redo().expect("redo");
        assert_eq!(reds(&s), [100, 255]);
        assert!(filters(&s).mask.is_some());
    }

    /// Plates of the object as it was before another edit are not mixed.
    #[test]
    fn a_changed_object_runs_its_filters_again() {
        let (mut s, base, filtered) = painted();
        s.smart_place(1, crate::smart::rect_quad(0.0, 0.0, 8.0, 16.0))
            .expect("place");
        s.smart_land_filters(1, &base, &filtered).expect("land");
        s.undo().expect("undo the placement");
        paint(&mut s);
        assert_eq!(s.smart_pending(), vec![1]);
    }

    #[test]
    fn the_target_needs_filters_and_follows_the_active_layer() {
        let (mut s, ..) = painted();
        assert!(s.set_filter_mask_target(0).is_err(), "not a smart object");
        s.set_active(0).expect("active");
        assert!(!s.edit_target_is_mask());
        s.set_active(1).expect("active");
        s.set_edit_target(1, false).expect("pixels");
        assert!(s.filter_mask_target().is_none());
        s.smart_set_filters("Smart Filters", 1, SmartFilterStack::default())
            .expect("none");
        assert!(s.set_filter_mask_target(1).is_err(), "no filters");
    }
}
