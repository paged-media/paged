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

//! What a scrub over open paths joins: a path's two ends, the gap between two
//! paths, or two paths trimmed where they cross.

use crate::locate::{
    between, crossings, line_distance, line_length, nearest_on_line, place_among, samples, Place,
};
use crate::path::{dist, reversed_run, sub, Node, Table, P};

const SAMPLES: usize = 48;

#[derive(Clone, Debug, PartialEq)]
pub enum Join {
    /// Both ends of one path.
    Close { path: usize },
    /// `a` and `b` in one path: a straight segment over the gap between
    /// them, or both trimmed to where they cross.
    Two { a: usize, b: usize, path: Table },
}

struct End {
    path: usize,
    last: bool,
    along: f64,
}

/// What `scrub` joins of `paths`, each one open run.
pub fn join(paths: &[Vec<Node>], scrub: &[P], tolerance: f64) -> Option<Join> {
    let mut ends: Vec<End> = Vec::new();
    for (path, run) in paths.iter().enumerate() {
        if run.len() < 2 {
            continue;
        }
        for (last, node) in [(false, &run[0]), (true, &run[run.len() - 1])] {
            let (_, far, along) = nearest_on_line(node.anchor, scrub)?;
            if far <= tolerance {
                ends.push(End { path, last, along });
            }
        }
    }
    ends.sort_by(|x, y| x.along.total_cmp(&y.along));
    if ends.len() >= 2 {
        let first = &ends[0];
        let Some(other) = ends.iter().find(|e| e.path != first.path) else {
            return Some(Join::Close { path: first.path });
        };
        let mut run = paths[first.path].clone();
        let b = &paths[other.path];
        let joint = Node::corner(if other.last { b[b.len() - 1] } else { b[0] }.anchor);
        if first.last {
            if let Some(end) = run.last_mut() {
                end.right = end.anchor;
            }
            run.push(joint);
        } else {
            run[0].left = run[0].anchor;
            run.insert(0, joint);
        }
        return Some(Join::Two {
            a: first.path,
            b: other.path,
            path: welded(run, b.clone()),
        });
    }
    crossing(paths, scrub, tolerance)
}

fn crossing(paths: &[Vec<Node>], scrub: &[P], tolerance: f64) -> Option<Join> {
    let taken: Vec<Vec<(P, Place)>> = paths.iter().map(|p| samples(p, false, SAMPLES)).collect();
    let line = |i: usize| -> Vec<P> { taken[i].iter().map(|(p, _)| *p).collect() };
    let lines: Vec<Vec<P>> = (0..paths.len()).map(line).collect();
    let mut best: Option<(f64, usize, usize, P, f64, f64)> = None;
    for a in 0..paths.len() {
        for b in a + 1..paths.len() {
            for (at, fa, fb) in crossings(&lines[a], &lines[b]) {
                let far = line_distance(at, scrub);
                if best.is_none_or(|(d, ..)| far < d) {
                    best = Some((far, a, b, at, fa, fb));
                }
            }
        }
    }
    let (_, a, b, at, fa, fb) = best?;
    let touched = |line: &[P]| line.iter().any(|p| line_distance(*p, scrub) <= tolerance);
    if !touched(&lines[a]) && !touched(&lines[b]) {
        return None;
    }
    // The part the scrub went over goes; where that says nothing, the shorter.
    let trimmed = |i: usize, f: f64| -> Option<Vec<Node>> {
        let run = &paths[i];
        let cut = place_among(&taken[i], f);
        let end = Place {
            segment: run.len() - 2,
            t: 1.0,
        };
        let head = between(run, false, Place { segment: 0, t: 0.0 }, cut);
        let tail = between(run, false, cut, end);
        let (head, tail) = match (head, tail) {
            (Some(head), Some(tail)) => (head, tail),
            (one, other) => return one.or(other),
        };
        let line = |run: &[Node]| -> Vec<P> {
            samples(run, false, 16)
                .into_iter()
                .map(|(p, _)| p)
                .collect()
        };
        let (h, t) = (line(&head), line(&tail));
        let keep_head = match (touched(&h), touched(&t)) {
            (true, false) => false,
            (false, true) => true,
            _ => line_length(&h) >= line_length(&t),
        };
        Some(if keep_head { head } else { tail })
    };
    // Both ends at the crossing itself, so the weld finds them together.
    let pinned = |mut run: Vec<Node>| {
        let last = run.len() - 1;
        let i = match dist(run[0].anchor, at) <= dist(run[last].anchor, at) {
            true => 0,
            false => last,
        };
        let moved = run[i].moved(sub(at, run[i].anchor));
        run[i] = Node {
            anchor: at,
            ..moved
        };
        run
    };
    Some(Join::Two {
        a,
        b,
        path: welded(pinned(trimmed(a, fa)?), pinned(trimmed(b, fb)?)),
    })
}

