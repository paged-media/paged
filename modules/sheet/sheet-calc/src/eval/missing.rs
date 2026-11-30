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

//! Omitted arguments (`F(a,,b)`, `F(a,)`) whose Excel meaning is "not given"
//! rather than "a blank" (round 2, Excel-recorded in `corpus/fn-corpus/refs`).
//! By default an [`Expr::Missing`] reaches the kernel as a blank, which is
//! Excel's rule for most functions (`IF(FALSE,1,)` is `0`, `AND(,TRUE)` is
//! FALSE, `SUM(1,,2)` is 3). For the parameters listed here Excel instead
//! applies the parameter's DEFAULT: a trailing run of them is dropped (the
//! kernel then sees the shorter call it already defaults), an inner one is
//! replaced by the default's literal value.

use std::borrow::Cow;

use sheet_core::ast::{Expr, FuncId, LitValue, OrderedF64};
use sheet_core::CellError;

fn missing_default(name: &str, idx: usize) -> Option<LitValue> {
    let n = |v: f64| Some(LitValue::Number(OrderedF64::new(v)));
    match (name, idx) {
        // ADDRESS(row, col, [abs_num=1], [a1=TRUE], [sheet])
        ("ADDRESS", 2) => n(1.0),
        ("ADDRESS", 3) => Some(LitValue::Bool(true)),
        // XLOOKUP(key, lookup, return, [if_not_found=#N/A], [match=0], [search=1])
        ("XLOOKUP", 3) => Some(LitValue::Error(CellError::Na)),
        ("XLOOKUP", 4) => n(0.0),
        ("XLOOKUP", 5) => n(1.0),
        // XMATCH(key, lookup, [match=0], [search=1])
        ("XMATCH", 2) => n(0.0),
        ("XMATCH", 3) => n(1.0),
        // TEXTJOIN(delim, [ignore_empty=TRUE], text, ...)
        ("TEXTJOIN", 1) => Some(LitValue::Bool(true)),
        // TEXTBEFORE / TEXTAFTER(text, delimiter, [instance=1], [match_mode=0],
        // [match_end=0], [if_not_found=#N/A]): Excel-recorded 2026-11-30
        // (`TEXTBEFORE("a-b-c","-",,1)` is "a", `…,"x",1,0,0,)` is #N/A),
        // where a reference to a blank cell is still a blank (instance 0,
        // #VALUE!; if_not_found "").
        ("TEXTBEFORE" | "TEXTAFTER", 2) => n(1.0),
        ("TEXTBEFORE" | "TEXTAFTER", 3 | 4) => n(0.0),
        ("TEXTBEFORE" | "TEXTAFTER", 5) => Some(LitValue::Error(CellError::Na)),
        // TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty=FALSE],
        // [match_mode=0], [pad_with]). An omitted delimiter is "no delimiter",
        // which the kernel tells from a blank cell (it takes references as
        // references); an omitted pad_with pads with blanks (Excel-recorded).
        ("TEXTSPLIT", 3) => Some(LitValue::Bool(false)),
        ("TEXTSPLIT", 4) => n(0.0),
        // SORT(array, [sort_index=1], [sort_order=1], [by_col=FALSE])
        ("SORT", 1 | 2) => n(1.0),
        ("SORT", 3) => Some(LitValue::Bool(false)),
        _ => None,
    }
}

pub(super) fn with_missing_defaults(fid: FuncId, args: &[Expr]) -> Cow<'_, [Expr]> {
    if !args.iter().any(|a| matches!(a, Expr::Missing)) {
        return Cow::Borrowed(args);
    }
    let name = sheet_core::funcs::meta(fid).name;
    let mut out: Vec<Expr> = args.to_vec();
    while matches!(out.last(), Some(Expr::Missing))
        && missing_default(name, out.len() - 1).is_some()
    {
        out.pop();
    }
    for (i, a) in out.iter_mut().enumerate() {
        if matches!(a, Expr::Missing) {
            if let Some(lit) = missing_default(name, i) {
                *a = Expr::Lit(lit);
            }
        }
    }
    Cow::Owned(out)
}
