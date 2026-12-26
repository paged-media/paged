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

//! How deep page items may stand inside each other, and that they stand
//! inside each other as a tree.
//!
//! Every walk over a spread's items follows `Group::members` and
//! `Spread::nested_children` down. A file can nest them without end, or
//! (a native part) let two of them hold each other, and such a walk would
//! exhaust the stack. Both readers hand what they read to
//! [`Spread::limit_nesting`], so no walk needs a guard of its own.

use std::collections::{HashSet, VecDeque};

use crate::{FrameRef, Spread};

/// The deepest a page item stands inside groups and containers. Artwork
/// from an application stays in single digits.
pub const MAX_ITEM_DEPTH: usize = 32;

/// What holds items: a group, or an item others are pasted into.
#[derive(Clone)]
enum Holder {
    Group(usize),
    Container(String),
}

impl Spread {
    /// Make the items a tree at most [`MAX_ITEM_DEPTH`] deep: a group or
    /// container met a second time goes where it was met again, and what stands deeper joins the deepest holder
    /// allowed, in its paint order. Item transforms are spread space, so
    /// a moved item keeps its place.
    pub fn limit_nesting(&mut self) {
        if self.groups.is_empty() && self.nested_children.is_empty() {
            return;
        }
        let roots = self.holder_roots();
        let mut groups = HashSet::new();
        let mut containers = HashSet::new();
        for root in roots {
            let fresh = match &root {
                Holder::Group(g) => groups.insert(*g),
                Holder::Container(id) => containers.insert(id.clone()),
            };
            if !fresh {
                continue;
            }
            let mut work = vec![(root, 1)];
            while let Some((holder, depth)) = work.pop() {
                let deepest = depth >= MAX_ITEM_DEPTH;
                let mut queue: VecDeque<FrameRef> = self.take_children(&holder).into();
                let mut kept = Vec::with_capacity(queue.len());
                while let Some(child) = queue.pop_front() {
                    let inner = match child {
                        FrameRef::Group(g) => {
                            if g >= self.groups.len() || !groups.insert(g) {
                                continue;
                            }
                            Holder::Group(g)
                        }
                        leaf => {
                            let id = self.item_id(leaf);
                            if id.is_some_and(|id| containers.contains(id)) {
                                continue;
                            }
                            kept.push(leaf);
                            let Some(id) = self.container_id(leaf) else {
                                continue;
                            };
                            containers.insert(id.clone());
                            Holder::Container(id)
                        }
                    };
                    if deepest {
                        for item in self.take_children(&inner).into_iter().rev() {
                            queue.push_front(item);
                        }
                        continue;
                    }
                    if let Holder::Group(_) = inner {
                        kept.push(child);
                    }
                    work.push((inner, depth + 1));
                }
                match holder {
                    Holder::Group(g) => {
                        if let Some(group) = self.groups.get_mut(g) {
                            group.members = kept;
                        }
                    }
                    Holder::Container(id) => {
                        if !kept.is_empty() {
                            self.nested_children.insert(id, kept);
                        }
                    }
                }
            }
        }
    }

    /// Where the walks start: the items of the z-order, then the holders
    /// nothing holds (a mask's artwork), then any other, which only a ring
    /// leaves.
    fn holder_roots(&self) -> Vec<Holder> {
        let mut held_groups = HashSet::new();
        let mut held_items = HashSet::new();
        let lists = self
            .groups
            .iter()
            .map(|g| &g.members)
            .chain(self.nested_children.values());
        for &item in lists.flatten() {
            match item {
                FrameRef::Group(g) => {
                    held_groups.insert(g);
                }
                leaf => held_items.extend(self.container_id(leaf)),
            }
        }
        let mut roots: Vec<Holder> = self
            .frames_in_order
            .iter()
            .filter_map(|&item| match item {
                FrameRef::Group(g) => Some(Holder::Group(g)),
                leaf => self.container_id(leaf).map(Holder::Container),
            })
            .collect();
        let mut containers: Vec<&String> = self.nested_children.keys().collect();
        containers.sort();
        for free in [true, false] {
            roots.extend(
                (0..self.groups.len())
                    .filter(|g| held_groups.contains(g) != free)
                    .map(Holder::Group),
            );
            roots.extend(
                containers
                    .iter()
                    .filter(|id| held_items.contains(id.as_str()) != free)
                    .map(|id| Holder::Container((*id).clone())),
            );
        }
        roots
    }

