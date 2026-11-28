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

//! References built at calculation time, watched while a pass runs.
//!
//! `INDIRECT` and `OFFSET` read cells the dependency graph has no edge for:
//! the address is a value, known only once the formula runs. The pass order
//! ([`crate::topo`]) therefore cannot put such a reader after the cells it
//! reads, and a reader that sorts before its target would see the target's
//! value from before the recalculation.
//!
//! The engine does not guess the target. It watches: while a pass evaluates
//! its cells in order, every area such a call resolves to is checked against
//! the cells of the pass that are still waiting. A reader that read a waiting
//! cell is reported ([`take_late`]) with the area it read; the engine marks it
//! dirty again and the next pass of the same recalculation orders it after
//! that area (`topo::order_with`). A chain of such readers settles in one
//! further pass, since each link's edge is known by then.
//!
//! The state is thread-local, as the evaluator's other pass-wide state is
//! (`accel`): the evaluator is a tree of pure functions over the model and
//! has no handle on the engine.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::Rc;

use sheet_core::{CellRef, RangeRef, SheetId};

use crate::graph::RangeKey;

/// Which of a pass's lists is being evaluated.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Phase {
    /// `TopoOrder::order`: the cycle members and the cells after them wait.
    Order,
    /// `TopoOrder::after`: the cycle has settled.
    After,
}

struct Watch {
    order: Rc<Vec<CellRef>>,
    cycle: Rc<Vec<CellRef>>,
    after: Rc<Vec<CellRef>>,
    phase: Phase,
    /// The position of `reader` in the list of `phase`.
    index: usize,
    /// The cell being evaluated in order, if one is.
    reader: Option<CellRef>,
    /// The cells of the pass still waiting, `(sheet, col, row)` so a box
    /// column is one range. Built by the first resolved area: a pass with no
    /// such call never pays for it.
    waiting: Option<BTreeSet<(SheetId, u32, u32)>>,
    /// The areas that held a waiting cell, each with its reader.
    late: Vec<(RangeKey, CellRef)>,
}

thread_local! {
    static WATCH: RefCell<Option<Watch>> = const { RefCell::new(None) };
}

/// Ends the watch when the pass does (also on a panic).
pub(crate) struct Scope;

impl Drop for Scope {
    fn drop(&mut self) {
        WATCH.with(|w| *w.borrow_mut() = None);
    }
}

/// Watch one pass over its ordered lists.
pub(crate) fn begin(
    order: Rc<Vec<CellRef>>,
    cycle: Rc<Vec<CellRef>>,
    after: Rc<Vec<CellRef>>,
) -> Scope {
    WATCH.with(|w| {
        *w.borrow_mut() = Some(Watch {
            order,
            cycle,
            after,
            phase: Phase::Order,
            index: 0,
            reader: None,
            waiting: None,
            late: Vec::new(),
        })
    });
    Scope
}

fn key(c: CellRef) -> (SheetId, u32, u32) {
    (c.sheet, c.col, c.row)
}

/// The cell at `index` of the list of `phase` is about to be evaluated.
pub(crate) fn enter(phase: Phase, index: usize, reader: CellRef) {
    WATCH.with(|w| {
        if let Some(w) = w.borrow_mut().as_mut() {
            if w.phase != phase {
                // The cycle settled between the two lists.
                if let Some(waiting) = w.waiting.as_mut() {
                    for c in w.cycle.iter() {
                        waiting.remove(&key(*c));
                    }
                }
            }
            w.phase = phase;
            w.index = index;
            w.reader = Some(reader);
            if let Some(waiting) = w.waiting.as_mut() {
                waiting.remove(&key(reader));
            }
        }
    });
}

/// No cell is being evaluated in order (the cycle members are iterated, or
/// the pass is between its lists).
pub(crate) fn leave() {
    WATCH.with(|w| {
        if let Some(w) = w.borrow_mut().as_mut() {
            w.reader = None;
        }
    });
}

/// A calculation-time reference resolved to `area`. Called by the evaluator
/// for every `INDIRECT` and `OFFSET` target; a no-op outside a watched pass.
pub(crate) fn resolved(area: RangeRef) {
    WATCH.with(|w| {
        let mut w = w.borrow_mut();
        let Some(w) = w.as_mut() else { return };
        let Some(reader) = w.reader else { return };
        let (phase, index) = (w.phase, w.index);
        let (order, cycle, after) = (&w.order, &w.cycle, &w.after);
        let waiting = w.waiting.get_or_insert_with(|| {
            let mut set = BTreeSet::new();
            if phase == Phase::Order {
                set.extend(order[index + 1..].iter().map(|c| key(*c)));
                set.extend(cycle.iter().map(|c| key(*c)));
                set.extend(after.iter().map(|c| key(*c)));
            } else {
                set.extend(after[index + 1..].iter().map(|c| key(*c)));
            }
            set
        });
        let k = RangeKey::from_range(area);
        let cols = u64::from(k.col1 - k.col0) + 1;
        let hit = if cols > waiting.len() as u64 {
            waiting
                .iter()
                .any(|&(sheet, col, row)| k.contains(sheet, row, col))
        } else {
            (k.col0..=k.col1).any(|col| {
                waiting
                    .range((k.sheet, col, k.row0)..=(k.sheet, col, k.row1))
                    .next()
                    .is_some()
            })
        };
        if hit && w.late.last() != Some(&(k, reader)) {
            w.late.push((k, reader));
        }
    });
}

/// The readers that read a waiting cell since the watch began (or since the
/// last call), each with the area it read.
pub(crate) fn take_late() -> Vec<(RangeKey, CellRef)> {
    WATCH.with(|w| {
        w.borrow_mut()
            .as_mut()
            .map(|w| std::mem::take(&mut w.late))
            .unwrap_or_default()
    })
}