/// `a` and `b` as one run, joined at the two ends nearest each other; ends in
/// one place become one anchor, and a run that comes back to its start is
/// closed.
fn welded(mut a: Vec<Node>, mut b: Vec<Node>) -> Table {
    const SAME: f64 = 1e-3;
    let ends = |run: &[Node]| (run[0].anchor, run[run.len() - 1].anchor);
    let ((a0, a1), (b0, b1)) = (ends(&a), ends(&b));
    let ways = [
        (dist(a1, b0), false, false),
        (dist(a1, b1), false, true),
        (dist(a0, b0), true, false),
        (dist(a0, b1), true, true),
    ];
    let nearest = ways
        .iter()
        .skip(1)
        .fold(ways[0], |best, w| if w.0 < best.0 { *w } else { best });
    if nearest.1 {
        a = reversed_run(&a, false);
    }
    if nearest.2 {
        b = reversed_run(&b, false);
    }
    let met = nearest.0 <= SAME;
    if met {
        if let Some(end) = a.last_mut() {
            end.right = b[0].right;
        }
        b.remove(0);
    }
    a.extend(b);
    let (from, to) = ends(&a);
    let round = met && a.len() >= 3 && dist(from, to) <= SAME;
    if round {
        if let Some(tail) = a.pop() {
            a[0].left = tail.left;
        }
    }
    Table::of_run(a, !round)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(from: P, to: P) -> Vec<Node> {
        vec![Node::corner(from), Node::corner(to)]
    }

    fn points(run: &[Node]) -> Vec<P> {
        run.iter().map(|n| n.anchor).collect()
    }

    #[test]
    fn a_gap_is_bridged_from_the_first_path_reached() {
        let paths = [
            line([0.0, 0.0], [10.0, 0.0]),
            line([20.0, 0.0], [30.0, 0.0]),
        ];
        let Some(Join::Two { a: 0, b: 1, path }) = join(&paths, &[[10.0, 0.0], [20.0, 0.0]], 1.0)
        else {
            panic!("no gap");
        };
        assert_eq!(
            points(&path.nodes),
            [[0.0, 0.0], [10.0, 0.0], [20.0, 0.0], [30.0, 0.0]]
        );
        assert_eq!(path.open, [true]);
    }

    #[test]
    fn two_ends_of_one_path_close_it() {
        let run = vec![
            Node::corner([0.0, 0.0]),
            Node::corner([10.0, 0.0]),
            Node::corner([0.0, 2.0]),
        ];
        let found = join(&[run], &[[0.0, 0.0], [0.0, 2.0]], 0.5);
        assert_eq!(found, Some(Join::Close { path: 0 }));
    }

    #[test]
    fn a_crossing_loses_the_ends_the_scrub_went_over() {
        let paths = [
            line([0.0, 0.0], [12.0, 0.0]),
            line([10.0, 10.0], [10.0, -2.0]),
        ];
        let scrub = [[11.0, 0.0], [10.0, -1.0]];
        let Some(Join::Two { path, .. }) = join(&paths, &scrub, 0.4) else {
            panic!("no crossing");
        };
        assert_eq!(points(&path.nodes), [[0.0, 0.0], [10.0, 0.0], [10.0, 10.0]]);
    }

    #[test]
    fn a_weld_that_comes_round_is_closed() {
        let a = vec![
            Node::corner([0.0, 0.0]),
            Node::corner([10.0, 0.0]),
            Node::corner([10.0, 10.0]),
        ];
        let b = vec![
            Node::corner([0.0, 0.0]),
            Node::corner([0.0, 10.0]),
            Node::corner([10.0, 10.0]),
        ];
        let path = welded(a, b);
        assert_eq!(path.open, [false]);
        assert_eq!(path.nodes.len(), 4);
    }
}