    fn take_children(&mut self, holder: &Holder) -> Vec<FrameRef> {
        match holder {
            Holder::Group(g) => self
                .groups
                .get_mut(*g)
                .map(|g| std::mem::take(&mut g.members))
                .unwrap_or_default(),
            Holder::Container(id) => self.nested_children.remove(id).unwrap_or_default(),
        }
    }

    /// The id of an item others are pasted into.
    fn container_id(&self, item: FrameRef) -> Option<String> {
        let id = self.item_id(item)?;
        self.nested_children
            .contains_key(id)
            .then(|| id.to_string())
    }

    /// The id of an item that can hold others.
    fn item_id(&self, item: FrameRef) -> Option<&str> {
        match item {
            FrameRef::TextFrame(i) => self.text_frames.get(i)?.self_id.as_deref(),
            FrameRef::Rectangle(i) => self.rectangles.get(i)?.self_id.as_deref(),
            FrameRef::Oval(i) => self.ovals.get(i)?.self_id.as_deref(),
            FrameRef::Polygon(i) => self.polygons.get(i)?.self_id.as_deref(),
            FrameRef::GraphicLine(_) | FrameRef::Group(_) | FrameRef::Instance(_) => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Bounds, Group, Rectangle};

    fn spread(rectangles: usize) -> Spread {
        Spread {
            rectangles: (0..rectangles)
                .map(|i| Rectangle::new(format!("r{i}"), Bounds::ZERO))
                .collect(),
            ..Spread::default()
        }
    }

    fn group(members: Vec<FrameRef>) -> Group {
        Group {
            members,
            ..Group::default()
        }
    }

    /// The deepest item under `item`, counting holders. Panics past the
    /// number a tree of these spreads can reach.
    fn depth(s: &Spread, item: FrameRef, at: usize) -> usize {
        assert!(at < 1_000, "not a tree");
        let children = match item {
            FrameRef::Group(g) => Some(&s.groups[g].members),
            leaf => s
                .container_id(leaf)
                .and_then(|id| s.nested_children.get(&id)),
        };
        children
            .into_iter()
            .flatten()
            .map(|&c| depth(s, c, at + 1))
            .max()
            .unwrap_or(at)
    }

    #[test]
    fn a_shallow_tree_is_left_as_it_is() {
        use FrameRef::{Group as G, Rectangle as R};
        let mut s = spread(4);
        // Inner groups come first, as the reader lists them; group 2 is a
        // mask's artwork, which nothing holds.
        s.groups = vec![
            group(vec![R(0)]),
            group(vec![G(0), R(1)]),
            group(vec![R(3)]),
        ];
        s.nested_children.insert("r1".into(), vec![R(2)]);
        s.frames_in_order = vec![G(1)];
        s.limit_nesting();
        assert_eq!(s.groups[0].members, [R(0)]);
        assert_eq!(s.groups[1].members, [G(0), R(1)]);
        assert_eq!(s.groups[2].members, [R(3)]);
        assert_eq!(s.nested_children["r1"], [R(2)]);
    }

    #[test]
    fn a_container_in_itself_and_a_ring_of_two_end() {
        use FrameRef::Rectangle as R;
        let mut s = spread(4);
        s.nested_children.insert("r0".into(), vec![R(0), R(3)]);
        s.nested_children.insert("r1".into(), vec![R(2)]);
        s.nested_children.insert("r2".into(), vec![R(1)]);
        s.frames_in_order = vec![R(0)];
        s.limit_nesting();
        assert_eq!(s.nested_children["r0"], [R(3)]);
        assert_eq!(depth(&s, R(0), 0), 1);
        assert_eq!(depth(&s, R(1), 0), 1);
    }

    #[test]
    fn what_stands_too_deep_joins_the_deepest_holder_in_order() {
        use FrameRef::{Group as G, Rectangle as R};
        let n = MAX_ITEM_DEPTH * 3;
        let mut s = spread(n);
        // Group i holds rectangle i, then group i + 1.
        s.groups = (0..n)
            .map(|i| {
                let mut members = vec![R(i)];
                members.extend((i + 1 < n).then_some(G(i + 1)));
                group(members)
            })
            .collect();
        s.frames_in_order = vec![G(0)];
        s.limit_nesting();
        assert_eq!(depth(&s, G(0), 0), MAX_ITEM_DEPTH);
        let last = &s.groups[MAX_ITEM_DEPTH - 1].members;
        let all: Vec<FrameRef> = (MAX_ITEM_DEPTH - 1..n).map(R).collect();
        assert_eq!(*last, all);
    }
}
