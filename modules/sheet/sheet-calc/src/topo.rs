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

//! Topological recalc ordering (spec §6.2). Kahn's algorithm over the **dirty
//! subgraph**: nodes are the dirty formula cells; edges run from a precedent
//! (a dependency that is itself dirty) to its dependent. We drain the
//! zero-in-degree frontier in a STABLE order (a [`BinaryHeap`] keyed by a
//! reversed [`CellRef`] so the smallest `CellRef` pops first) — so the emitted
//! order, and therefore every computed value, never depends on hash iteration
//! order. Determinism is a registry row
//! (`sheet.calc.recalc.order-independence`).
//!
//! Cells that still have in-degree > 0 after the drain are members of a
//! **cycle**: they are returned separately as the `cycle` set. Per the
//! `sheet.calc.circular` ruling, the engine stores `CellValue::Error(Ref)` for
//! those (there is no `#CIRCULAR!` wire code — frozen 8) AND reports them on
//! `RecalcResult.circular`.

use std::cmp::Reverse;
use std::collections::BinaryHeap;

use rustc_hash::{FxHashMap, FxHashSet};
use sheet_core::CellRef;

use crate::graph::{Candidates, DepGraph, RangeKey};

/// The result of ordering a dirty cut: the cells to evaluate in dependency
/// order, plus the cells that could not be ordered because they sit on a cycle.
pub struct TopoOrder {
    /// Cells in a valid evaluation order (every precedent before its
    /// dependent).
    pub order: Vec<CellRef>,
    /// Cells ON a cycle (a strongly connected group of two or more, or a
    /// cell that reads itself). Sorted.
    pub cycle: Vec<CellRef>,
    /// Cells DOWNSTREAM of a cycle but not on one, in dependency order: they
    /// are evaluated after the cycle members settle (from the members'
    /// stored values). Before 2026-10 they were filed as cycle members, so a
    /// full recalc (a reload) showed `#REF!` where an incremental edit showed
    /// the value computed from the cycle's result.
    pub after: Vec<CellRef>,
}

/// Order the dirty subgraph `dirty` using `graph`'s edges. Only edges WITHIN
/// `dirty` matter (a clean precedent already holds its fresh value).
pub fn order(dirty: &FxHashSet<CellRef>, graph: &DepGraph) -> TopoOrder {
    order_with(dirty, graph, &[])
}

