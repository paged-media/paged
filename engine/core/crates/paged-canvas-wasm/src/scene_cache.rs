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

//! The GPU screen's per-page scene cache, keyed by page AND view.
//!
//! Generic over the cached value so the keying and eviction rules are
//! tested natively (`tests/it/scene_cache.rs`); the wasm shell stores
//! `vello::Scene`s in it.
//!
//! A page's scene depends on the view it is drawn in (editor ADR 287): a
//! Preview scene draws overprints as knockouts, an Outline scene carries
//! hairlines sized for one camera scale, and an Overprint Preview scene of
//! a page that overprints is a CPU raster made at one scale. So the key is
//! `(page, SceneView)`, switching views never serves a stale scene, and
//! switching back finds the earlier one still cached.
//!
//! The documents a worker holds share one cache (editor ADR 1250, engine
//! ADR 1396), so the key leads with the document's key: two open copies of
//! one template have the same pages, and a replaced document's key is
//! never reused.

use std::collections::{HashMap, VecDeque};

use paged_canvas::ViewMode;

/// Which drawing of a page a cached scene is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SceneView {
    /// Vector scene, overprints as knockouts: Preview and Pixel Preview,
    /// and Overprint Preview of a page with no overprint.
    Knockout,
    /// [`SceneView::Knockout`] of a page with placed pictures: they are
    /// decoded for the scale octave (the bucket's `f32` bits; engine ADR
    /// 1311), so a zoom past an octave rebuilds the scene with the
    /// pictures at the level it needs and a smaller one keeps it.
    Pictures(u32),
    /// Hairline outlines built for the camera scale bucket (the bucket's
    /// `f32` bits).
    Outline(u32),
    /// The CPU raster of an overprinting page at the scale bucket.
    OverprintRaster(u32),
    /// The separations plate view (engine ADR 1391): the key of the plates
    /// shown and the Ink Manager's routing, and the pictures' scale octave
    /// as for [`SceneView::Pictures`] (0 for a page without pictures).
    Plates(u64, u32),
}

impl SceneView {
    /// The scene `mode` needs for a page at device scale `px_per_pt`;
    /// `pictures` says whether the page places any.
    pub fn for_page(mode: ViewMode, page_overprints: bool, pictures: bool, px_per_pt: f32) -> Self {
        let bucket = || paged_gpu_bucket(px_per_pt).to_bits();
        match mode {
            ViewMode::Outline => SceneView::Outline(bucket()),
            ViewMode::OverprintPreview if page_overprints => SceneView::OverprintRaster(bucket()),
            _ if pictures => SceneView::Pictures(picture_octave(px_per_pt).to_bits()),
            _ => SceneView::Knockout,
        }
    }

    /// The plate view `key` names (engine ADR 1391), whatever the mode: the
    /// plates show overprint and knockout as printed.
    pub fn plates(key: u64, pictures: bool, px_per_pt: f32) -> Self {
        let octave = if pictures {
            picture_octave(px_per_pt).to_bits()
        } else {
            0
        };
        SceneView::Plates(key, octave)
    }

    /// The scale the scene is built for, when it depends on one.
    pub fn scale(self) -> Option<f32> {
        match self {
            SceneView::Knockout | SceneView::Plates(_, 0) => None,
            SceneView::Plates(_, bits) => Some(f32::from_bits(bits)),
            SceneView::Outline(bits)
            | SceneView::OverprintRaster(bits)
            | SceneView::Pictures(bits) => Some(f32::from_bits(bits)),
        }
    }
}

/// [`paged_gpu::view::outline_scale_bucket`], restated so this module
/// builds without the `gpu` feature (the native tests); the two are pinned
/// equal by `tests/it/scene_cache.rs` when the feature is on.
pub fn paged_gpu_bucket(px_per_pt: f32) -> f32 {
    let s = px_per_pt.max(1e-3);
    let step = (s.log2() * 4.0).round();
    (step / 4.0).exp2()
}

/// The power of two at or above `px_per_pt`, the scale a page's pictures
/// are decoded for (engine ADR 1311): the level a draw takes changes once
/// per octave, so the scene does too.
pub fn picture_octave(px_per_pt: f32) -> f32 {
    let s = px_per_pt.clamp(1.0 / 64.0, 64.0);
    s.log2().ceil().exp2()
}

/// A cached scene's key: the document's key, the page index, the view.
pub type SceneKey = (u32, usize, SceneView);

/// LRU cache of page scenes. Keys are [`SceneKey`]s; eviction drops the
/// least recently used entry, of whichever document, once there are more
/// than `max_entries`.
pub struct SceneCache<V> {
    pub entries: HashMap<SceneKey, V>,
    order: VecDeque<SceneKey>,
    pub max_entries: usize,
}

impl<V> SceneCache<V> {
    pub fn new(max_entries: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            max_entries: max_entries.max(1),
        }
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.order.clear();
    }

    /// Drop every scene of document `doc`; the other documents keep theirs.
    pub fn clear_document(&mut self, doc: u32) {
        self.entries.retain(|(d, _, _), _| *d != doc);
        self.order.retain(|(d, _, _)| *d != doc);
    }

    /// Drop every view's scene of document `doc`'s `pages`; other pages and
    /// documents keep theirs.
    pub fn invalidate_pages(&mut self, doc: u32, pages: &[usize]) {
        if pages.is_empty() {
            return;
        }
        let gone = |(d, p, _): &SceneKey| *d == doc && pages.contains(p);
        self.entries.retain(|k, _| !gone(k));
        self.order.retain(|k| !gone(k));
    }

    fn touch(&mut self, key: SceneKey) {
        if let Some(pos) = self.order.iter().position(|k| *k == key) {
            self.order.remove(pos);
        }
        self.order.push_front(key);
    }

    pub fn get(&mut self, key: SceneKey) -> Option<&V> {
        if self.entries.contains_key(&key) {
            self.touch(key);
            self.entries.get(&key)
        } else {
            None
        }
    }

    pub fn contains(&self, key: SceneKey) -> bool {
        self.entries.contains_key(&key)
    }

    pub fn insert(&mut self, key: SceneKey, value: V) {
        self.entries.insert(key, value);
        self.touch(key);
        self.trim();
    }

    /// Lower the budget (or apply it again) and evict down to it.
    pub fn set_max_entries(&mut self, max_entries: usize) {
        self.max_entries = max_entries.max(1);
        self.trim();
    }

    fn trim(&mut self) {
        while self.entries.len() > self.max_entries {
            match self.order.pop_back() {
                Some(victim) => {
                    self.entries.remove(&victim);
                }
                None => break,
            }
        }
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}
