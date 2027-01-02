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

//! What a cache of frames lets go: a little each frame, so that no frame
//! pays for the ones before it.

use std::collections::VecDeque;

/// Goes round the keys a cache holds, a few at a time.
pub struct Sweep<K> {
    round: VecDeque<K>,
}

impl<K> Default for Sweep<K> {
    fn default() -> Self {
        Self {
            round: VecDeque::new(),
        }
    }
}

impl<K> Sweep<K> {
    /// The cache holds `key` now, which it did not before.
    pub fn added(&mut self, key: K) {
        self.round.push_back(key);
    }

    /// Ends a frame that used `used` entries: asks `keep` about the next
    /// few keys and forgets those it drops. Twice as many as were used: a
    /// cache then holds at most twice what its frames used while an entry
    /// may stay.
    pub fn turn(&mut self, used: usize, mut keep: impl FnMut(&K) -> bool) {
        for _ in 0..(2 * used + 64).min(self.round.len()) {
            let Some(key) = self.round.pop_front() else {
                return;
            };
            if keep(&key) {
                self.round.push_back(key);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    /// A frame of 1,000 entries never seen before, 200 times: the cache
    /// stays at twice what ten frames used, and no frame drops more than
    /// twice what it brought.
    #[test]
    fn the_cache_stays_small_and_no_frame_drops_much() {
        let (mut held, mut sweep) = (HashMap::new(), Sweep::default());
        for frame in 0..200u32 {
            for i in 0..1000u32 {
                held.insert((frame, i), frame);
                sweep.added((frame, i));
            }
            let before = held.len();
            sweep.turn(1000, |key| {
                let keep = frame - held[key] < 10;
                if !keep {
                    held.remove(key);
                }
                keep
            });
            assert!(before - held.len() <= 2064);
            assert!(held.len() <= 21_000, "{} held", held.len());
        }
    }
}
