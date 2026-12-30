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

//! What a Shape Builder gesture makes of overlapping shapes: the regions it
//! crossed become one shape, or go, and every shape it touched keeps the rest
//! of its regions as pieces of its own.

/// The shape a region belongs to: the topmost of those it is inside.
pub fn owner(signature: &[usize]) -> Option<usize> {
    signature.iter().copied().min()
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Build {
    /// What becomes of shape `i`: the regions it is left with, each a piece,
    /// the first staying it. `None`: it is as it was. Empty: it goes, unless
    /// the crossed regions are united on it.
    pub pieces: Vec<Option<Vec<usize>>>,
    /// The shape the crossed regions are united on, with those regions; their
    /// union comes before its `pieces`.
    pub united: Option<(usize, Vec<usize>)>,
}

/// The plan for `shapes` shapes, top to bottom, whose regions have
/// `signatures`, when the gesture crossed `crossed`; with `remove` the crossed
/// regions go. None when it crossed none.
pub fn build(
    shapes: usize,
    signatures: &[Vec<usize>],
    crossed: &[usize],
    remove: bool,
) -> Option<Build> {
    let crossed: Vec<usize> = (0..signatures.len())
        .filter(|i| crossed.contains(i) && !signatures[*i].is_empty())
        .collect();
    let united = crossed
        .iter()
        .filter_map(|i| owner(&signatures[*i]))
        .min()?;
    let mut out = Build::default();
    for shape in 0..shapes {
        if !crossed.iter().any(|i| signatures[*i].contains(&shape)) {
            out.pieces.push(None);
            continue;
        }
        let own: Vec<usize> = (0..signatures.len())
            .filter(|i| !crossed.contains(i) && owner(&signatures[*i]) == Some(shape))
            .collect();
        out.pieces.push(Some(own));
    }
    if !remove {
        out.united = Some((united, crossed));
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two overlapping shapes: the upper one's own region, the overlap, the
    /// lower one's own.
    fn two() -> Vec<Vec<usize>> {
        vec![vec![0], vec![0, 1], vec![1]]
    }

    #[test]
    fn crossing_all_of_it_leaves_one_shape() {
        let b = build(2, &two(), &[0, 1, 2], false).unwrap();
        assert_eq!(b.pieces, [Some(vec![]), Some(vec![])]);
        assert_eq!(b.united, Some((0, vec![0, 1, 2])));
    }

    #[test]
    fn removing_the_overlap_leaves_both_their_own() {
        let b = build(2, &two(), &[1], true).unwrap();
        assert_eq!(b.pieces, [Some(vec![0]), Some(vec![2])]);
        assert_eq!(b.united, None);
    }

    #[test]
    fn a_shape_the_gesture_missed_is_untouched() {
        let mut signatures = two();
        signatures.push(vec![2]);
        let b = build(3, &signatures, &[0, 1], false).unwrap();
        assert_eq!(b.pieces, [Some(vec![]), Some(vec![2]), None]);
        assert_eq!(build(3, &signatures, &[], false), None);
    }
}
