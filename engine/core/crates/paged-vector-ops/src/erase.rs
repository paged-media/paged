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

//! Erasing the stretches of a path a round brush passes over.

use crate::locate::{between, line_distance, line_length, point_at, samples, segment_count, Place};
use crate::path::{Node, P};

/// Points taken along each segment.
const SAMPLES: usize = 48;
/// A stretch shorter than this is erased with what is around it.
pub const SHORTEST: f64 = 0.25;

/// What the brush leaves of `run`: open runs in order, none where it covers
/// the whole of it. `None` where it passes over nothing.
pub fn erased(run: &[Node], closed: bool, brush: &[P], radius: f64) -> Option<Vec<Vec<Node>>> {
    let segments = segment_count(run.len(), closed);
    if segments == 0 || brush.is_empty() {
        return None;
    }
    let covered = |p: P| line_distance(p, brush) <= radius;
    let taken = samples(run, closed, SAMPLES);
    let under: Vec<bool> = taken.iter().map(|(p, _)| covered(*p)).collect();
    if !under.contains(&true) {
        return None;
    }
    if !under.contains(&false) {
        return Some(Vec::new());
    }
    let edge = |mut lo: f64, mut hi: f64| {
        let first = covered(point_at(run, Place::at(lo, segments)));
        for _ in 0..20 {
            let mid = (lo + hi) / 2.0;
            if covered(point_at(run, Place::at(mid, segments))) == first {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        (lo + hi) / 2.0
    };
    // Where the path goes under the brush, and where it comes out again.
    let (mut enters, mut leaves) = (Vec::new(), Vec::new());
    for i in 1..taken.len() {
        if under[i] != under[i - 1] {
            let at = edge(taken[i - 1].1.scalar(), taken[i].1.scalar());
            if under[i] {
                enters.push(at);
            } else {
                leaves.push(at);
            }
        }
    }
    let end = segments as f64;
    let mut kept: Vec<(f64, f64)> = Vec::new();
    if closed {
        for &from in &leaves {
            let to = enters.iter().copied().find(|e| *e > from);
            kept.push((from, to.unwrap_or(enters[0] + end)));
        }
    } else {
        let mut starts = leaves;
        if !under[0] {
            starts.insert(0, 0.0);
        }
        enters.push(end);
        for from in starts {
            if let Some(to) = enters.iter().copied().find(|e| *e > from) {
                kept.push((from, to));
            }
        }
    }
    Some(
        kept.into_iter()
            .filter_map(|(from, to)| {
                let to = if to > end { to - end } else { to };
                between(
                    run,
                    closed,
                    Place::at(from, segments),
                    Place::at(to, segments),
                )
            })
            .filter(|piece| {
                let line: Vec<P> = samples(piece, false, 8)
                    .into_iter()
                    .map(|(p, _)| p)
                    .collect();
                line_length(&line) >= SHORTEST
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Table;

    fn line(to: f64) -> Vec<Node> {
        vec![Node::corner([0.0, 0.0]), Node::corner([to, 0.0])]
    }

    #[test]
    fn the_middle_of_a_line_leaves_its_two_ends() {
        let left = erased(&line(100.0), false, &[[50.0, 0.0]], 5.0).unwrap();
        assert_eq!(left.len(), 2);
        assert!((left[0][1].anchor[0] - 45.0).abs() < 1e-3);
        assert!((left[1][0].anchor[0] - 55.0).abs() < 1e-3);
    }

    #[test]
    fn a_closed_path_opens_where_it_is_erased() {
        let square = Table::of_box([0.0, 0.0, 10.0, 10.0]).nodes;
        let left = erased(&square, true, &[[5.0, 0.0]], 1.0).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].len(), 6);
    }

    #[test]
    fn all_of_it_or_none() {
        assert_eq!(erased(&line(4.0), false, &[[2.0, 0.0]], 5.0), Some(vec![]));
        assert_eq!(erased(&line(4.0), false, &[[2.0, 9.0]], 5.0), None);
    }
}
