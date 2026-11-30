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

//! The delimiters of `TEXTBEFORE`, `TEXTAFTER` and `TEXTSPLIT`: one text or
//! an array of them, matched left to right, the longest delimiter at a
//! position winning (Excel-recorded 2026-11-30: `TEXTBEFORE("abcd",{"b","bc"})`
//! and `TEXTAFTER("abcd",{"b","bc"})` are `a` and `d` in either order).

use sheet_core::{CellError, CellValue};

use crate::arg::Arg;
use crate::coerce;

/// Every value of a delimiter argument as characters (a range or an array is
/// each of its cells); an error among them is the result.
pub(crate) fn texts(arg: &Arg) -> Result<Vec<Vec<char>>, CellError> {
    let one = |v: CellValue| match v {
        CellValue::Error(e) => Err(e),
        v => Ok(coerce::to_text(&v).chars().collect()),
    };
    match arg {
        Arg::Scalar(v) => Ok(vec![one(v.clone())?]),
        Arg::Range(r) => r.iter().map(one).collect(),
    }
}

/// The width of the longest non-empty delimiter matching `hay` at `at`,
/// case-folded (the names fold, sheet ADR 533) when `ci`.
pub(crate) fn longest_at(
    hay: &[char],
    at: usize,
    needles: &[Vec<char>],
    ci: bool,
) -> Option<usize> {
    needles
        .iter()
        .filter(|n| !n.is_empty() && at + n.len() <= hay.len())
        .filter(|n| {
            n.iter().zip(&hay[at..]).all(|(&a, &b)| {
                if ci {
                    sheet_core::casefold::eq_char(a, b)
                } else {
                    a == b
                }
            })
        })
        .map(|n| n.len())
        .max()
}

/// Every occurrence as `(start, width)` in characters, scanning left to right
/// without overlap.
pub(crate) fn find_any(hay: &[char], needles: &[Vec<char>], ci: bool) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < hay.len() {
        match longest_at(hay, i, needles, ci) {
            Some(w) => {
                out.push((i, w));
                i += w;
            }
            None => i += 1,
        }
    }
    out
}
