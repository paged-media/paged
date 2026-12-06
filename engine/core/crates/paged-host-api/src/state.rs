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

//! Session state kept on a host for the code that runs scripts on it.

use std::any::{Any, TypeId};
use std::collections::BTreeMap;

/// State that lives as long as the host's session, one value per type: an
/// adapter keeps its preferences and id maps under a type of its own, so
/// the host carries them from one run to the next without knowing what
/// they are, and two adapters never see each other's.
#[derive(Default)]
pub struct HostState {
    slots: BTreeMap<TypeId, Box<dyn Any>>,
}

impl HostState {
    /// The value of type `T`, made with `Default` the first time.
    pub fn get_or_default<T: Any + Default>(&mut self) -> &mut T {
        self.slots
            .entry(TypeId::of::<T>())
            .or_insert_with(|| Box::new(T::default()))
            .downcast_mut::<T>()
            .expect("the slot of a type holds that type")
    }

    /// The value of type `T`, if one was stored.
    pub fn get<T: Any>(&self) -> Option<&T> {
        self.slots.get(&TypeId::of::<T>())?.downcast_ref::<T>()
    }

    /// Store `value`, answering the one it replaces.
    pub fn insert<T: Any>(&mut self, value: T) -> Option<T> {
        self.slots
            .insert(TypeId::of::<T>(), Box::new(value))
            .and_then(|old| old.downcast::<T>().ok())
            .map(|old| *old)
    }

    /// Take the value of type `T` out.
    pub fn remove<T: Any>(&mut self) -> Option<T> {
        self.slots
            .remove(&TypeId::of::<T>())
            .and_then(|old| old.downcast::<T>().ok())
            .map(|old| *old)
    }

    /// Forget everything (a session that ends).
    pub fn clear(&mut self) {
        self.slots.clear();
    }
}

impl std::fmt::Debug for HostState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HostState")
            .field("slots", &self.slots.len())
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default, Debug, PartialEq)]
    struct Prefs {
        units: u32,
    }

    #[test]
    fn each_type_has_its_own_slot() {
        let mut state = HostState::default();
        state.get_or_default::<Prefs>().units = 7;
        assert_eq!(state.get::<Prefs>(), Some(&Prefs { units: 7 }));
        assert_eq!(state.get::<u32>(), None);
        assert_eq!(state.insert(5u32), None);
        assert_eq!(state.insert(6u32), Some(5));
        assert_eq!(state.remove::<Prefs>(), Some(Prefs { units: 7 }));
        state.clear();
        assert_eq!(state.get::<u32>(), None);
    }
}
