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

//! The viewer's per-page scene cache: least-recently-used pages leave
//! when the cache passes its page or byte budget. A scene is rebuilt
//! from the page's display list on the next visit, so eviction costs
//! time, never correctness.

use std::collections::HashMap;

use paged_gpu::scene_size::{picture_octave, SceneLedger, SceneSize};

/// A cached scene's key: the page and, for a page that places pictures,
/// the scale octave they are decoded for (its `f32` bits; engine ADR 1311),
/// so a zoom past an octave builds the scene again with the pictures at the
/// size it needs. 0 for a page without pictures: one scene at any zoom.
pub type SceneKey = (usize, u32);

/// The key of `page` drawn at `px_per_pt` device pixels per point, and the
/// scale to decode its pictures for.
pub fn scene_key(page: usize, pictures: bool, px_per_pt: f32) -> (SceneKey, Option<f32>) {
    if !pictures {
        return ((page, 0), None);
    }
    let octave = picture_octave(px_per_pt);
    ((page, octave.to_bits()), Some(octave))
}

/// Scenes the session keeps by default.
pub const DEFAULT_MAX_PAGES: usize = 24;
/// Bytes of scene data, pictures included, the session keeps by default.
pub const DEFAULT_MAX_BYTES: usize = 192 * 1024 * 1024;

struct Entry<S> {
    scene: S,
    size: SceneSize,
    /// The cache's clock at the last use; larger is more recent.
    used: u64,
}

/// Scenes by page and picture scale, bounded by a count and a byte total
/// that counts a picture several scenes draw once.
///
/// Budgets are enforced by [`SceneCache::trim`], which the caller runs
/// once a frame is assembled and names the pages that frame shows:
/// those stay even when they alone exceed the budget, so a present
/// never loses a scene it is about to draw.
pub struct SceneCache<S> {
    entries: HashMap<SceneKey, Entry<S>>,
    ledger: SceneLedger,
    clock: u64,
    max_pages: usize,
    max_bytes: usize,
}

impl<S> Default for SceneCache<S> {
    fn default() -> Self {
        Self::new(DEFAULT_MAX_PAGES, DEFAULT_MAX_BYTES)
    }
}

impl<S> SceneCache<S> {
    pub fn new(max_pages: usize, max_bytes: usize) -> Self {
        SceneCache {
            entries: HashMap::new(),
            ledger: SceneLedger::default(),
            clock: 0,
            max_pages,
            max_bytes,
        }
    }

    /// Mark the scene of `key` used now, building it with `build` (the
    /// scene and what it holds) when the cache has none.
    pub fn ensure(&mut self, key: SceneKey, build: impl FnOnce() -> (S, SceneSize)) {
        self.clock += 1;
        let used = self.clock;
        match self.entries.get_mut(&key) {
            Some(entry) => entry.used = used,
            None => {
                let (scene, size) = build();
                self.ledger.add(&size);
                self.entries.insert(key, Entry { scene, size, used });
            }
        }
    }

    /// The cached scene of `key`; does not count as a use.
    pub fn get(&self, key: SceneKey) -> Option<&S> {
        self.entries.get(&key).map(|e| &e.scene)
    }

