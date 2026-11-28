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

/// Pages the session keeps scenes for by default.
pub const DEFAULT_MAX_PAGES: usize = 24;
/// Bytes of encoded scene data the session keeps by default.
pub const DEFAULT_MAX_BYTES: usize = 192 * 1024 * 1024;

struct Entry<S> {
    scene: S,
    bytes: usize,
    /// The cache's clock at the last use; larger is more recent.
    used: u64,
}

/// Scenes by page index, bounded by a page count and a byte total.
///
/// Budgets are enforced by [`SceneCache::trim`], which the caller runs
/// once a frame is assembled and names the pages that frame shows:
/// those stay even when they alone exceed the budget, so a present
/// never loses a scene it is about to draw.
pub struct SceneCache<S> {
    entries: HashMap<usize, Entry<S>>,
    bytes: usize,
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
            bytes: 0,
            clock: 0,
            max_pages,
            max_bytes,
        }
    }

    /// Mark `page` used now, building its scene with `build` (the scene
    /// and its size in bytes) when the cache has none.
    pub fn ensure(&mut self, page: usize, build: impl FnOnce() -> (S, usize)) {
        self.clock += 1;
        let used = self.clock;
        match self.entries.get_mut(&page) {
            Some(entry) => entry.used = used,
            None => {
                let (scene, bytes) = build();
                self.bytes = self.bytes.saturating_add(bytes);
                self.entries.insert(page, Entry { scene, bytes, used });
            }
        }
    }

    /// The cached scene of `page`; does not count as a use.
    pub fn get(&self, page: usize) -> Option<&S> {
        self.entries.get(&page).map(|e| &e.scene)
    }

    /// Evict least-recently-used pages until both budgets hold, never
    /// one of `keep`.
    pub fn trim(&mut self, keep: &[usize]) {
        while self.entries.len() > self.max_pages || self.bytes > self.max_bytes {
            let victim = self
                .entries
                .iter()
                .filter(|(page, _)| !keep.contains(page))
                .min_by_key(|(_, e)| e.used)
                .map(|(page, _)| *page);
            let Some(page) = victim else { break };
            if let Some(entry) = self.entries.remove(&page) {
                self.bytes = self.bytes.saturating_sub(entry.bytes);
            }
        }
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.bytes = 0;
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// The summed sizes of the cached scenes.
    pub fn bytes(&self) -> usize {
        self.bytes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(cache: &mut SceneCache<u32>, page: usize, bytes: usize) {
        cache.ensure(page, || (page as u32, bytes));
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
        cache.trim(&[3]);
        assert_eq!(cache.len(), 3);
        assert!(cache.get(1).is_none());
        assert!(cache.get(0).is_some() && cache.get(2).is_some() && cache.get(3).is_some());
        assert_eq!(cache.bytes(), 30);
    }

    #[test]
    fn the_byte_budget_evicts_until_it_holds() {
        let mut cache = SceneCache::new(usize::MAX, 100);
        fill(&mut cache, 0, 40);
        fill(&mut cache, 1, 40);
        fill(&mut cache, 2, 70);
        cache.trim(&[2]);
        // 150 bytes over a budget of 100: both older pages must go.
        assert_eq!(cache.len(), 1);
        assert_eq!(cache.get(2), Some(&2));
        assert_eq!(cache.bytes(), 70);
    }

    #[test]
    fn pages_of_the_current_frame_survive_an_exceeded_budget() {
        let mut cache = SceneCache::new(1, 10);
        fill(&mut cache, 0, 50);
        fill(&mut cache, 1, 50);
        cache.trim(&[0, 1]);
        assert_eq!(cache.len(), 2);
        // The next frame shows only page 1.
        cache.trim(&[1]);
        assert_eq!(cache.len(), 1);
        assert!(cache.get(1).is_some());
    }

    #[test]
    fn a_cached_page_is_not_rebuilt_and_clear_empties_the_cache() {
        let mut cache = SceneCache::new(4, 1000);
        fill(&mut cache, 7, 5);
        cache.ensure(7, || unreachable!("a cached page is not rebuilt"));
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
            cache.trim(&[page]);
            assert!(cache.len() <= 8);
            assert!(cache.bytes() <= 1 << 20);
        }
    }
}
