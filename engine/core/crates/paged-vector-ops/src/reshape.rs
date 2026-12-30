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

//! Pulling one anchor of a path with its neighbours following, less and less
//! the further along the path they are.

use crate::path::{dist, Table, P};

/// How far along its contour every anchor is from anchor `index`, the shorter
/// way round a closed one; none for the anchors of other contours.
fn along_from(table: &Table, index: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; table.nodes.len()];
    let Some(c) = table.contour_of(index) else {
        return out;
    };
    let run = &table.nodes[c.from..c.to];
    let mut sums = vec![0.0];
    for w in run.windows(2) {
        sums.push(sums[sums.len() - 1] + dist(w[0].anchor, w[1].anchor));
    }
    let open_length = sums[sums.len() - 1];
    let around = open_length + dist(run[run.len() - 1].anchor, run[0].anchor);
    let from = sums[index - c.from];
    for (i, sum) in sums.iter().enumerate() {
        let direct = (sum - from).abs();
        out[c.from + i] = Some(if c.open {
            direct
        } else {
            direct.min(around - direct)
        });
    }
    out
}

/// `table` with anchor `index` moved by `by` and the anchors less than
/// `radius` along the path from it following, by half a cosine wave.
pub fn reshaped(table: &Table, index: usize, by: P, radius: f64) -> Table {
    let far = along_from(table, index);
    let weight = |i: usize| match far[i] {
        _ if i == index => 1.0,
        Some(d) if d < radius => 0.5 * (1.0 + (std::f64::consts::PI * d / radius).cos()),
        _ => 0.0,
    };
    Table {
        nodes: table
            .nodes
            .iter()
            .enumerate()
            .map(|(i, n)| {
                let w = weight(i);
                n.moved([by[0] * w, by[1] * w])
            })
            .collect(),
        ..table.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Node;

    #[test]
    fn the_neighbours_follow_less_the_further_they_are() {
        let nodes = [0.0, 5.0, 10.0, 20.0].map(|x| Node::corner([x, 0.0]));
        let t = reshaped(&Table::of_run(nodes.to_vec(), true), 1, [0.0, 8.0], 10.0);
        let ys: Vec<f64> = t.nodes.iter().map(|n| n.anchor[1]).collect();
        assert!((ys[0] - 4.0).abs() < 1e-9 && (ys[2] - 4.0).abs() < 1e-9);
        assert_eq!((ys[1], ys[3]), (8.0, 0.0));
    }
}
