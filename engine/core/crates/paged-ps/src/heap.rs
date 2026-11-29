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

//! The dictionaries and arrays an interpretation makes, emptied when it
//! ends.
//!
//! PostScript builds reference cycles as a matter of course: `systemdict`
//! holds itself (and `userdict`, which a program fills), and a program
//! writes `/d 1 dict def d /self d put` or `[0] dup dup 0 exch put` at
//! will, then may drop its last name for it. Reference counting frees no
//! cycle, so every interpretation would leave its dictionaries behind: in
//! the browser, memory that grows with every EPS placed.
//!
//! So each dictionary and array made while a [`Scope`] is open is noted
//! here by a weak handle, and when the scope closes (the interpretation
//! ended: a result, an error and a limit alike) every one still alive is
//! emptied. That breaks every cycle: dictionaries and arrays are the only
//! objects that hold arbitrary objects, so every cycle runs through one.
//! All of them are held while they are emptied, so freeing a long chain
//! (an array in an array, a million deep) does not recurse. Handles of
//! objects already freed are dropped as the list grows, so it stays near
//! the number of live objects.
//!
//! The list is per thread: an interpretation runs on one. Scopes nest:
//! what is noted belongs to the innermost open scope, and a scope that
//! closes out of order empties only its own. Nothing is noted while no
//! scope is open.

use std::cell::RefCell;
use std::rc::{Rc, Weak};

use crate::object::{DictInner, Obj};

type Dict = RefCell<DictInner>;
type Array = RefCell<Vec<Obj>>;

/// The handles a list holds before its first prune.
const PRUNE_FROM: usize = 4096;

struct Heap {
    /// The open scopes, innermost last: each one's id and where its
    /// handles start.
    scopes: Vec<(u64, usize, usize)>,
    next_scope: u64,
    dicts: Vec<Weak<Dict>>,
    arrays: Vec<Weak<Array>>,
    /// Drop dead handles when the lists hold this many.
    prune_at: usize,
}

thread_local! {
    static HEAP: RefCell<Heap> = const {
        RefCell::new(Heap {
            scopes: Vec::new(),
            next_scope: 0,
            dicts: Vec::new(),
            arrays: Vec::new(),
            prune_at: PRUNE_FROM,
        })
    };
}

/// Keep the live handles of `v[from..]`, in any order.
fn retain_live<T>(v: &mut Vec<Weak<T>>, from: usize) {
    let mut keep = from;
    for i in from..v.len() {
        if v[i].strong_count() > 0 {
            v.swap(keep, i);
            keep += 1;
        }
    }
    v.truncate(keep);
}

impl Heap {
    fn len(&self) -> usize {
        self.dicts.len() + self.arrays.len()
    }

    /// The innermost scope's handles are pruned when the lists have grown
    /// to twice what the last prune left.
    fn noted(&mut self) {
        if self.len() < self.prune_at {
            return;
        }
        if let Some(&(_, d, a)) = self.scopes.last() {
            retain_live(&mut self.dicts, d);
            retain_live(&mut self.arrays, a);
        }
        self.prune_at = (2 * self.len()).max(PRUNE_FROM);
    }
}

fn with_heap(f: impl FnOnce(&mut Heap)) {
    let _ = HEAP.try_with(|h| {
        if let Ok(mut h) = h.try_borrow_mut() {
            f(&mut h);
        }
    });
}

/// Note a new dictionary.
pub fn note_dict(d: &Rc<Dict>) {
    with_heap(|h| {
        if !h.scopes.is_empty() {
            h.dicts.push(Rc::downgrade(d));
            h.noted();
        }
    });
}

/// Note a new array's storage.
pub fn note_array(a: &Rc<Array>) {
    with_heap(|h| {
        if !h.scopes.is_empty() {
            h.arrays.push(Rc::downgrade(a));
            h.noted();
        }
    });
}

/// An interpretation's lifetime: what it makes is emptied when this is
/// dropped. The interpreter holds one (`Interp::new` opens it before it
/// makes `systemdict`).
pub struct Scope(Option<u64>);

impl Scope {
    pub fn open() -> Scope {
        let mut id = None;
        with_heap(|h| {
            h.next_scope += 1;
            id = Some(h.next_scope);
            let at = (h.next_scope, h.dicts.len(), h.arrays.len());
            h.scopes.push(at);
        });
        Scope(id)
    }
}

