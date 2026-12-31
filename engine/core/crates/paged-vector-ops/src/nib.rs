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

//! The widths a calligraphic nib leaves along a line.

use crate::path::{dist, sub, Node};

/// The least a stroke is wide, as a part of the nib's size.
const THINNEST: f64 = 0.05;

/// A flat nib held at an angle, in radians; at a roundness of 1 it is a round
/// one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Nib {
    pub size: f64,
    pub angle: f64,
    pub roundness: f64,
}

/// The nib's width at every node of an open line. A pressure of a half is the
/// width as it is, 1 is twice that; `pressures` that are missing are a half.
pub fn widths(run: &[Node], nib: &Nib, pressures: &[f64]) -> Vec<f64> {
    let size = nib.size.max(0.0);
    let round = nib.roundness.clamp(0.0, 1.0);
    let width = |i: usize| {
        let across = (direction(run, i) - nib.angle).sin().abs();
        let pressure = pressures.get(i).copied().unwrap_or(0.5).clamp(0.0, 1.0);
        let width = size * (round + (1.0 - round) * across) * 2.0 * pressure;
        width.max(size * THINNEST)
    };
    (0..run.len()).map(width).collect()
}

/// Which way the line runs at a node: along its handles, else from the node
/// before to the one after.
fn direction(run: &[Node], i: usize) -> f64 {
    let n = &run[i];
    let (from, to) = match dist(n.left, n.right) > 1e-9 {
        true => (n.left, n.right),
        false => (
            run[i.saturating_sub(1)].anchor,
            run[(i + 1).min(run.len() - 1)].anchor,
        ),
    };
    let [dx, dy] = sub(to, from);
    match dx.hypot(dy) > 1e-9 {
        true => dy.atan2(dx),
        false => 0.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::FRAC_PI_4;

    #[test]
    fn a_flat_nib_is_widest_across_the_line() {
        let run = |to| [Node::corner([0.0, 0.0]), Node::corner(to)];
        let nib = Nib {
            size: 10.0,
            angle: FRAC_PI_4,
            roundness: 0.2,
        };
        let across = widths(&run([10.0, -10.0]), &nib, &[]);
        let with = widths(&run([10.0, 10.0]), &nib, &[]);
        assert!((across[0] - 10.0).abs() < 1e-9 && (with[1] - 2.0).abs() < 1e-9);
        let round = Nib {
            roundness: 1.0,
            ..nib
        };
        assert_eq!(widths(&run([3.0, 4.0]), &round, &[1.0, 0.0]), [20.0, 0.5]);
    }
}