/// [`order`] with further `(area, reader)` precedents the graph does not
/// hold: what a cell read through a reference built at calculation time
/// (`INDIRECT`, `OFFSET`; `crate::dynref`). A reader outside `dirty` is
/// ignored.
///
/// ## Size
///
/// A range precedent is ONE node of the ordering graph, not an edge per cell
/// in it: each dirty cell inside the box has one edge to the box, and the box
/// one edge to each dirty cell that reads it. A thousand formulas over the
/// same thousand recalculated cells are two thousand edges; an edge per
/// (precedent, reader) pair would be a million. The order is the same either
/// way: a box is passed through the moment its last cell is emitted, so a
/// reader becomes ready exactly when its last precedent cell is.
pub fn order_with(
    dirty: &FxHashSet<CellRef>,
    graph: &DepGraph,
    extra: &[(RangeKey, CellRef)],
) -> TopoOrder {
    // Dense node ids in CellRef order, so the stable "smallest CellRef
    // first" frontier is a heap of integers and the per-node state is a
    // Vec, not a hash map (2026-10: half of a 100 000-cell chain edit was
    // spent in this function's maps, sets and per-node clones).
    let mut cells: Vec<CellRef> = dirty.iter().copied().collect();
    cells.sort_unstable();
    let id: FxHashMap<CellRef, u32> = cells
        .iter()
        .enumerate()
        .map(|(i, c)| (*c, i as u32))
        .collect();
    let n = cells.len();

    // Nodes `0..n` are the cells; nodes from `n` on are the range boxes that
    // hold at least one dirty cell. Edges run precedent -> dependent.
    let candidates = Candidates::new(dirty);
    let mut edges: Vec<(u32, u32)> = Vec::new();
    // A box's node, or `None` for a box with no dirty cell inside (it orders
    // nothing).
    let mut boxes: FxHashMap<RangeKey, Option<u32>> = FxHashMap::default();
    let mut next = n as u32;
    let mut box_node = |k: &RangeKey, edges: &mut Vec<(u32, u32)>| -> Option<u32> {
        *boxes.entry(*k).or_insert_with(|| {
            let before = edges.len();
            candidates.inside(k, |p| {
                if let Some(&pi) = id.get(&p) {
                    edges.push((pi, next));
                }
            });
            (edges.len() > before).then(|| {
                next += 1;
                next - 1
            })
        })
    };
    for (ci, &cell) in cells.iter().enumerate() {
        // Direct cell edges: the id map is the membership test.
        for d in graph.cell_deps(cell) {
            if let Some(&pi) = id.get(d) {
                edges.push((pi, ci as u32));
            }
        }
        for k in graph.range_deps(cell) {
            if let Some(node) = box_node(k, &mut edges) {
                edges.push((node, ci as u32));
            }
        }
    }
    for (k, reader) in extra {
        if let Some(&ri) = id.get(reader) {
            if let Some(node) = box_node(k, &mut edges) {
                edges.push((node, ri));
            }
        }
    }
    edges.sort_unstable();
    edges.dedup();
    perf_count!(topo_edges, edges.len());
    let total = next as usize;

    // CSR adjacency: the dependents of node p are `adj[start[p]..start[p+1]]`,
    // already in id order (edges sorted by (p, dependent)).
    let mut start = vec![0u32; total + 1];
    let mut in_degree = vec![0u32; total];
    for &(p, d) in &edges {
        start[p as usize + 1] += 1;
        in_degree[d as usize] += 1;
    }
    for i in 0..total {
        start[i + 1] += start[i];
    }
    let adj: Vec<u32> = edges.iter().map(|&(_, d)| d).collect();
    let deps_of = |p: u32| &adj[start[p as usize] as usize..start[p as usize + 1] as usize];

    // Stable frontier: min-CellRef (= min id) pops first. Only cells wait in
    // it; a box whose last cell was emitted is passed through at once.
    let mut frontier: BinaryHeap<Reverse<u32>> = (0..n as u32)
        .filter(|&i| in_degree[i as usize] == 0)
        .map(Reverse)
        .collect();
    let mut order = Vec::with_capacity(n);
    // Cells emitted and boxes passed through.
    let mut done = vec![false; total];
    drain(&mut frontier, &mut in_degree, &mut done, n, &deps_of, |i| {
        order.push(cells[i as usize])
    });

    // Anything not emitted is on a cycle or downstream of one.
    if order.len() == n {
        return TopoOrder {
            order,
            cycle: Vec::new(),
            after: Vec::new(),
        };
    }
    let on_cycle = cycle_members(total, &done, &deps_of);

    // Order the downstream remainder with the cycle's CELLS taken as settled.
    // A box stays a node even when it lies on the cycle: a cell inside it
    // that is only downstream still has to come before the box's readers.
    let settled = |i: u32| done[i as usize] || ((i as usize) < n && on_cycle[i as usize]);
    let mut deg = vec![0u32; total];
    for &(p, d) in &edges {
        if !settled(p) && !settled(d) {
            deg[d as usize] += 1;
        }
    }
    let mut gone: Vec<bool> = (0..total as u32).map(settled).collect();
    let mut frontier: BinaryHeap<Reverse<u32>> = BinaryHeap::new();
    for i in 0..total as u32 {
        if gone[i as usize] || deg[i as usize] != 0 {
            continue;
        }
        if (i as usize) < n {
            frontier.push(Reverse(i));
        } else {
            // A box whose unsettled cells are all on the cycle.
            gone[i as usize] = true;
            for &d in deps_of(i) {
                if !gone[d as usize] {
                    deg[d as usize] -= 1;
                    if deg[d as usize] == 0 {
                        frontier.push(Reverse(d));
                    }
                }
            }
        }
    }
    let mut after = Vec::new();
    drain(&mut frontier, &mut deg, &mut gone, n, &deps_of, |i| {
        after.push(cells[i as usize])
    });
    let cycle: Vec<CellRef> = (0..n).filter(|&i| on_cycle[i]).map(|i| cells[i]).collect();
    TopoOrder {
        order,
        cycle,
        after,
    }
}