impl Drop for Scope {
    fn drop(&mut self) {
        let mut taken = None;
        with_heap(|h| {
            let Some(k) = h.scopes.iter().position(|s| Some(s.0) == self.0) else {
                return;
            };
            let (_, d, a) = h.scopes.remove(k);
            let (d_end, a_end) = h
                .scopes
                .get(k)
                .map_or((h.dicts.len(), h.arrays.len()), |s| (s.1, s.2));
            taken = Some((
                h.dicts.drain(d..d_end).collect::<Vec<_>>(),
                h.arrays.drain(a..a_end).collect::<Vec<_>>(),
            ));
            for s in &mut h.scopes[k..] {
                s.1 -= d_end - d;
                s.2 -= a_end - a;
            }
            h.prune_at = (2 * h.len()).max(PRUNE_FROM);
        });
        let Some((dicts, arrays)) = taken else {
            return;
        };
        #[cfg(test)]
        tests::closed(&dicts, &arrays);
        let dicts: Vec<Rc<Dict>> = dicts.iter().filter_map(Weak::upgrade).collect();
        let arrays: Vec<Rc<Array>> = arrays.iter().filter_map(Weak::upgrade).collect();
        for d in &dicts {
            let map = d.try_borrow_mut().map(|mut d| std::mem::take(&mut d.map));
            drop(map);
        }
        for a in &arrays {
            let items = a.try_borrow_mut().map(|mut a| std::mem::take(&mut *a));
            drop(items);
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::{interpret, Error, LimitKind, Limits, Options};
    use std::cell::RefCell;

    type Closed = (Vec<Weak<Dict>>, Vec<Weak<Array>>);

    thread_local! {
        /// The handles of the scopes closed on this thread.
        static CLOSED: RefCell<Vec<Closed>> = const { RefCell::new(Vec::new()) };
    }

    pub(super) fn closed(dicts: &[Weak<Dict>], arrays: &[Weak<Array>]) {
        CLOSED.with(|c| c.borrow_mut().push((dicts.to_vec(), arrays.to_vec())));
    }

    /// Run `body` as an EPS `times` times; after each run, nothing it made
    /// is alive and the list of handles is empty again. Returns the
    /// dictionaries and arrays one run made.
    fn nothing_survives(body: &str, limits: &Limits, times: usize) -> (usize, usize) {
        let eps = format!("%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 100 100\n{body}\n%%EOF\n");
        let options = Options {
            limits: limits.clone(),
            fonts: None,
        };
        let mut made = (0, 0);
        for run in 0..times {
            CLOSED.with(|c| c.borrow_mut().clear());
            let _ = interpret(eps.as_bytes(), &options);
            let (dicts, arrays) = CLOSED
                .with(|c| c.borrow_mut().pop())
                .expect("a scope closed");
            let alive = dicts.iter().filter(|d| d.strong_count() > 0).count()
                + arrays.iter().filter(|a| a.strong_count() > 0).count();
            assert_eq!(alive, 0, "run {run} of {body:?} left {alive} objects alive");
            HEAP.with(|h| {
                let h = h.borrow();
                assert!(h.scopes.is_empty() && h.dicts.is_empty() && h.arrays.is_empty());
            });
            made = (dicts.len(), arrays.len());
        }
        made
    }

    #[test]
    fn an_interpretation_frees_its_cycles() {
        let limits = Limits::default();
        // `systemdict` holds itself: every run made a cycle.
        let (dicts, _) = nothing_survives("", &limits, 20);
        assert!(dicts >= 6, "{dicts}");
        // Cycles a program makes, named and dropped.
        for body in [
            "/d 1 dict def d /self d put",
            "1 dict dup dup /self exch put pop",
            "/a 1 array def a 0 a put",
            "[0] dup dup 0 exch put pop",
            "/d 2 dict def /a [d] def d /a a put",
            "/g gstate def currentfont /g g put",
            "[ null ] cvx dup /ASCIIHexDecode filter pop pop",
            // A cycle through a procedure and the filter that reads it.
            "/p [ null ] cvx def p 0 p /ASCIIHexDecode filter put",
            // Through a graphics state: its colour space's tint transform.
            "/t { pop 0 } def [/Separation /Spot /DeviceGray /t load] setcolorspace \
             /t load 0 gstate put",
            // A chain a hundred thousand deep, named and on the operand
            // stack: freed without recursion.
            "null 1 1 100000 { pop 1 array dup 0 4 -1 roll put } for /chain exch def",
            "null 1 1 100000 { pop 1 array dup 0 4 -1 roll put } for",
        ] {
            nothing_survives(body, &limits, 5);
        }
    }

    /// The fuzzer's finding (`fuzz/regressions/postscript-leak-loop.eps`):
    /// a run stopped by a limit leaked `systemdict`'s cycle like any other.
    #[test]
    fn a_run_stopped_by_a_limit_frees_its_cycles() {
        let limits = Limits {
            max_operations: 200_000,
            ..Limits::default()
        };
        let eps = b"%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 100 100\n{ } loop\n%%EOF\n";
        let options = Options {
            limits: limits.clone(),
            fonts: None,
        };
        assert_eq!(
            interpret(eps, &options),
            Err(Error::Limit(LimitKind::Operations))
        );
        nothing_survives("{ } loop", &limits, 3);
        nothing_survives("/d 1 dict def d /d d put { } loop", &limits, 3);
        nothing_survives("/d 1 dict def d /d d put undefinedname", &limits, 3);
    }

    #[test]
    fn a_scope_closed_out_of_order_empties_only_its_own() {
        use crate::object::{Obj, PsArray};
        let outer = Scope::open();
        let a = PsArray::new(vec![Obj::int(1)]);
        let inner = Scope::open();
        let b = PsArray::new(vec![Obj::int(2)]);
        drop(outer);
        assert_eq!((a.buf.borrow().len(), b.buf.borrow().len()), (0, 1));
        let c = PsArray::new(vec![Obj::int(3)]);
        drop(inner);
        assert_eq!((b.buf.borrow().len(), c.buf.borrow().len()), (0, 0));
        HEAP.with(|h| assert!(h.borrow().scopes.is_empty()));
    }

    /// Dead handles are dropped as the list grows, so a long run that
    /// makes and drops arrays holds about as many handles as live arrays.
    #[test]
    fn dead_handles_are_pruned() {
        let _scope = Scope::open();
        let keep: Vec<Rc<Array>> = (0..10)
            .map(|_| {
                let a = Rc::new(RefCell::new(Vec::new()));
                note_array(&a);
                a
            })
            .collect();
        for _ in 0..100_000 {
            note_array(&Rc::new(RefCell::new(Vec::new())));
        }
        let held = HEAP.with(|h| h.borrow().arrays.len());
        assert!(
            held < 2 * PRUNE_FROM,
            "{held} handles for {} arrays",
            keep.len()
        );
        let live = HEAP.with(|h| {
            h.borrow()
                .arrays
                .iter()
                .filter(|a| a.strong_count() > 0)
                .count()
        });
        assert_eq!(live, keep.len());
    }
}