    /// Evict least-recently-used scenes until both budgets hold, never
    /// one of `keep`.
    pub fn trim(&mut self, keep: &[SceneKey]) {
        while self.entries.len() > self.max_pages || self.bytes() > self.max_bytes {
            let victim = self
                .entries
                .iter()
                .filter(|(key, _)| !keep.contains(key))
                .min_by_key(|(_, e)| e.used)
                .map(|(key, _)| *key);
            let Some(key) = victim else { break };
            if let Some(entry) = self.entries.remove(&key) {
                self.ledger.remove(&entry.size);
            }
        }
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.ledger.clear();
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// The bytes the cached scenes hold.
    pub fn bytes(&self) -> usize {
        self.ledger.bytes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(cache: &mut SceneCache<u32>, page: usize, bytes: usize) {
        cache.ensure((page, 0), || (page as u32, size(bytes, &[])));
    }

    fn size(encoded: usize, pictures: &[(u64, usize)]) -> SceneSize {
        SceneSize {
            encoded,
            pictures: pictures.to_vec(),
        }
    }

    #[test]
    fn a_page_with_pictures_has_a_scene_per_octave_of_zoom() {
        assert_eq!(scene_key(3, true, 1.2), scene_key(3, true, 1.9));
        assert_ne!(scene_key(3, true, 1.9).0, scene_key(3, true, 2.1).0);
        assert_eq!(scene_key(3, true, 1.5).1, Some(2.0));
        // Without pictures one scene serves every zoom.
        assert_eq!(scene_key(3, false, 0.1), scene_key(3, false, 9.0));
        assert_eq!(scene_key(3, false, 1.0).1, None);
    }

    #[test]
    fn the_byte_budget_counts_pictures_and_a_shared_one_once() {
        let mut cache = SceneCache::new(usize::MAX, 1000);
        cache.ensure((0, 0), || (0, size(10, &[(1, 600)])));
        cache.ensure((1, 0), || (1, size(10, &[(1, 600)])));
        cache.trim(&[]);
        assert_eq!((cache.len(), cache.bytes()), (2, 620));
        cache.ensure((2, 0), || (2, size(10, &[(2, 600)])));
        cache.trim(&[(2, 0)]);
        // Both users of the first picture go before its bytes do.
        assert_eq!((cache.len(), cache.bytes()), (1, 610));
    }

    #[test]
    fn the_page_budget_evicts_the_least_recently_used_page() {
        let mut cache = SceneCache::new(3, usize::MAX);
        for page in 0..3 {
            fill(&mut cache, page, 10);
        }
        // Page 0 is used again, so page 1 is now the oldest.
        fill(&mut cache, 0, 10);
        fill(&mut cache, 3, 10);
        cache.trim(&[(3, 0)]);
        assert_eq!(cache.len(), 3);
        assert!(cache.get((1, 0)).is_none());
        assert!(
            cache.get((0, 0)).is_some()
                && cache.get((2, 0)).is_some()
                && cache.get((3, 0)).is_some()
        );
        assert_eq!(cache.bytes(), 30);
    }

    #[test]
    fn the_byte_budget_evicts_until_it_holds() {
        let mut cache = SceneCache::new(usize::MAX, 100);
        fill(&mut cache, 0, 40);
        fill(&mut cache, 1, 40);
        fill(&mut cache, 2, 70);
        cache.trim(&[(2, 0)]);
        // 150 bytes over a budget of 100: both older pages must go.
        assert_eq!(cache.len(), 1);
        assert_eq!(cache.get((2, 0)), Some(&2));
        assert_eq!(cache.bytes(), 70);
    }

    #[test]
    fn pages_of_the_current_frame_survive_an_exceeded_budget() {
        let mut cache = SceneCache::new(1, 10);
        fill(&mut cache, 0, 50);
        fill(&mut cache, 1, 50);
        cache.trim(&[(0, 0), (1, 0)]);
        assert_eq!(cache.len(), 2);
        // The next frame shows only page 1.
        cache.trim(&[(1, 0)]);
        assert_eq!(cache.len(), 1);
        assert!(cache.get((1, 0)).is_some());
    }

    #[test]
    fn a_cached_page_is_not_rebuilt_and_clear_empties_the_cache() {
        let mut cache = SceneCache::new(4, 1000);
        fill(&mut cache, 7, 5);
        cache.ensure((7, 0), || unreachable!("a cached page is not rebuilt"));
        assert_eq!(cache.bytes(), 5);
        cache.clear();
        assert!(cache.is_empty());
        assert_eq!(cache.bytes(), 0);
    }

    #[test]
    fn a_long_scroll_stays_within_the_budget() {
        let mut cache = SceneCache::new(8, 1 << 20);
        for page in 0..500 {
            fill(&mut cache, page, 64 * 1024);
            cache.trim(&[(page, 0)]);
            assert!(cache.len() <= 8);
            assert!(cache.bytes() <= 1 << 20);
        }
    }
}