/// Kahn's drain: pop the smallest ready cell, `emit` it, and release its
/// dependents. A box (a node from `n` on) that becomes ready is passed
/// through at once, so its readers are released by the cell that completed
/// it. `gone` marks the nodes already out of the graph; their degrees are
/// not touched.
fn drain<'a>(
    frontier: &mut BinaryHeap<Reverse<u32>>,
    degree: &mut [u32],
    gone: &mut [bool],
    n: usize,
    deps_of: &impl Fn(u32) -> &'a [u32],
    mut emit: impl FnMut(u32),
) {
    while let Some(Reverse(i)) = frontier.pop() {
        emit(i);
        gone[i as usize] = true;
        for &d in deps_of(i) {
            if gone[d as usize] {
                continue;
            }
            degree[d as usize] -= 1;
            if degree[d as usize] != 0 {
                continue;
            }
            if (d as usize) < n {
                frontier.push(Reverse(d));
                continue;
            }
            gone[d as usize] = true;
            for &r in deps_of(d) {
                if gone[r as usize] {
                    continue;
                }
                degree[r as usize] -= 1;
                if degree[r as usize] == 0 {
                    frontier.push(Reverse(r));
                }
            }
        }
    }
}

/// The nodes that lie ON a cycle among those not `done`: members of a
/// strongly connected component of two or more, or with an edge to
/// themselves (Tarjan, iterative so a long chain cannot overflow the stack).
/// A box is a node like a cell here; a cell that reads a box holding itself
/// is a component of two.
fn cycle_members<'a>(
    total: usize,
    done: &[bool],
    deps_of: &impl Fn(u32) -> &'a [u32],
) -> Vec<bool> {
    const UNSEEN: u32 = u32::MAX;
    let mut index = vec![UNSEEN; total];
    let mut low = vec![0u32; total];
    let mut on_stack = vec![false; total];
    let mut stack: Vec<u32> = Vec::new();
    let mut out = vec![false; total];
    let mut next = 0u32;
    for root in 0..total as u32 {
        if done[root as usize] || index[root as usize] != UNSEEN {
            continue;
        }
        // (node, position of its next successor)
        let mut work: Vec<(u32, usize)> = vec![(root, 0)];
        index[root as usize] = next;
        low[root as usize] = next;
        next += 1;
        stack.push(root);
        on_stack[root as usize] = true;
        while let Some((v, i)) = work.last_mut() {
            let v = *v;
            let succ = deps_of(v);
            if *i < succ.len() {
                let w = succ[*i];
                *i += 1;
                if done[w as usize] {
                    continue;
                }
                if index[w as usize] == UNSEEN {
                    index[w as usize] = next;
                    low[w as usize] = next;
                    next += 1;
                    stack.push(w);
                    on_stack[w as usize] = true;
                    work.push((w, 0));
                } else if on_stack[w as usize] {
                    low[v as usize] = low[v as usize].min(index[w as usize]);
                }
                continue;
            }
            work.pop();
            if let Some((parent, _)) = work.last() {
                low[*parent as usize] = low[*parent as usize].min(low[v as usize]);
            }
            if low[v as usize] == index[v as usize] {
                let from = stack
                    .iter()
                    .rposition(|&w| w == v)
                    .expect("the root of a component is on the stack");
                let self_loop = stack.len() - from == 1 && succ.contains(&v);
                let cyclic = stack.len() - from > 1 || self_loop;
                for w in stack.drain(from..) {
                    on_stack[w as usize] = false;
                    out[w as usize] = cyclic;
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use sheet_core::{RangeRef, SheetModel};
    use sheet_parser::RefSet;

    fn cr(row: u32, col: u32) -> CellRef {
        CellRef {
            sheet: 0,
            row,
            col,
            row_abs: false,
            col_abs: false,
        }
    }

    fn refs(cells: &[CellRef]) -> RefSet {
        RefSet {
            cells: cells.to_vec(),
            ..Default::default()
        }
    }

    fn dirty_of(cells: &[CellRef]) -> FxHashSet<CellRef> {
        cells.iter().copied().collect()
    }

    #[test]
    fn chain_orders_precedent_first() {
        let m = SheetModel::new();
        let mut g = DepGraph::new();
        // B1=A1 ; C1=B1 ; D1=C1.
        g.register(cr(0, 1), &refs(&[cr(0, 0)]), &m);
        g.register(cr(0, 2), &refs(&[cr(0, 1)]), &m);
        g.register(cr(0, 3), &refs(&[cr(0, 2)]), &m);
        let dirty = dirty_of(&[cr(0, 1), cr(0, 2), cr(0, 3)]);
        let to = order(&dirty, &g);
        assert!(to.cycle.is_empty());
        assert_eq!(to.order, vec![cr(0, 1), cr(0, 2), cr(0, 3)]);
    }

    #[test]
    fn cycle_detected() {
        let m = SheetModel::new();
        let mut g = DepGraph::new();
        // A1=B1 ; B1=A1  (a 2-cycle).
        g.register(cr(0, 0), &refs(&[cr(0, 1)]), &m);
        g.register(cr(0, 1), &refs(&[cr(0, 0)]), &m);
        let dirty = dirty_of(&[cr(0, 0), cr(0, 1)]);
        let to = order(&dirty, &g);
        assert!(to.order.is_empty());
        assert_eq!(to.cycle, vec![cr(0, 0), cr(0, 1)]);
    }

    #[test]
    fn stable_order_for_independent_nodes() {
        let m = SheetModel::new();
        let mut g = DepGraph::new();
        // Three independent formulas all reading A1.
        g.register(cr(0, 1), &refs(&[cr(0, 0)]), &m);
        g.register(cr(0, 2), &refs(&[cr(0, 0)]), &m);
        g.register(cr(0, 3), &refs(&[cr(0, 0)]), &m);
        let dirty = dirty_of(&[cr(0, 3), cr(0, 1), cr(0, 2)]);
        let to = order(&dirty, &g);
        // Stable: emitted by ascending CellRef.
        assert_eq!(to.order, vec![cr(0, 1), cr(0, 2), cr(0, 3)]);
    }

    #[test]
    fn range_precedent_inside_box_orders_first() {
        let m = SheetModel::new();
        let mut g = DepGraph::new();
        // B1 = SUM(A1:A3) ; A2 = 1 (a formula inside the box).
        let range = RangeRef {
            start: cr(0, 0),
            end: cr(2, 0),
        };
        g.register(
            cr(0, 1),
            &RefSet {
                ranges: vec![range.normalized()],
                ..Default::default()
            },
            &m,
        );
        // A2 is a formula precedent inside the range box.
        g.register(cr(1, 0), &refs(&[cr(5, 5)]), &m);
        let dirty = dirty_of(&[cr(0, 1), cr(1, 0)]);
        let to = order(&dirty, &g);
        assert!(to.cycle.is_empty());
        // A2 (inside the box) must be ordered before B1 (reads the box).
        let pos_a2 = to.order.iter().position(|&c| c == cr(1, 0)).unwrap();
        let pos_b1 = to.order.iter().position(|&c| c == cr(0, 1)).unwrap();
        assert!(pos_a2 < pos_b1);
    }
}
