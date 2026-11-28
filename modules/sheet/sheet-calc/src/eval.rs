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

//! The tree-walk evaluator (spec §6.2). Given a formula's [`Expr`] and a
//! [`SheetModel`] whose dependency values are already fresh (the `topo` order
//! guarantees this), [`eval_expr`] computes the cell's [`CellValue`].
//!
//! ## Operator semantics (through `sheet_fn::coerce`)
//!
//! - `Add/Sub/Mul/Div/Pow` operate on [`coerce::to_number`]. `Div` by `0` →
//!   `#DIV/0!`; `0^0` → `#NUM!`; a negative base to a fractional exponent →
//!   `#NUM!`.
//! - `Concat` (`&`) operates on [`coerce::to_text`].
//! - Comparisons (`= <> < <= > >=`) go through [`coerce::compare`] (the
//!   Excel cross-type total order with case-insensitive text equality).
//! - Unary `Neg`/`Plus` operate on [`coerce::to_number`]; `Percent` divides
//!   by 100.
//! - **Error propagation:** any errored operand wins, left operand first.
//! - An empty cell reference in arithmetic propagates the `Empty` VALUE to the
//!   op, and the op coerces it (`to_number(Empty) == 0`).
//! - `Range`/`Array`/`Union`/`Isect` in a SCALAR position → `#VALUE!` (T0
//!   parse-only ruling — these are only meaningful as function arguments).
//!
//! ## Function calls (eager evaluation)
//!
//! Arguments are evaluated BEFORE dispatch. `Expr::Range` (and a bare
//! `Expr::Ref` for a `ref_args` function) materializes to an
//! [`sheet_fn::Arg::Range`] via [`crate::argview`]; every other expression
//! evaluates to a scalar [`sheet_fn::Arg::Scalar`]. This is value-correct for
//! the T0 logical family (`IF`/`AND`/`OR`/`IFERROR` select among
//! already-computed values; the condition's own error still propagates in
//! `if_fn`, and `IFERROR` receives the error AS a value and catches it). True
//! short-circuit (not evaluating a discarded branch) is a `sheet-calc` Phase-2
//! special form — see the `sheet_fn::families::logical` module docs; the
//! corpus runner confirms the value-correctness of the eager path.

use sheet_core::ast::{BinOp, Expr, FuncId, StructuredRef, UnOp};
use sheet_core::names::NameTarget;
use sheet_core::{CellError, CellRef, CellValue, RangeRef, SheetId, SheetModel, Table};
use sheet_fn::{coerce, Arg, EvalCtx, FnResult};
use std::borrow::Cow;

use crate::accel::{self, Fast};
use crate::argview::{self, RangeBuf};
use crate::spill::SpillState;

mod groupby;
mod info;
mod lambda;
pub(crate) mod lift;
pub use lift::eval_array;

/// Evaluate a formula root `expr` for the cell at `current`, with the given
/// clock/seed context. Reads dependency values straight out of `model` (fresh
/// by topo order). Spill references resolve against `spills` (a `SpillRef` in
/// scalar position yields the anchor value; the spill region is only meaningful
/// as a range argument — see [`eval_spill_ref`]).
pub fn eval_expr(model: &SheetModel, expr: &Expr, ctx: &EvalCtx, spills: &SpillState) -> CellValue {
    eval(model, expr, ctx, spills)
}

/// Evaluate a formula ROOT through the rich (array) door (spec §6.4, M1 spill
/// track). Returns [`FnResult::Array`] when the root is a `returns_array`
/// function call or an array literal that produces a 2-D block; otherwise the
/// scalar value wrapped in [`FnResult::Scalar`]. The engine uses this for
/// cells whose formula is detected as *spilling* ([`expr_spills`]); every
/// other cell stays on the scalar [`eval_expr`] path.
pub fn eval_expr_rich(
    model: &SheetModel,
    expr: &Expr,
    ctx: &EvalCtx,
    spills: &SpillState,
) -> FnResult {
    match expr {
        Expr::Func(fid, args) => eval_func_rich(model, *fid, args, ctx, spills),
        Expr::Array(rows) => eval_array_literal(model, rows, ctx, spills),
        Expr::Call(callee, args) => lambda::eval_call(model, callee, args, ctx, spills),
        // A bare `=A1#` is the area itself, which spills.
        Expr::SpillRef(_) => lift::eval_array(model, expr, ctx, spills),
        // Anything else through the element-wise array path, so an operator
        // or a scalar function over an array is a block (a lambda body
        // `x+1` bound to a range — sheet ADR 513).
        other => lift::eval_array(model, other, ctx, spills),
    }
}

/// Whether a formula ROOT spills (T1 ruling, `sheet.calc.spill.materialize`): a
/// `returns_array` function call, or an array literal. The engine consults this
/// to choose the rich vs scalar evaluation path; only these roots can ever
/// produce a `FnResult::Array`.
pub fn expr_spills(expr: &Expr) -> bool {
    match expr {
        Expr::Func(fid, _) => sheet_core::funcs::meta(*fid).returns_array,
        Expr::Array(_) => true,
        // A lambda call may return a block (`LAMBDA(n, SEQUENCE(n))(3)`).
        Expr::Call(_, _) => true,
        // A bare spill reference `=A1#` spills the area it names.
        Expr::SpillRef(_) => true,
        _ => false,
    }
}

/// Evaluate a formula ROOT in scalar position: [`eval_expr`] plus Excel's
/// final-operation cancellation snap (sheet ADR 513): when the LAST operation
/// of the formula is `+` or `-` and its result is smaller than 8 units in the
/// last place of the larger operand — what is left of a cancellation is only
/// the operands' binary representation error — the result is 0 (recorded:
/// `=1+1E-15-1`, 5 units, is 0; `=1E+15+1-1E+15`, 8 units, is 1). Excel-recorded:
/// `=0.1+0.2-0.3` is 0, `=1*(0.1+0.2-0.3)` 5.55E-17 (the last operation is
/// `*`), `=2.675-2.67-0.005` -1.07E-16 (a real difference). A root written in
/// parentheses defeats the snap in Excel; the AST keeps no parentheses, so
/// here it does not (a recorded divergence).
pub fn eval_root(model: &SheetModel, e: &Expr, ctx: &EvalCtx, spills: &SpillState) -> CellValue {
    match e {
        Expr::Binary(op @ (BinOp::Add | BinOp::Sub), a, b) => {
            let l = eval(model, a, ctx, spills);
            let r = eval(model, b, ctx, spills);
            snapped(*op, l, r)
        }
        _ => eval(model, e, ctx, spills),
    }
}

/// [`eval_root`] for a dynamic-array root: element-wise, each element
/// snapped as a scalar root would be.
pub fn eval_root_array(
    model: &SheetModel,
    e: &Expr,
    ctx: &EvalCtx,
    spills: &SpillState,
) -> FnResult {
    match e {
        Expr::Binary(op @ (BinOp::Add | BinOp::Sub), a, b) => {
            let l = lift::eval_array(model, a, ctx, spills);
            let r = lift::eval_array(model, b, ctx, spills);
            lift::map_n(&[l, r], |v| snapped(*op, v[0].clone(), v[1].clone()))
        }
        _ => lift::eval_array(model, e, ctx, spills),
    }
}

/// `l op r` for `+`/`-` with the cancellation snap of [`eval_root`].
fn snapped(op: BinOp, l: CellValue, r: CellValue) -> CellValue {
    let (x, y) = (coerce::to_number(&l), coerce::to_number(&r));
    let v = binary_values(op, l, r);
    match (v, x, y) {
        (CellValue::Number(z), Ok(x), Ok(y)) if z != 0.0 && z.is_finite() => {
            // Fewer than 8 units in the last place of the larger operand:
            // what is left is the operands' representation error.
            let m = x.abs().max(y.abs());
            let exp = ((m.to_bits() >> 52) & 0x7ff) as i32 - 1023;
            if z.abs() < 2f64.powi(exp - 49) {
                CellValue::Number(0.0)
            } else {
                CellValue::Number(z)
            }
        }
        (v, _, _) => v,
    }
}

/// Whether a formula TYPED in this engine may produce an array, so it is
/// entered as a dynamic-array formula and spills by its result's shape
/// (sheet ADR 513, amending ADR 502): a range or array, an operator or a
/// scalar function over one (`A1:A3*2`, `IF(A1:A3>1,…)`), a `returns_array`
/// call, a lambda call, or a reference-returning form that can name more than
/// one cell (OFFSET with a size, INDEX with a 0 selector, INDIRECT, `a:b`).
/// Deliberately generous: a dynamic formula whose result is one value is one
/// cell, exactly as before; only the save marks it (`cm`) as Excel would.
pub fn root_may_spill(model: &SheetModel, e: &Expr) -> bool {
    if expr_spills(e) || lift::is_array_operand(model, e) || lift::needs_lift(model, e) {
        return true;
    }
    let lit_zero = |a: Option<&Expr>| match a {
        Some(Expr::Lit(sheet_core::ast::LitValue::Number(n))) => n.get() == 0.0,
        Some(Expr::Missing) => true,
        _ => false,
    };
    let sized = |a: Option<&Expr>| match a {
        None | Some(Expr::Missing) => false,
        Some(Expr::Lit(sheet_core::ast::LitValue::Number(n))) => n.get() != 1.0,
        Some(_) => true,
    };
    match e {
        Expr::Unary(UnOp::ImplicitIntersect, _) => false,
        Expr::Unary(_, a) => root_may_spill(model, a),
        Expr::Binary(BinOp::Range, _, _) => true,
        Expr::Binary(BinOp::Union | BinOp::Isect, _, _) => false,
        Expr::Binary(_, a, b) => root_may_spill(model, a) || root_may_spill(model, b),
        Expr::Func(fid, args) => {
            let meta = sheet_core::funcs::meta(*fid);
            match meta.name {
                "OFFSET" => sized(args.get(3)) || sized(args.get(4)),
                "INDIRECT" => true,
                "INDEX" => lit_zero(args.get(1)) || lit_zero(args.get(2)),
                _ if meta.special_form => false,
                _ if lift::liftable(*fid) => args.iter().any(|a| root_may_spill(model, a)),
                _ => false,
            }
        }
        _ => false,
    }
}

fn eval(model: &SheetModel, e: &Expr, ctx: &EvalCtx, spills: &SpillState) -> CellValue {
    match e {
        Expr::Lit(lit) => lit_to_value(lit),
        // An omitted argument reaches a kernel as a blank (its per-function
        // meaning, where Excel's differs from a blank, is the kernel's).
        Expr::Missing => CellValue::Empty,
        Expr::Ref(r) => argview::cell_value(model, *r),
        // A range where one value is expected reduces to the cell in the
        // formula's row or column — Excel's implicit intersection (`#VALUE!`
        // when there is none). Only a legacy formula (or a scalar slot the
        // array path does not lift) gets here: a dynamic formula's root
        // spills the range instead (sheet ADR 513).
        Expr::Range(r) => match implicit_intersection(r.normalized(), ctx.current) {
            Ok(c) => argview::cell_value(model, c),
            Err(e) => CellValue::Error(e),
        },
        Expr::Array(_) => CellValue::Error(CellError::Value),
        Expr::Name(nid) => eval_name(model, *nid, ctx, spills),
        Expr::Unary(op, inner) => eval_unary(model, *op, inner, ctx, spills),
        Expr::Binary(op, a, b) => eval_binary(model, *op, a, b, ctx, spills),
        Expr::Func(fid, args) => eval_func(model, *fid, args, ctx, spills),
        // A structured (table) reference in SCALAR position (spec §6.4, M1
        // tables track). It resolves to a concrete range; a multi-cell range
        // in a scalar slot is `#VALUE!` (the same ruling as `Expr::Range`),
        // EXCEPT the `ThisRow`/`[@Col]` form, which implicit-intersects with
        // the formula's own row to a single cell.
        Expr::StructuredRef(s) => eval_structured_ref_scalar(model, s, ctx),
        // A spill reference `A1#` in SCALAR position yields the anchor's value
        // (`sheet.calc.spill.ref-operator`); its real use is as a range
        // argument, materialized in `eval_func`.
        Expr::SpillRef(inner) => eval_spill_ref_scalar(model, inner, ctx, spills),
        // A LET/LAMBDA local still present at evaluation is unbound (its
        // binding substitutes it away first) — Excel's `#NAME?`.
        Expr::Local(_) => CellValue::Error(CellError::Name),
        Expr::Call(callee, args) => {
            lambda::collapse(lambda::eval_call(model, callee, args, ctx, spills))
        }
        // A 3D reference is only meaningful as the argument of a function
        // that takes one (SUM, COUNT, …); as a value it is `#REF!`
        // (Excel-recorded, corpus/calc-model `3d-other-uses`).
        Expr::Ref3D(_) | Expr::Range3D(_) => CellValue::Error(CellError::Ref),
        // A name or function nothing defines (W1.0): `#NAME?`; the arguments
        // of an unknown function are never evaluated.
        Expr::UnknownName(_) | Expr::UnknownFunc(_, _) => CellValue::Error(CellError::Name),
    }
}

/// Whether a formula cannot be computed by this engine and so keeps the value
/// its file cached (sheet ADR 513): it calls a function the registry does not
/// know ([`Expr::UnknownFunc`] — unknown to this engine, perhaps not to the
/// Excel that saved it) or a `cached_only` one (network, cube). With no cached
/// value the call evaluates to its error (`#NAME?`, `#CONNECT!`, `#BLOCKED!`).
pub fn keeps_cached_value(e: &Expr) -> bool {
    let any = |xs: &[Expr]| xs.iter().any(keeps_cached_value);
    match e {
        Expr::UnknownFunc(_, _) => true,
        Expr::Func(fid, args) => sheet_core::funcs::meta(*fid).cached_only.is_some() || any(args),
        Expr::Unary(_, a) | Expr::SpillRef(a) => keeps_cached_value(a),
        Expr::Binary(_, a, b) => keeps_cached_value(a) || keeps_cached_value(b),
        Expr::Call(c, args) => keeps_cached_value(c) || any(args),
        Expr::Array(rows) => rows.iter().any(|r| any(r)),
        _ => false,
    }
}

/// Excel's implicit intersection of the area `r` with the formula cell `at`:
/// a one-row area keeps its row, else the formula's row must lie inside it;
/// the same for columns. No such cell is `#VALUE!` (Excel-recorded,
/// corpus/calc-model `legacy-*` and `at-*`). The sheet does not matter.
pub(crate) fn implicit_intersection(r: RangeRef, at: CellRef) -> Result<CellRef, CellError> {
    let pick = |lo: u32, hi: u32, here: u32| -> Result<u32, CellError> {
        if lo == hi {
            Ok(lo)
        } else if (lo..=hi).contains(&here) {
            Ok(here)
        } else {
            Err(CellError::Value)
        }
    };
    Ok(CellRef {
        sheet: r.start.sheet,
        row: pick(r.start.row, r.end.row, at.row)?,
        col: pick(r.start.col, r.end.col, at.col)?,
        row_abs: false,
        col_abs: false,
    })
}

/// The `@` operator: a reference reduces by implicit intersection, an array
/// (a dynamic-array result, an array literal) to its first element, a value
/// stays itself (Excel-recorded: `@SEQUENCE(3)` is 1, `@{7,8,9}` is 7).
fn eval_implicit_intersect(
    model: &SheetModel,
    inner: &Expr,
    ctx: &EvalCtx,
    spills: &SpillState,
) -> CellValue {
    if let Some(r) = eval_as_ref(model, inner, ctx, spills) {
        return match implicit_intersection(r.normalized(), ctx.current) {
            Ok(c) => argview::cell_value(model, c),
            Err(e) => CellValue::Error(e),
        };
    }
    match lift::eval_array(model, inner, ctx, spills) {
        FnResult::Scalar(v) => v,
        FnResult::Array(g) => g
            .into_iter()
            .next()
            .and_then(|row| row.into_iter().next())
            .unwrap_or(CellValue::Error(CellError::Calc)),
    }
}

/// A `SpillRef` in scalar position. It names an AREA ([`spill_ref_target`]):
/// a multi-cell area where one value is expected is `#VALUE!`, a one-cell
/// area reads that cell, and a cell that names no area is `#REF!`.
fn eval_spill_ref_scalar(
    model: &SheetModel,
    inner: &Expr,
    _ctx: &EvalCtx,
    spills: &SpillState,
) -> CellValue {
    match spill_ref_target(model, spills, inner) {
        None => CellValue::Error(CellError::Ref),
        Some(r) if r.rows() > 1 || r.cols() > 1 => CellValue::Error(CellError::Value),
        Some(r) => argview::cell_value(model, r.start),
    }
}

/// The anchor cell a `SpillRef`'s inner expression denotes (only a bare cell
/// reference is a valid spill anchor in T1).
fn spill_anchor_of(inner: &Expr) -> Option<CellRef> {
    match inner {
        Expr::Ref(r) => Some(*r),
        _ => None,
    }
}

/// A structured (table) reference in SCALAR position (spec §6.4 / ECMA-376
/// §18.17.2.4). The reference resolves to a concrete range; a single-cell
/// resolution reads that cell, while a multi-cell resolution is `#VALUE!` —
/// the same scalar-position ruling as a plain `Expr::Range`. The `ThisRow`
/// (`[@Col]`) form is the one that legitimately yields a single cell: it
/// intersects the table's data rows with the formula's own row.
fn eval_structured_ref_scalar(model: &SheetModel, s: &StructuredRef, ctx: &EvalCtx) -> CellValue {
    match resolve_structured_ref(model, s, ctx) {
        Ok(r) => {
            // A multi-cell area where one value is expected: implicit
            // intersection, as for a plain range.
            match implicit_intersection(r.normalized(), ctx.current) {
                Ok(c) => argview::cell_value(model, c),
                Err(e) => CellValue::Error(e),
            }
        }
        Err(e) => CellValue::Error(e),
    }
}

/// Resolve a [`StructuredRef`] against the workbook's table model to a concrete
/// [`RangeRef`] (spec §6.4). Errors map to the Excel rulings:
///
/// - unknown table (and not the in-table `[@…]` form whose table is resolved
///   from the formula cell) → `#NAME?`;
/// - unknown column name → `#REF!` (ECMA-376: a structured reference to a
///   missing column is a `#REF!`);
/// - the `ThisRow` form when the formula's own row is outside the table's data
///   body → `#VALUE!`.
///
/// Area semantics (over the table's FULL [`Table::range`], which includes the
/// header row when [`Table::header_row`] and the totals row when
/// [`Table::totals_row`]):
///
/// - `Data` — the body: the range minus the header/totals edge rows;
/// - `All` — the whole extent;
/// - `Headers` / `Totals` — the single edge row (`#REF!` if absent);
/// - `ThisRow` — the body row aligned with `ctx.current.row`.
///
/// The column span (`col_start`/`col_end`, both `None` = every column) clips the
/// horizontal extent; column offsets come from [`Table::column_index`].
fn resolve_structured_ref(
    model: &SheetModel,
    s: &StructuredRef,
    ctx: &EvalCtx,
) -> Result<RangeRef, CellError> {
    resolve_structured_at(model, s, ctx.current)
}

/// [`resolve_structured_ref`] for a formula at `current` (the dependency
/// graph resolves the exact area a formula reads with it).
pub(crate) fn resolve_structured_at(
    model: &SheetModel,
    s: &StructuredRef,
    current: CellRef,
) -> Result<RangeRef, CellError> {
    use sheet_core::ast::TableArea;

    // Resolve the table. The bare `[@Col]` / `[[#…],[Col]]` forms carry an
    // empty table name: anchor them to the table containing the formula's row.
    // When the formula is in no table at all, the ThisRow form is "current row
    // outside the table" → `#VALUE!` (the prompt's ruling); any other bare area
    // form is `#REF!`.
    let (sheet, table) = if s.table.is_empty() {
        match table_containing(model, current) {
            Some(pair) => pair,
            None if s.area == TableArea::ThisRow => return Err(CellError::Value),
            None => return Err(CellError::Ref),
        }
    } else {
        let (sid, t) = model.resolve_table(&s.table).ok_or(CellError::Name)?;
        (sid, t)
    };

    let full = table.range.normalized();
    // Edge-row offsets within `full` (header is the first row, totals the last).
    let header_rows = u32::from(table.header_row);
    let totals_rows = u32::from(table.totals_row);

    // Vertical extent for the requested area, as inclusive absolute rows.
    let (row0, row1) = match s.area {
        TableArea::All => (full.start.row, full.end.row),
        TableArea::Headers => {
            if !table.header_row {
                return Err(CellError::Ref);
            }
            (full.start.row, full.start.row)
        }
        TableArea::Totals => {
            if !table.totals_row {
                return Err(CellError::Ref);
            }
            (full.end.row, full.end.row)
        }
        TableArea::Data => data_body_rows(&full, header_rows, totals_rows)?,
        // The two-area forms extend the body by the edge row; a table without
        // that edge is `#REF!`, as the single `[#Headers]`/`[#Totals]` is.
        TableArea::HeadersData => {
            if !table.header_row {
                return Err(CellError::Ref);
            }
            (full.start.row, full.end.row - totals_rows)
        }
        TableArea::DataTotals => {
            if !table.totals_row {
                return Err(CellError::Ref);
            }
            (full.start.row + header_rows, full.end.row)
        }
        TableArea::ThisRow => {
            let (d0, d1) = data_body_rows(&full, header_rows, totals_rows)?;
            let cur = current.row;
            if current.sheet != sheet || cur < d0 || cur > d1 {
                // The formula's own row is outside this table's data body.
                return Err(CellError::Value);
            }
            (cur, cur)
        }
    };

    // Horizontal extent from the column span (offsets relative to `full`'s
    // left edge); both `None` selects every column.
    let (col0, col1) = match (&s.col_start, &s.col_end) {
        (None, _) => (full.start.col, full.end.col),
        (Some(c0), None) => {
            let off = table.column_index(c0).ok_or(CellError::Ref)?;
            let abs = full.start.col + off;
            (abs, abs)
        }
        (Some(c0), Some(c1)) => {
            let o0 = table.column_index(c0).ok_or(CellError::Ref)?;
            let o1 = table.column_index(c1).ok_or(CellError::Ref)?;
            let (lo, hi) = if o0 <= o1 { (o0, o1) } else { (o1, o0) };
            (full.start.col + lo, full.start.col + hi)
        }
    };

    Ok(RangeRef {
        start: CellRef {
            sheet,
            row: row0,
            col: col0,
            row_abs: false,
            col_abs: false,
        },
        end: CellRef {
            sheet,
            row: row1,
            col: col1,
            row_abs: false,
            col_abs: false,
        },
    })
}

/// The inclusive absolute row span of a table's DATA body: the full extent
/// minus the header row (if any) and totals row (if any). A table with no body
/// rows (header/totals consume the whole extent) is `#REF!`.
fn data_body_rows(
    full: &RangeRef,
    header_rows: u32,
    totals_rows: u32,
) -> Result<(u32, u32), CellError> {
    let top = full.start.row + header_rows;
    // Saturating: a totals row at/over the top collapses the body.
    let bottom = full
        .end
        .row
        .checked_sub(totals_rows)
        .ok_or(CellError::Ref)?;
    if top > bottom {
        return Err(CellError::Ref);
    }
    Ok((top, bottom))
}

/// The table the in-table `[@Col]` (ThisRow) form anchors to. ECMA-376 ties the
/// bare form to the table CONTAINING the formula, but Excel also resolves it for
/// a formula in a column just OUTSIDE the table's columns yet ROW-aligned with
/// it (the common "helper column next to the table" case). We therefore anchor
/// by ROW span: the first table on the formula's sheet whose full extent rows
/// include the current row. The column intersection then happens in
/// [`resolve_structured_ref`]. `None` if the row is in no table (eval → `#REF!`).
fn table_containing(model: &SheetModel, cell: CellRef) -> Option<(sheet_core::SheetId, &Table)> {
    let ws = model.sheet(cell.sheet)?;
    let t = ws.tables.iter().find(|t| {
        let n = t.range.normalized();
        n.start.sheet == cell.sheet && cell.row >= n.start.row && cell.row <= n.end.row
    })?;
    Some((cell.sheet, t))
}

/// Map a literal AST value to a stored [`CellValue`].
fn lit_to_value(lit: &sheet_core::ast::LitValue) -> CellValue {
    use sheet_core::ast::LitValue;
    match lit {
        LitValue::Number(n) => CellValue::Number(n.get()),
        LitValue::Text(t) => CellValue::Text(t.clone()),
        LitValue::Bool(b) => CellValue::Bool(*b),
        LitValue::Error(e) => CellValue::Error(*e),
    }
}

/// Resolve a defined name in scalar position. `Range` names reduce by
/// implicit intersection (a value context); `Formula` names evaluate their compiled
/// expression in the referring cell's context ([`crate::names`]).
fn eval_name(
    model: &SheetModel,
    nid: sheet_core::ast::NameId,
    ctx: &EvalCtx,
    spills: &SpillState,
) -> CellValue {
    match model.names.get(nid) {
        Some(def) => match &def.target {
            // A range name where one value is expected: implicit
            // intersection (Excel; it used to read the top-left cell).
            NameTarget::Range(r) => match implicit_intersection(r.normalized(), ctx.current) {
                Ok(c) => argview::cell_value(model, c),
                Err(e) => CellValue::Error(e),
            },
            NameTarget::Formula(_) => match crate::names::name_expr_at(model, nid, ctx.current) {
                Some(e) => with_name_depth(CellValue::Error(CellError::Name), || {
                    eval(model, &e, ctx, spills)
                }),
                None => CellValue::Error(CellError::Name),
            },
        },
        None => CellValue::Error(CellError::Name),
    }
}

thread_local! {
    static NAME_DEPTH: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// Run `f` one name-level deeper; past [`crate::names::MAX_NAME_DEPTH`]
/// (a name defined through itself) return `fallback` instead.
fn with_name_depth<T>(fallback: T, f: impl FnOnce() -> T) -> T {
    let d = NAME_DEPTH.with(|c| c.get());
    if d >= crate::names::MAX_NAME_DEPTH {
        return fallback;
    }
    NAME_DEPTH.with(|c| c.set(d + 1));
    let out = f();
    NAME_DEPTH.with(|c| c.set(d));
    out
}

/// Follow a formula-target name to its compiled expression as seen from the
/// referring cell (through name-of-a-name chains); any other expression is
/// returned as is.
fn deref_name<'a>(model: &'a SheetModel, e: &'a Expr, at: CellRef) -> Cow<'a, Expr> {
    let mut cur: Cow<'a, Expr> = Cow::Borrowed(e);
    for _ in 0..crate::names::MAX_NAME_DEPTH {
        let Expr::Name(nid) = &*cur else {
            return cur;
        };
        match crate::names::name_expr_at(model, *nid, at) {
            Some(inner) => cur = inner,
            None => return cur,
        }
    }
    cur
}

fn eval_unary(
    model: &SheetModel,
    op: UnOp,
    inner: &Expr,
    ctx: &EvalCtx,
    spills: &SpillState,
) -> CellValue {
    if op == UnOp::ImplicitIntersect {
        return eval_implicit_intersect(model, inner, ctx, spills);
    }
    let v = eval(model, inner, ctx, spills);
    unary_value(op, v)
}

/// A unary operator applied to one value (shared by the scalar path and the
/// element-wise array path, [`lift`]).
fn unary_value(op: UnOp, v: CellValue) -> CellValue {
    if let CellValue::Error(e) = v {
        return CellValue::Error(e);
    }
    match op {
        UnOp::Neg => match coerce::to_number(&v) {
            Ok(n) => CellValue::Number(-n),
            Err(e) => CellValue::Error(e),
        },
        UnOp::Plus => match coerce::to_number(&v) {
            Ok(n) => CellValue::Number(n),
            Err(e) => CellValue::Error(e),
        },
        UnOp::Percent => match coerce::to_number(&v) {
            Ok(n) => CellValue::Number(n / 100.0),
            Err(e) => CellValue::Error(e),
        },
        // Over one value `@` is that value (the reference / array cases are
        // decided before a value exists, in `eval_implicit_intersect`).
        UnOp::ImplicitIntersect => v,
    }
}

fn eval_binary(
    model: &SheetModel,
    op: BinOp,
    a: &Expr,
    b: &Expr,
    ctx: &EvalCtx,
    spills: &SpillState,
) -> CellValue {
    let lhs = eval(model, a, ctx, spills);
    let rhs = eval(model, b, ctx, spills);
    binary_values(op, lhs, rhs)
}

/// A binary operator applied to two values (shared by the scalar path and the
/// element-wise array path, [`lift`]).
fn binary_values(op: BinOp, lhs: CellValue, rhs: CellValue) -> CellValue {
    // Error propagation: left operand first.
    if let CellValue::Error(e) = lhs {
        return CellValue::Error(e);
    }
    if let CellValue::Error(e) = rhs {
        return CellValue::Error(e);
    }

    match op {
        BinOp::Add | BinOp::Sub | BinOp::Mul | BinOp::Div | BinOp::Pow => arith(op, &lhs, &rhs),
        BinOp::Concat => {
            let mut s = coerce::to_text(&lhs).to_string();
            s.push_str(coerce::to_text(&rhs).as_str());
            CellValue::Text(s.into())
        }
        BinOp::Eq | BinOp::Ne | BinOp::Lt | BinOp::Le | BinOp::Gt | BinOp::Ge => {
            compare(op, &lhs, &rhs)
        }
        // Reference operators in a value position are #VALUE! (parse-only T0).
        BinOp::Range | BinOp::Union | BinOp::Isect => CellValue::Error(CellError::Value),
    }
}

/// The five arithmetic operators on coerced numbers, with the Excel error
/// rulings (`#DIV/0!`, `#NUM!`).
fn arith(op: BinOp, lhs: &CellValue, rhs: &CellValue) -> CellValue {
    let x = match coerce::to_number(lhs) {
        Ok(n) => n,
        Err(e) => return CellValue::Error(e),
    };
    let y = match coerce::to_number(rhs) {
        Ok(n) => n,
        Err(e) => return CellValue::Error(e),
    };
    match op {
        BinOp::Add => finite(x + y),
        BinOp::Sub => finite(x - y),
        BinOp::Mul => finite(x * y),
        BinOp::Div => {
            if y == 0.0 {
                CellValue::Error(CellError::Div0)
            } else {
                finite(x / y)
            }
        }
        BinOp::Pow => power(x, y),
        _ => unreachable!("arith called with non-arithmetic op"),
    }
}

/// A number, or `#NUM!` when the result left f64's finite range: Excel has no
/// infinity and no NaN (`=1E308*10` is `#NUM!`).
fn finite(n: f64) -> CellValue {
    if n.is_finite() {
        CellValue::Number(n)
    } else {
        CellValue::Error(CellError::Num)
    }
}

/// `x^y` with Excel's domain rulings: `0^0` → `#NUM!`; a negative base to a
/// non-integer exponent → `#NUM!`; a non-finite result → `#NUM!`.
fn power(x: f64, y: f64) -> CellValue {
    if x == 0.0 && y == 0.0 {
        return CellValue::Error(CellError::Num);
    }
    if x < 0.0 && y.fract() != 0.0 {
        return CellValue::Error(CellError::Num);
    }
    finite(x.powf(y))
}

/// Comparison operators via the cross-type total order in `coerce::compare`.
///
/// Excel comparison semantics for the `=`/`<>`/`<`/`<=`/`>`/`>=` OPERATORS are
/// **case-insensitive for text** (`"a"="A"` is TRUE, `"a"<"A"` is FALSE). The
/// frozen `coerce::compare` is a *total* order, so it breaks a case-only tie by
/// raw bytes (`"A" < "a"`) to stay antisymmetric — correct for sorting, but it
/// would wrongly make `"a"="A"` FALSE. So at the operator layer we COLLAPSE the
/// case-only tie-break to `Equal` for two case-insensitively-equal texts, which
/// repairs every operator at once (registry `sheet.calc.recalc.topo` note: the
/// operator semantics are sheet-calc's, the total order is sheet-fn's).
fn compare(op: BinOp, lhs: &CellValue, rhs: &CellValue) -> CellValue {
    use std::cmp::Ordering;
    let ord = excel_ordering(lhs, rhs);
    let result = match op {
        BinOp::Eq => ord == Ordering::Equal,
        BinOp::Ne => ord != Ordering::Equal,
        BinOp::Lt => ord == Ordering::Less,
        BinOp::Le => ord != Ordering::Greater,
        BinOp::Gt => ord == Ordering::Greater,
        BinOp::Ge => ord != Ordering::Less,
        _ => unreachable!("compare called with non-comparison op"),
    };
    CellValue::Bool(result)
}

/// The Excel-operator ordering: `coerce::compare`, but with the case-only
/// byte tie-break between two equal-under-fold texts collapsed to `Equal`.
fn excel_ordering(lhs: &CellValue, rhs: &CellValue) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    // Numbers equal at 15 significant digits are equal for every comparison
    // operator (sheet ADR 513; Excel-recorded `=0.1+0.2=0.3` TRUE,
    // `=0.1+0.2>=0.3` TRUE, `=0.1+0.2>0.3` FALSE).
    if let (CellValue::Number(a), CellValue::Number(b)) = (lhs, rhs) {
        if coerce::eq15(*a, *b) {
            return Ordering::Equal;
        }
    }
    // Text against text is the full fold (`"ß"="ss"`, `"Ａ"="a"`; sheet ADR
    // 533), with no tie-break.
    if let (CellValue::Text(a), CellValue::Text(b)) = (lhs, rhs) {
        return sheet_core::casefold::full::cmp(a, b);
    }
    coerce::compare(lhs, rhs)
}

/// How one function argument materializes: a ready scalar value, or an index
/// into the owned [`RangeBuf`] backing list (a range view is lent from it only
/// once the buffers are allocated, so borrows do not overlap allocation).
pub(crate) enum ArgPlan {
    Scalar(CellValue),
    BufAt(usize),
}

/// Whether `fid` is SUBTOTAL or AGGREGATE — the two aggregation functions that
/// EXCLUDE nested SUBTOTAL/AGGREGATE results from their ranges (ECMA-376
/// §18.17.7). The evaluator masks those cells at range materialization
/// (`plan_args`) so the pure kernels never double-count them.
fn is_subtotal_family(fid: FuncId) -> bool {
    matches!(sheet_core::funcs::meta(fid).name, "SUBTOTAL" | "AGGREGATE")
}

/// True when the cell at `cell` holds a formula whose ROOT call is itself a
/// SUBTOTAL or AGGREGATE — i.e. the cell IS a subtotal result, which an OUTER
/// SUBTOTAL/AGGREGATE must skip (the Excel nested-exclusion rule:
/// `SUBTOTAL(9, A1:A6)` where `A6 = SUBTOTAL(9, A1:A5)` sums A1:A5 ONCE, not
/// twice). Only the direct root is matched (the standard `=SUBTOTAL(...)`
/// total-row shape); a SUBTOTAL buried inside a larger expression
/// (`=SUBTOTAL(...)+1`) is NOT treated as a subtotal result, matching Excel's
/// documented behaviour. Reads the cell's stored formula by address — the same
/// model door `ISFORMULA` / `FORMULATEXT` use.
fn cell_is_subtotal_result(model: &SheetModel, cell: CellRef) -> bool {
    let Some(ws) = model.sheet(cell.sheet) else {
        return false;
    };
    let Some(c) = ws.cell(cell.row, cell.col) else {
        return false;
    };
    let Some(fid) = c.formula else {
        return false;
    };
    let Some(f) = model.formula(fid) else {
        return false;
    };
    matches!(&f.root, Expr::Func(ffid, _) if is_subtotal_family(*ffid))
}

fn row_is_hidden(model: &SheetModel, cell: CellRef) -> bool {
    model
        .sheet(cell.sheet)
        .is_some_and(|ws| ws.row_hidden(cell.row) || ws.filtered_rows.contains(&cell.row))
}

fn row_is_filtered(model: &SheetModel, cell: CellRef) -> bool {
    model
        .sheet(cell.sheet)
        .is_some_and(|ws| ws.filtered_rows.contains(&cell.row))
}

fn mask_nested_hidden(model: &SheetModel, cell: CellRef) -> bool {
    cell_is_subtotal_result(model, cell) || row_is_hidden(model, cell)
}

fn mask_nested_filtered(model: &SheetModel, cell: CellRef) -> bool {
    cell_is_subtotal_result(model, cell) || row_is_filtered(model, cell)
}

/// The cell mask a SUBTOTAL / AGGREGATE call applies to its references, or
/// `None` for any other function. The selector arguments are read here
/// (`SUBTOTAL(function_num, …)`, `AGGREGATE(function_num, options, …)`); an
/// unreadable one keeps the default mask and the kernel reports the error.
type CellMask = fn(&SheetModel, CellRef) -> bool;

fn subtotal_mask(
    model: &SheetModel,
    fid: FuncId,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> Option<CellMask> {
    let num_at = |i: usize| -> Option<f64> {
        let e = args.get(i)?;
        match eval(model, e, ctx, spills) {
            CellValue::Number(n) => Some(n.trunc()),
            CellValue::Empty => Some(0.0),
            v => coerce::to_number(&v).ok().map(f64::trunc),
        }
    };
    match sheet_core::funcs::meta(fid).name {
        "SUBTOTAL" => Some(if num_at(0).is_some_and(|n| n >= 101.0) {
            mask_nested_hidden
        } else {
            mask_nested_filtered
        }),
        "AGGREGATE" => {
            // Nested SUBTOTAL/AGGREGATE results are skipped under every
            // option, 4–7 included (Excel-recorded: AGGREGATE(9,4,…) over a
            // nested SUBTOTAL leaves it out).
            let opt = num_at(1).unwrap_or(0.0);
            Some(if matches!(opt as i64, 1 | 3 | 5 | 7) {
                mask_nested_hidden
            } else {
                cell_is_subtotal_result
            })
        }
        _ => None,
    }
}

/// Materialize a call's arguments into the owned [`RangeBuf`] backings plus a
/// parallel [`ArgPlan`] list. Shared by [`eval_func`] and [`eval_func_rich`] so
/// the scalar and array doors build their `&[Arg]` slice identically. The caller
/// lends views from `bufs` in a second pass (so `bufs` outlives every `Arg`).
fn plan_args<'m>(
    model: &'m SheetModel,
    fid: FuncId,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> (Vec<RangeBuf<'m>>, Vec<ArgPlan>) {
    let meta = sheet_core::funcs::meta(fid);
    let mut bufs: Vec<RangeBuf<'m>> = Vec::new();
    let mut plans: Vec<ArgPlan> = Vec::with_capacity(args.len());

    // SUBTOTAL / AGGREGATE EXCLUDE nested SUBTOTAL/AGGREGATE results from their
    // ranges (ECMA-376 §18.17.7). We mask those cells to blank HERE — at range
    // materialization, where the evaluator holds the model — so the pure
    // kernels stay pure (they just see blanks, which every inner aggregate
    // already skips). FINDING 3: pre-fix the kernel saw plain values and
    // double-counted nested subtotals (the only flagged scope limit that
    // returned a confidently-wrong scalar — `SUBTOTAL(9,A1:A6)` with a nested
    // A6 gave 30 instead of 15).
    //
    // The same door drops hidden rows (W3): SUBTOTAL 101–111 and AGGREGATE's
    // options 1/3/5/7 skip every hidden row, SUBTOTAL 1–11 the rows a filter
    // hid.
    let mask = subtotal_mask(model, fid, args, ctx, spills);
    let exclude_subtotals = mask.is_some();
    // Materialize a range, masking nested subtotal cells iff this is a
    // SUBTOTAL/AGGREGATE call. (A non-subtotal caller never pays the per-cell
    // formula lookup.)
    let materialize = |model: &'m SheetModel, r: RangeRef| -> RangeBuf<'m> {
        match mask {
            Some(m) => argview::materialize_range_masked(model, r, m),
            None => argview::materialize_range(model, r),
        }
    };

    for arg in args {
        // A formula-target name stands for its expression (`SUM(Arr)` with
        // `Arr = {1,2,3}`, `SUM(Dyn)` with `Dyn = OFFSET(…)`).
        let arg_c = deref_name(model, arg, ctx.current);
        let arg: &Expr = &arg_c;
        // An operator / scalar-function tree over an array operand is an
        // ARRAY argument (`SUM(A1:A3*2)`, `MIN(IF(ISNUMBER(r),r))`).
        if lift::needs_lift(model, arg) {
            match lift::eval_array(model, arg, ctx, spills) {
                FnResult::Array(grid) => {
                    bufs.push(RangeBuf::from_grid(ctx.current, grid));
                    plans.push(ArgPlan::BufAt(bufs.len() - 1));
                }
                FnResult::Scalar(v) => plans.push(ArgPlan::Scalar(v)),
            }
            continue;
        }
        match arg {
            Expr::Range(r) => {
                let resolved = resolve_range_for_arg(model, *r);
                bufs.push(materialize(model, resolved));
                plans.push(ArgPlan::BufAt(bufs.len() - 1));
            }
            // A defined-name that targets a range materializes as a range arg.
            Expr::Name(nid) => match name_range_target(model, *nid) {
                Some(r) => {
                    bufs.push(materialize(model, r));
                    plans.push(ArgPlan::BufAt(bufs.len() - 1));
                }
                None => plans.push(ArgPlan::Scalar(eval(model, arg, ctx, spills))),
            },
            // A spill reference `A1#` materializes the area it names as a range
            // argument (`sheet.calc.spill.ref-operator`); one that names no
            // area is the scalar `#REF!`.
            Expr::SpillRef(inner) => match spill_ref_target(model, spills, inner) {
                Some(r) => {
                    bufs.push(materialize(model, r));
                    plans.push(ArgPlan::BufAt(bufs.len() - 1));
                }
                None => plans.push(ArgPlan::Scalar(CellValue::Error(CellError::Ref))),
            },
            // A structured (table) reference materializes its resolved area as a
            // range argument (spec §6.4): `SUM(Table1[Amount])` resolves the
            // column's data range and aggregates it. An unresolvable table /
            // column degrades to the scalar `#REF!`/`#NAME?` the eval path emits.
            Expr::StructuredRef(s) => match resolve_structured_ref(model, s, ctx) {
                Ok(r) => {
                    bufs.push(materialize(model, r));
                    plans.push(ArgPlan::BufAt(bufs.len() - 1));
                }
                Err(e) => plans.push(ArgPlan::Scalar(CellValue::Error(e))),
            },
            // For ref_args functions, a bare cell ref becomes a 1x1 range
            // carrying its origin (ROW/COLUMN need the reference).
            Expr::Ref(r) if meta.ref_args => {
                bufs.push(argview::materialize_ref_1x1(model, *r));
                plans.push(ArgPlan::BufAt(bufs.len() - 1));
            }
            // SUBTOTAL/AGGREGATE: a bare single-cell ref that IS a nested
            // subtotal result is excluded too (not just cells inside a range
            // arg). Mask it to blank so the kernel skips it; otherwise it reads
            // as its scalar value. (FINDING 3 — `SUBTOTAL(9, A1:A3, A7)` with
            // `A7 = SUBTOTAL(...)` excludes A7.)
            // AGGREGATE's reference form needs the cell as a reference.
            Expr::Ref(r) if exclude_subtotals && meta.name == "AGGREGATE" => {
                bufs.push(materialize(model, RangeRef { start: *r, end: *r }));
                plans.push(ArgPlan::BufAt(bufs.len() - 1));
            }
            Expr::Ref(r) if exclude_subtotals => {
                let v = if mask.is_some_and(|m| m(model, *r)) {
                    CellValue::Empty
                } else {
                    argview::cell_value(model, *r)
                };
                plans.push(ArgPlan::Scalar(v));
            }
            // A NESTED dynamic-array result (`SUM(SEQUENCE(3))`,
            // `INDEX(VSTACK(…),2,1)`), an array literal (`SUM({1,2,3})`) or a
            // lambda call materializes its evaluated block as a range argument
            // (Wave 7): the kernel reads it through the same `RangeView` door
            // as a sheet range. Before this, a nested array reached the kernel
            // as the scalar door's `#VALUE!`.
            Expr::Func(ffid, fargs) if sheet_core::funcs::meta(*ffid).returns_array => {
                match eval_func_rich(model, *ffid, fargs, ctx, spills) {
                    FnResult::Array(grid) => {
                        bufs.push(RangeBuf::from_grid(ctx.current, grid));
                        plans.push(ArgPlan::BufAt(bufs.len() - 1));
                    }
                    FnResult::Scalar(v) => plans.push(ArgPlan::Scalar(v)),
                }
            }
            Expr::Array(rows) => match eval_array_literal(model, rows, ctx, spills) {
                FnResult::Array(grid) => {
                    bufs.push(RangeBuf::from_grid(ctx.current, grid));
                    plans.push(ArgPlan::BufAt(bufs.len() - 1));
                }
                FnResult::Scalar(v) => plans.push(ArgPlan::Scalar(v)),
            },
            Expr::Call(callee, cargs) => match lambda::eval_call(model, callee, cargs, ctx, spills)
            {
                FnResult::Array(grid) => {
                    bufs.push(RangeBuf::from_grid(ctx.current, grid));
                    plans.push(ArgPlan::BufAt(bufs.len() - 1));
                }
                FnResult::Scalar(v) => plans.push(ArgPlan::Scalar(v)),
            },
            // A reference-returning special form (OFFSET/INDIRECT) as an
            // argument materializes its RESOLVED range, so a range-aware outer
            // function (`SUM(OFFSET(A1,0,0,3,1))`) sees the whole area, not just
            // the top-left (M2 Phase A). An unresolvable target degrades to the
            // scalar `#REF!`/`#VALUE!` the special-form scalar path emits.
            // INDEX selecting a whole row/column (a 0 selector) and the
            // range operator between references are REFERENCE arguments.
            Expr::Func(ffid, fargs)
                if sheet_core::funcs::meta(*ffid).name == "INDEX"
                    && index_selects_vector(model, fargs, ctx, spills) =>
            {
                match eval_as_ref(model, arg, ctx, spills) {
                    Some(r) => {
                        bufs.push(materialize(model, r));
                        plans.push(ArgPlan::BufAt(bufs.len() - 1));
                    }
                    None => plans.push(ArgPlan::Scalar(eval(model, arg, ctx, spills))),
                }
            }
            Expr::Binary(BinOp::Range, _, _) => match eval_as_ref(model, arg, ctx, spills) {
                Some(r) => {
                    bufs.push(materialize(model, r));
                    plans.push(ArgPlan::BufAt(bufs.len() - 1));
                }
                None => plans.push(ArgPlan::Scalar(eval(model, arg, ctx, spills))),
            },
            Expr::Func(ffid, _) if sheet_core::funcs::meta(*ffid).special_form => {
                match eval_as_ref(model, arg, ctx, spills) {
                    Some(r) => {
                        bufs.push(materialize(model, r));
                        plans.push(ArgPlan::BufAt(bufs.len() - 1));
                    }
                    None => plans.push(ArgPlan::Scalar(eval(model, arg, ctx, spills))),
                }
            }
            // A 3D reference reaches a function that takes one as a stack of
            // views, one per sheet of the span, in sheet order — the kernels
            // of these aggregates are variadic over ranges, so the stack is
            // simply consecutive range arguments. Any other function: `#VALUE!`
            // (Excel-recorded: COUNTIF / ROWS over a 3D reference).
            Expr::Ref3D(r) if takes_3d(fid) => {
                for sheet in r.sheets.sheets() {
                    let c = CellRef { sheet, ..r.cell };
                    bufs.push(materialize(model, RangeRef { start: c, end: c }));
                    plans.push(ArgPlan::BufAt(bufs.len() - 1));
                }
            }
            Expr::Range3D(r) if takes_3d(fid) => {
                let n = r.range.normalized();
                for sheet in r.sheets.sheets() {
                    let one = RangeRef {
                        start: CellRef { sheet, ..n.start },
                        end: CellRef { sheet, ..n.end },
                    };
                    bufs.push(materialize(model, one));
                    plans.push(ArgPlan::BufAt(bufs.len() - 1));
                }
            }
            Expr::Ref3D(_) | Expr::Range3D(_) => {
                plans.push(ArgPlan::Scalar(CellValue::Error(CellError::Value)))
            }
            _ => plans.push(ArgPlan::Scalar(eval(model, arg, ctx, spills))),
        }
    }
    (bufs, plans)
}

/// Short-circuit evaluation for a `lazy_args` registry row (IF, IFS, IFERROR,
/// IFNA, CHOOSE, SWITCH — sheet ADR 513): evaluate the arguments that decide
/// which branch the call returns, in order, then hand the kernel the call
/// with every deciding argument replaced by its value and every branch it
/// will NOT return replaced by an omitted argument — so an untaken branch is
/// never evaluated (no cell read, no error, no volatile draw) while the
/// kernel's own semantics stay exactly as before. The dependency graph still
/// registers every branch (`extract_refs` walks the whole call), as Excel
/// does. `None` (evaluate eagerly) when a deciding argument is array-shaped:
/// the element-wise path decides per element.
fn lazy_args(
    model: &SheetModel,
    fid: FuncId,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> Option<Vec<Expr>> {
    let meta = sheet_core::funcs::meta(fid);
    if !meta.lazy_args {
        return None;
    }
    if args.len() < meta.min_args as usize || meta.max_args.is_some_and(|m| args.len() > m as usize)
    {
        return None;
    }
    let decide = |e: &Expr| -> Option<CellValue> {
        if lift::needs_lift(model, e) || lift::is_array_operand(model, e) {
            return None;
        }
        Some(eval(model, e, ctx, spills))
    };
    let lit = |v: CellValue| -> Expr {
        use sheet_core::ast::{LitValue, OrderedF64};
        match v {
            CellValue::Empty => Expr::Missing,
            CellValue::Number(n) => Expr::Lit(LitValue::Number(OrderedF64::new(n))),
            CellValue::Text(t) => Expr::Lit(LitValue::Text(t)),
            CellValue::Bool(b) => Expr::Lit(LitValue::Bool(b)),
            CellValue::Error(e) => Expr::Lit(LitValue::Error(e)),
        }
    };
    // The kernels' own condition rule (`coerce::to_bool`); `None` = the
    // condition is an error the kernel returns.
    let truthy = |v: &CellValue| -> Option<bool> { coerce::to_bool(v).ok() };
    let mut out: Vec<Expr> = args.to_vec();
    match meta.name {
        "IF" => {
            let c = decide(&args[0])?;
            let take = truthy(&c);
            out[0] = lit(c);
            match take {
                // The other branch is never returned.
                Some(true) if out.len() > 2 => out[2] = Expr::Missing,
                Some(false) => out[1] = Expr::Missing,
                // An error (or text) condition returns its error: no branch.
                None => {
                    for a in out.iter_mut().skip(1) {
                        *a = Expr::Missing;
                    }
                }
                _ => {}
            }
        }
        "IFERROR" | "IFNA" => {
            let v = decide(&args[0])?;
            let caught = match &v {
                CellValue::Error(e) => meta.name == "IFERROR" || *e == CellError::Na,
                _ => false,
            };
            out[0] = lit(v);
            if !caught {
                out[1] = Expr::Missing;
            }
        }
        "CHOOSE" => {
            let i = decide(&args[0])?;
            let pick = coerce::to_number(&i).ok().map(|n| n.trunc());
            out[0] = lit(i);
            for (k, a) in out.iter_mut().enumerate().skip(1) {
                if pick != Some(k as f64) {
                    *a = Expr::Missing;
                }
            }
        }
        // A dangling condition is the kernel's #N/A whatever it holds.
        "IFS" if !args.len().is_multiple_of(2) => return None,
        "IFS" => {
            // (cond, value) pairs: stop at the first TRUE condition.
            let mut k = 0;
            let mut done = false;
            while k + 1 < out.len() {
                if done {
                    out[k] = Expr::Missing;
                    out[k + 1] = Expr::Missing;
                } else {
                    let c = decide(&args[k])?;
                    match truthy(&c) {
                        Some(true) => done = true,
                        Some(false) => out[k + 1] = Expr::Missing,
                        None => {
                            // The kernel returns this error; nothing after it.
                            out[k + 1] = Expr::Missing;
                            done = true;
                        }
                    }
                    out[k] = lit(c);
                }
                k += 2;
            }
        }
        "SWITCH" => {
            // expr, (value, result) pairs, [default].
            let x = decide(&args[0])?;
            if matches!(x, CellValue::Error(_)) {
                for a in out.iter_mut().skip(1) {
                    *a = Expr::Missing;
                }
                out[0] = lit(x);
                return Some(out);
            }
            let pairs_end = 1 + (out.len() - 1) / 2 * 2;
            let mut matched = false;
            let mut k = 1;
            while k + 2 <= pairs_end {
                if matched {
                    out[k] = Expr::Missing;
                    out[k + 1] = Expr::Missing;
                } else {
                    let v = decide(&args[k])?;
                    let hit = !matches!(v, CellValue::Error(_))
                        && excel_ordering(&x, &v) == std::cmp::Ordering::Equal;
                    if !hit {
                        out[k + 1] = Expr::Missing;
                    } else {
                        matched = true;
                    }
                    out[k] = lit(v);
                }
                k += 2;
            }
            if matched && pairs_end < out.len() {
                out[pairs_end] = Expr::Missing;
            }
            out[0] = lit(x);
        }
        _ => return None,
    }
    Some(out)
}

/// Functions with an ARRAY-class parameter in Excel's legacy (pre-dynamic)
/// evaluation: an array expression passed to them is evaluated as an array
/// even in a formula entered without Ctrl+Shift+Enter (`SUMPRODUCT(A1:A3*2)`
/// is 12, recorded). Every other function reads such an argument by implicit
/// intersection in a legacy formula.
pub(crate) fn array_class(fid: FuncId) -> bool {
    let m = sheet_core::funcs::meta(fid);
    m.returns_array
        || m.special_form
        || matches!(
            m.name,
            "SUMPRODUCT"
                | "MMULT"
                | "MDETERM"
                | "MINVERSE"
                | "TRANSPOSE"
                | "FREQUENCY"
                | "LINEST"
                | "LOGEST"
                | "TREND"
                | "GROWTH"
                | "SUMX2MY2"
                | "SUMX2PY2"
                | "SUMXMY2"
                | "CORREL"
                | "COVAR"
                | "COVARIANCE.P"
                | "COVARIANCE.S"
                | "PEARSON"
                | "RSQ"
                | "SLOPE"
                | "INTERCEPT"
                | "STEYX"
                | "FORECAST"
                | "FORECAST.LINEAR"
                | "TTEST"
                | "T.TEST"
                | "CHITEST"
                | "CHISQ.TEST"
                | "FTEST"
                | "F.TEST"
                | "PROB"
                | "LOOKUP"
                | "INDEX"
                | "MATCH"
                | "XMATCH"
                | "XLOOKUP"
                | "VLOOKUP"
                | "HLOOKUP"
                | "LARGE"
                | "SMALL"
                | "PERCENTILE"
                | "PERCENTILE.INC"
                | "PERCENTILE.EXC"
                | "QUARTILE"
                | "QUARTILE.INC"
                | "QUARTILE.EXC"
                | "PERCENTRANK"
                | "PERCENTRANK.INC"
                | "PERCENTRANK.EXC"
                | "RANK"
                | "RANK.EQ"
                | "RANK.AVG"
                | "MODE"
                | "MODE.SNGL"
                | "MODE.MULT"
                | "IRR"
                | "MIRR"
                | "NPV"
                | "ROWS"
                | "COLUMNS"
                | "AREAS"
                | "AGGREGATE"
                | "TEXTJOIN"
                | "CONCAT"
        )
}

/// A 3D reference handed to a function that takes none: the call is
/// `#VALUE!` (Excel-recorded: `COUNTIF(Jan:Mar!A1,">0")`, `ROWS(Jan:Mar!A1:A3)`).
fn refuses_3d(fid: FuncId, args: &[Expr]) -> bool {
    !takes_3d(fid)
        && args
            .iter()
            .any(|a| matches!(a, Expr::Ref3D(_) | Expr::Range3D(_)))
}

/// The functions that accept a 3D reference (Microsoft's list for 3-D
/// references: the aggregates over values; the `.S`/`.P` names with their
/// older spellings). Excel-recorded in corpus/calc-model `3d-sum`.
fn takes_3d(fid: FuncId) -> bool {
    matches!(
        sheet_core::funcs::meta(fid).name,
        "SUM"
            | "AVERAGE"
            | "AVERAGEA"
            | "COUNT"
            | "COUNTA"
            | "MAX"
            | "MAXA"
            | "MIN"
            | "MINA"
            | "PRODUCT"
            | "STDEV"
            | "STDEVA"
            | "STDEVP"
            | "STDEVPA"
            | "STDEV.S"
            | "STDEV.P"
            | "VAR"
            | "VARA"
            | "VARP"
            | "VARPA"
            | "VAR.S"
            | "VAR.P"
    )
}

/// Lend the borrowing `&[Arg]` slice from `bufs`/`plans` (the second pass — see
/// [`plan_args`]). `bufs` MUST outlive the returned `Vec<Arg>`.
fn build_args<'a>(bufs: &'a [RangeBuf<'_>], plans: &[ArgPlan]) -> Vec<Arg<'a>> {
    plans
        .iter()
        .map(|p| match p {
            ArgPlan::Scalar(v) => Arg::Scalar(v.clone()),
            ArgPlan::BufAt(i) => Arg::Range(bufs[*i].view()),
        })
        .collect()
}

/// Evaluate a function call: materialize each argument, then dispatch through
/// the frozen `sheet_fn` table. Arity is enforced inside `dispatch`.
///
/// EVALUATOR SPECIAL FORMS (M2 Phase A) are intercepted FIRST: a function whose
/// registry row carries `special_form: true` reads the MODEL (a reference or a
/// cell's formula by address) and so cannot be a pure `fn(&[Arg], &EvalCtx)`
/// kernel. We handle it here — where the evaluator already holds the model —
/// BEFORE materializing args and calling `dispatch` (mirroring how `ref_args`
/// and ranges are already special-cased above). The pure dispatch door for
/// such a row returns `#NAME?`; it must never be reached.
fn eval_func(
    model: &SheetModel,
    fid: FuncId,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> CellValue {
    if sheet_core::funcs::meta(fid).special_form {
        return eval_special_form(model, fid, args, ctx, spills);
    }
    if refuses_3d(fid, args) {
        return CellValue::Error(CellError::Value);
    }
    let lazy = lazy_args(model, fid, args, ctx, spills);
    let args = lazy.as_deref().unwrap_or(args);
    let args = with_missing_defaults(fid, args);
    let (mut bufs, plans) = plan_args(model, fid, &args, ctx, spills);
    if let Fast::Value(v) = accel::try_eval(model, fid, &mut bufs, &plans) {
        return v;
    }
    let built = build_args(&bufs, &plans);
    sheet_fn::dispatch(fid, &built, ctx)
}

/// Omitted arguments (`F(a,,b)`, `F(a,)`) whose Excel meaning is "not given"
/// rather than "a blank" (round 2, Excel-recorded in `corpus/fn-corpus/refs`).
/// By default an [`Expr::Missing`] reaches the kernel as a blank, which is
/// Excel's rule for most functions (`IF(FALSE,1,)` is `0`, `AND(,TRUE)` is
/// FALSE, `SUM(1,,2)` is 3). For the parameters listed here Excel instead
/// applies the parameter's DEFAULT: a trailing run of them is dropped (the
/// kernel then sees the shorter call it already defaults), an inner one is
/// replaced by the default's literal value.
fn missing_default(name: &str, idx: usize) -> Option<sheet_core::ast::LitValue> {
    use sheet_core::ast::{LitValue, OrderedF64};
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
        _ => None,
    }
}

fn with_missing_defaults(fid: FuncId, args: &[Expr]) -> Cow<'_, [Expr]> {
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

/// Evaluate a function call through the RICH (array) door (spec §6.4). Same
/// argument materialization as [`eval_func`], but the result is a [`FnResult`]
/// (so a `returns_array` kernel's 2-D block survives to the spill engine).
fn eval_func_rich(
    model: &SheetModel,
    fid: FuncId,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> FnResult {
    // Special forms (M2 Phase A) intercept here too — they always ground to a
    // scalar (a single value, never a 2-D block in T1/T2).
    if sheet_core::funcs::meta(fid).special_form {
        // LET / LAMBDA and the lambda helpers (MAP, REDUCE, …) can yield a
        // block; the reference forms ground to a scalar.
        if let Some(r) = lambda::special_rich(model, fid, args, ctx, spills) {
            return r;
        }
        // CELL("width") spills its {width, is_default} pair; GROUPBY and
        // PIVOTBY build their blocks (eval/groupby.rs).
        let meta = sheet_core::funcs::meta(fid);
        let arity_ok = args.len() >= meta.min_args as usize
            && meta.max_args.is_none_or(|m| args.len() <= m as usize);
        match meta.name {
            "GROUPBY" if arity_ok => return groupby::groupby(model, args, ctx, spills),
            "PIVOTBY" if arity_ok => return groupby::pivotby(model, args, ctx, spills),
            _ => {}
        }
        if meta.name == "CELL" && args.len() >= meta.min_args as usize && args.len() <= 2 {
            return info::cell_rich(model, args, ctx, spills);
        }
        return FnResult::Scalar(eval_special_form(model, fid, args, ctx, spills));
    }
    if refuses_3d(fid, args) {
        return FnResult::Scalar(CellValue::Error(CellError::Value));
    }
    let lazy = lazy_args(model, fid, args, ctx, spills);
    let args = lazy.as_deref().unwrap_or(args);
    let args = with_missing_defaults(fid, args);
    let (mut bufs, plans) = plan_args(model, fid, &args, ctx, spills);
    if let Fast::Value(v) = accel::try_eval(model, fid, &mut bufs, &plans) {
        return FnResult::Scalar(v);
    }
    let built = build_args(&bufs, &plans);
    sheet_fn::dispatch_rich(fid, &built, ctx)
}

/// The area a spill reference `X#` names, as Excel answers it
/// (`sheet.calc.spill.ref-operator`, recorded from Excel 16 in
/// `corpus/xlsx-dynamic/spill-ref.excel.xlsx`):
///
/// - a live spill (or a legacy array formula's area) — that whole area;
/// - any other FORMULA cell — a plain formula, a one-cell spill, a blocked
///   spill — that one cell (`ROWS(X#)` is 1, a blocked spill's `#SPILL!`
///   reads through);
/// - an empty cell or a constant — no area (`None`): `#REF!` wherever it is
///   used, and `ISREF` is FALSE.
///
/// Only a bare cell reference is a valid anchor (T1).
pub(crate) fn spill_ref_target(
    model: &SheetModel,
    spills: &SpillState,
    inner: &Expr,
) -> Option<RangeRef> {
    let anchor = spill_anchor_of(inner)?;
    if let Some(rect) = spills.region_of(anchor) {
        return Some(spill_rect_to_range(rect));
    }
    let is_formula = model
        .sheet(anchor.sheet)
        .and_then(|ws| ws.cell(anchor.row, anchor.col))
        .is_some_and(|c| c.formula.is_some());
    is_formula.then_some(RangeRef {
        start: anchor,
        end: anchor,
    })
}

/// A [`crate::spill::SpillRect`] as a [`RangeRef`] for argument materialization.
fn spill_rect_to_range(rect: crate::spill::SpillRect) -> RangeRef {
    RangeRef {
        start: CellRef {
            sheet: rect.sheet,
            row: rect.row0,
            col: rect.col0,
            row_abs: false,
            col_abs: false,
        },
        end: CellRef {
            sheet: rect.sheet,
            row: rect.row1,
            col: rect.col1,
            row_abs: false,
            col_abs: false,
        },
    }
}

/// Evaluate an array literal `{1,2;3,4}` (or a legacy CSE array formula that
/// parsed to one) into a [`FnResult::Array`] (spec §6.4,
/// `sheet.calc.spill.cse-parse`). Each element is evaluated in scalar position;
/// ragged rows are NOT padded (the parser produces rectangular literals). An
/// empty literal is `#CALC!`.
fn eval_array_literal(
    model: &SheetModel,
    rows: &[Vec<Expr>],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> FnResult {
    if rows.is_empty() || rows.iter().all(|r| r.is_empty()) {
        return FnResult::Scalar(CellValue::Error(CellError::Calc));
    }
    let grid: Vec<Vec<CellValue>> = rows
        .iter()
        .map(|row| row.iter().map(|e| eval(model, e, ctx, spills)).collect())
        .collect();
    FnResult::Array(grid)
}

/// Resolve a `RangeRef` for argument materialization. A range whose start
/// sheet differs from its end sheet is malformed in T0; we use the start
/// sheet (the parser never produces a cross-sheet range, but stay total).
fn resolve_range_for_arg(_model: &SheetModel, r: RangeRef) -> RangeRef {
    r
}

/// If a defined name targets a range, return it (normalized); otherwise `None`
/// (a `Formula` name has no range-arg materialization in T0).
fn name_range_target(model: &SheetModel, nid: sheet_core::ast::NameId) -> Option<RangeRef> {
    match model.names.get(nid) {
        Some(def) => match &def.target {
            NameTarget::Range(r) => Some(r.normalized()),
            NameTarget::Formula(_) => None,
        },
        None => None,
    }
}

// ============================================================================
// Evaluator special forms (spec §13 M2 Phase A)
// ============================================================================
//
// OFFSET / INDIRECT / FORMULATEXT / ISFORMULA inherently READ THE MODEL (a
// reference, an address parsed at runtime, or a cell's formula source) and so
// cannot be pure `fn(&[Arg], &EvalCtx) -> CellValue` kernels. Rather than ripple
// a model reader through the FROZEN `EvalCtx` (rejected: it touches every
// kernel), they are handled HERE in the evaluator, which already holds the
// model. Registry rows carry `special_form: true`; `eval_func`/`eval_func_rich`
// intercept BEFORE materializing args + calling dispatch (the pure dispatch door
// returns `#NAME?` for these rows — it must never be reached).
//
// VOLATILITY: OFFSET and INDIRECT are `volatility: volatile` in the registry;
// `extract_refs` flags those names, so the dirty tracker recalcs cells using
// them every pass — the special-form path does not change that contract.

/// Dispatch a special-form function call against the model (M2 Phase A). Arity
/// is range-checked here (the pure dispatch door no longer guards these rows).
/// An arity violation is `#VALUE!`, matching the pure door's convention.
fn eval_special_form(
    model: &SheetModel,
    fid: FuncId,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> CellValue {
    let meta = sheet_core::funcs::meta(fid);
    if args.len() < meta.min_args as usize || meta.max_args.is_some_and(|m| args.len() > m as usize)
    {
        return CellValue::Error(CellError::Value);
    }
    // LET / LAMBDA / MAP / … in a scalar slot: a 1×1 block is its value, a
    // larger block is `#VALUE!` (the range-in-scalar ruling).
    if let Some(r) = lambda::special_rich(model, fid, args, ctx, spills) {
        return lambda::collapse(r);
    }
    match meta.name {
        "OFFSET" => eval_offset(model, args, ctx, spills),
        "INDIRECT" => eval_indirect(model, args, ctx, spills),
        "FORMULATEXT" => eval_formulatext(model, args, ctx),
        "ISFORMULA" => eval_isformula(model, args, ctx),
        // ISREF(value): TRUE iff the argument denotes a reference (a cell, a
        // range, a range-valued name, a structured or spill reference, or a
        // resolvable OFFSET/INDIRECT) — the same resolution special forms
        // use. A value, an array or an unresolvable INDIRECT is FALSE.
        "ISREF" => CellValue::Bool(eval_as_ref(model, &args[0], ctx, spills).is_some()),
        // The information forms that read the workbook (W3, eval/info.rs).
        "SHEET" => info::sheet(model, args, ctx, spills),
        "SHEETS" => info::sheets(model, args, ctx, spills),
        "INFO" => info::info(model, args, ctx, spills),
        "ISOMITTED" => info::isomitted(args),
        "AREAS" => info::areas(model, args, ctx, spills),
        "CELL" => lambda::collapse(info::cell_rich(model, args, ctx, spills)),
        "GROUPBY" => lambda::collapse(groupby::groupby(model, args, ctx, spills)),
        "PIVOTBY" => lambda::collapse(groupby::pivotby(model, args, ctx, spills)),
        // A registered special form with no handler is an internal invariant
        // break (a new `special_form: true` row landed without wiring eval).
        _ => CellValue::Error(CellError::Name),
    }
}

/// [`eval_as_ref`] for callers outside the evaluator: the area a
/// reference-shaped expression denotes (a range, a name, OFFSET, INDIRECT,
/// INDEX, a structured or spill reference), `None` for a value.
pub fn eval_as_reference(
    model: &SheetModel,
    expr: &Expr,
    ctx: &EvalCtx,
    spills: &SpillState,
) -> Option<RangeRef> {
    eval_as_ref(model, expr, ctx, spills)
}

/// Resolve an argument expression AS A REFERENCE (not a value): the building
/// block special forms need. Handles a bare cell ref, a range, a defined name
/// that targets a range, a structured (table) reference, a spill reference, and
/// a NESTED special form (`OFFSET`/`INDIRECT`) — so `OFFSET(INDIRECT("A1"),…)`
/// and `OFFSET(OFFSET(…),…)` resolve. Returns `None` for any expression that is
/// not reference-shaped (the caller maps that to the function's own error).
fn eval_as_ref(
    model: &SheetModel,
    expr: &Expr,
    ctx: &EvalCtx,
    spills: &SpillState,
) -> Option<RangeRef> {
    match expr {
        Expr::Ref(r) => Some(RangeRef { start: *r, end: *r }),
        Expr::Range(r) => Some(r.normalized()),
        Expr::Name(nid) => name_range_target(model, *nid).or_else(|| {
            let inner = deref_name(model, expr, ctx.current);
            if matches!(&*inner, Expr::Name(_)) {
                return None;
            }
            with_name_depth(None, || eval_as_ref(model, &inner, ctx, spills))
        }),
        Expr::StructuredRef(s) => resolve_structured_ref(model, s, ctx).ok(),
        Expr::SpillRef(inner) => spill_ref_target(model, spills, inner),
        // `a:b` between two references is the bounding box of both
        // (`$AC$15:INDEX($AC$15:$AC$114,n)` — a dynamic range in a name).
        Expr::Binary(BinOp::Range, a, b) => {
            let a = eval_as_ref(model, a, ctx, spills)?.normalized();
            let b = eval_as_ref(model, b, ctx, spills)?.normalized();
            if a.start.sheet != b.start.sheet {
                return None;
            }
            let mut start = a.start;
            let mut end = a.end;
            start.row = start.row.min(b.start.row);
            start.col = start.col.min(b.start.col);
            end.row = end.row.max(b.end.row);
            end.col = end.col.max(b.end.col);
            Some(RangeRef { start, end })
        }
        // INDEX returns a REFERENCE (Excel): the cell, or with a 0 row/col
        // the whole column/row of its range.
        Expr::Func(fid, fargs) if sheet_core::funcs::meta(*fid).name == "INDEX" => {
            index_target(model, fargs, ctx, spills)
        }
        // A nested reference-returning special form (OFFSET / INDIRECT).
        Expr::Func(fid, fargs) => {
            let meta = sheet_core::funcs::meta(*fid);
            if !meta.special_form {
                return None;
            }
            match meta.name {
                "OFFSET" => offset_target(model, fargs, ctx, spills).ok(),
                "INDIRECT" => indirect_target(model, fargs, ctx, spills).ok(),
                _ => None,
            }
        }
        _ => None,
    }
}

/// Whether an INDEX call selects more than one cell (a 0 row or column).
fn index_selects_vector(
    model: &SheetModel,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> bool {
    index_target(model, args, ctx, spills).is_some_and(|r| r.rows() > 1 || r.cols() > 1)
}

/// The reference `INDEX(reference, row, [col])` denotes: 1-based, a 0 (or
/// an omitted col on a 2-D range) selects the whole column/row. `None` when
/// the first argument is not a reference or an index is out of range.
fn index_target(
    model: &SheetModel,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> Option<RangeRef> {
    let base = eval_as_ref(model, args.first()?, ctx, spills)?.normalized();
    let (rows, cols) = (base.rows() as i64, base.cols() as i64);
    let a = arg_to_i64(model, args.get(1)?, ctx, spills).ok()?;
    let b = match args.get(2) {
        Some(e) => Some(arg_to_i64(model, e, ctx, spills).ok()?),
        None => None,
    };
    // One selector on a vector addresses its only axis.
    let (r, c) = match b {
        None if rows == 1 => (1, a),
        None if cols == 1 => (a, 1),
        None => (a, 0),
        Some(b) => (a, b),
    };
    if r < 0 || c < 0 || r > rows || c > cols {
        return None;
    }
    let mut start = base.start;
    let mut end = base.end;
    if r > 0 {
        start.row = base.start.row + (r - 1) as u32;
        end.row = start.row;
    }
    if c > 0 {
        start.col = base.start.col + (c - 1) as u32;
        end.col = start.col;
    }
    Some(RangeRef { start, end })
}

/// `OFFSET(reference, rows, cols, [height], [width])` (ECMA-376 §18.17.7,
/// VOLATILE). Resolves the base reference, shifts its top-left by `(rows, cols)`,
/// and optionally resizes to `height × width` (defaulting to the base shape).
/// Returns the resulting range's VALUE: the top-left cell for a single cell;
/// a multi-cell area in a scalar slot is `#VALUE!` (the range-in-scalar ruling —
/// a range-aware OUTER function instead receives the materialized range when
/// OFFSET is ITS argument, via `eval_as_ref`). `#REF!` when the target leaves
/// the sheet bounds.
fn eval_offset(model: &SheetModel, args: &[Expr], ctx: &EvalCtx, spills: &SpillState) -> CellValue {
    match offset_target(model, args, ctx, spills) {
        Ok(r) => range_value_scalar(model, r),
        Err(e) => CellValue::Error(e),
    }
}

/// Compute the `RangeRef` an `OFFSET(...)` call denotes (the shared core, also
/// used when OFFSET is nested under another reference function). Errors:
/// `#REF!` (unresolvable base, out-of-bounds target, non-positive height/width),
/// `#VALUE!` (a non-numeric rows/cols/height/width argument).
fn offset_target(
    model: &SheetModel,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> Result<RangeRef, CellError> {
    let base = eval_as_ref(model, &args[0], ctx, spills).ok_or(CellError::Ref)?;
    let base = base.normalized();
    let d_rows = arg_to_i64(model, &args[1], ctx, spills)?;
    let d_cols = arg_to_i64(model, &args[2], ctx, spills)?;
    // Optional height/width default to the base range's dimensions.
    // An omitted `OFFSET(r,0,0,,)` height/width is the default too.
    let height = match args.get(3) {
        Some(Expr::Missing) | None => base.rows() as i64,
        Some(e) => arg_to_i64(model, e, ctx, spills)?,
    };
    let width = match args.get(4) {
        Some(Expr::Missing) | None => base.cols() as i64,
        Some(e) => arg_to_i64(model, e, ctx, spills)?,
    };
    if height <= 0 || width <= 0 {
        return Err(CellError::Ref);
    }

    let new_top = base.start.row as i64 + d_rows;
    let new_left = base.start.col as i64 + d_cols;
    let new_bottom = new_top + height - 1;
    let new_right = new_left + width - 1;

    // Out of the grid (either corner) → #REF!.
    if new_top < 0
        || new_left < 0
        || new_bottom > sheet_core::MAX_ROW as i64
        || new_right > sheet_core::MAX_COL as i64
    {
        return Err(CellError::Ref);
    }

    let sheet = base.start.sheet;
    let target = RangeRef {
        start: CellRef {
            sheet,
            row: new_top as u32,
            col: new_left as u32,
            row_abs: false,
            col_abs: false,
        },
        end: CellRef {
            sheet,
            row: new_bottom as u32,
            col: new_right as u32,
            row_abs: false,
            col_abs: false,
        },
    };
    crate::dynref::resolved(target);
    Ok(target)
}

/// `INDIRECT(ref_text, [a1])` (ECMA-376 §18.17.7, VOLATILE). Evaluates `arg0`
/// to text, parses it as an A1 cell or range reference against the model, and
/// returns its value. `#REF!` on an unparseable address. The `a1` argument
/// defaults to TRUE (A1 style); `a1 = FALSE` (R1C1) is a documented T2
/// limitation → `#REF!`.
fn eval_indirect(
    model: &SheetModel,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> CellValue {
    match indirect_target(model, args, ctx, spills) {
        Ok(r) => range_value_scalar(model, r),
        Err(e) => CellValue::Error(e),
    }
}

/// Compute the `RangeRef` an `INDIRECT(...)` call denotes (shared with nesting).
/// `#REF!` for an unparseable address or an R1C1 (`a1 = FALSE`) request (T2
/// limitation); `#VALUE!` only via the text coercion of a hard error argument.
fn indirect_target(
    model: &SheetModel,
    args: &[Expr],
    ctx: &EvalCtx,
    spills: &SpillState,
) -> Result<RangeRef, CellError> {
    // Evaluate arg0 to a scalar; an error argument propagates.
    let v = eval(model, &args[0], ctx, spills);
    if let CellValue::Error(e) = v {
        return Err(e);
    }
    // The `a1` flag: default TRUE; FALSE reads an R1C1 address relative to
    // the formula's cell (W3).
    let mut r1c1 = false;
    if let Some(a1_expr) = args.get(1) {
        let a1v = eval(model, a1_expr, ctx, spills);
        if let CellValue::Error(e) = a1v {
            return Err(e);
        }
        if let Ok(n) = coerce::to_number(&a1v) {
            r1c1 = n == 0.0;
        }
    }
    let text = coerce::to_text(&v);
    let target = if r1c1 {
        parse_r1c1_reference(model, text.as_str(), ctx.current)
    } else {
        parse_a1_reference(model, text.as_str(), ctx.current.sheet)
    }
    .ok_or(CellError::Ref)?;
    crate::dynref::resolved(target);
    Ok(target)
}

/// Parse an A1 reference string (`"A1"`, `"A1:B3"`, `"Sheet2!A1"`, a
/// `"Sheet!A1:B3"` range) into a `RangeRef` against the model. The sheet prefix
/// is optional (defaults to `home`). Returns `None` for any unparseable form
/// (INDIRECT maps that to `#REF!`). R1C1 is not handled here (the caller rejects
/// `a1 = FALSE` first).
/// One R1C1 coordinate: `R`, `R5`, `R[-2]` (row) or the same with `C`.
/// `None` when the letter is absent; the inner `None` is an invalid one.
fn r1c1_part(s: &mut &str, letter: char, here: u32, max: u32) -> Option<Option<u32>> {
    let first = s.chars().next()?;
    if !first.eq_ignore_ascii_case(&letter) {
        return None;
    }
    *s = &s[1..];
    if let Some(rest) = s.strip_prefix('[') {
        let Some(close) = rest.find(']') else {
            return Some(None);
        };
        let Ok(off) = rest[..close].trim().parse::<i64>() else {
            return Some(None);
        };
        *s = &rest[close + 1..];
        let v = i64::from(here) + off;
        return Some((0..=i64::from(max)).contains(&v).then_some(v as u32));
    }
    let digits = s.chars().take_while(char::is_ascii_digit).count();
    if digits == 0 {
        return Some(Some(here));
    }
    let n: u32 = s[..digits].parse().ok()?;
    *s = &s[digits..];
    Some((1..=max + 1).contains(&n).then(|| n - 1))
}

/// Parse an R1C1 address (`R2C3`, `R[1]C[-1]`, `RC`, `R1:R3`, `C2`,
/// `Sheet2!R1C1:R2C2`) relative to `here` (INDIRECT with `a1` FALSE, W3).
/// A row-only part spans the whole row, a column-only part the column.
fn parse_r1c1_reference(model: &SheetModel, text: &str, here: CellRef) -> Option<RangeRef> {
    const MAX_ROW: u32 = 1_048_575;
    const MAX_COL: u32 = 16_383;
    let text = text.trim();
    let (sheet, addr) = match text.rsplit_once('!') {
        Some((name, rest)) => (model.sheet_id(&unquote_sheet(name))?, rest),
        None => (here.sheet, text),
    };
    // Each end: (row range, col range).
    let end = |part: &str| -> Option<((u32, u32), (u32, u32))> {
        let mut s = part.trim();
        let row = r1c1_part(&mut s, 'R', here.row, MAX_ROW);
        let col = r1c1_part(&mut s, 'C', here.col, MAX_COL);
        if !s.is_empty() || (row.is_none() && col.is_none()) {
            return None;
        }
        let rows = match row {
            Some(r) => {
                let r = r?;
                (r, r)
            }
            None => (0, MAX_ROW),
        };
        let cols = match col {
            Some(c) => {
                let c = c?;
                (c, c)
            }
            None => (0, MAX_COL),
        };
        Some((rows, cols))
    };
    let (a, b) = match addr.split_once(':') {
        Some((x, y)) => (end(x)?, end(y)?),
        None => {
            let e = end(addr)?;
            (e, e)
        }
    };
    let cell = |row, col| CellRef {
        sheet,
        row,
        col,
        row_abs: true,
        col_abs: true,
    };
    Some(
        RangeRef {
            start: cell(a.0 .0.min(b.0 .0), a.1 .0.min(b.1 .0)),
            end: cell(a.0 .1.max(b.0 .1), a.1 .1.max(b.1 .1)),
        }
        .normalized(),
    )
}

fn parse_a1_reference(model: &SheetModel, text: &str, home: SheetId) -> Option<RangeRef> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    // Split an optional `Sheet!` prefix (quoted or bare). Only the LAST `!`
    // separates the sheet from the address (sheet names may not contain `!`).
    let (sheet, addr) = match text.rsplit_once('!') {
        Some((name, rest)) => {
            let name = unquote_sheet(name);
            let sid = model.sheet_id(&name)?;
            (sid, rest)
        }
        None => (home, text),
    };
    // A range `A1:B3` or a single cell `A1`.
    if let Some((a, b)) = addr.split_once(':') {
        let (r0, c0, ra0, ca0) = sheet_core::parse_a1(a.trim())?;
        let (r1, c1, ra1, ca1) = sheet_core::parse_a1(b.trim())?;
        Some(RangeRef {
            start: CellRef {
                sheet,
                row: r0,
                col: c0,
                row_abs: ra0,
                col_abs: ca0,
            },
            end: CellRef {
                sheet,
                row: r1,
                col: c1,
                row_abs: ra1,
                col_abs: ca1,
            },
        })
    } else {
        let (row, col, row_abs, col_abs) = sheet_core::parse_a1(addr.trim())?;
        let c = CellRef {
            sheet,
            row,
            col,
            row_abs,
            col_abs,
        };
        Some(RangeRef { start: c, end: c })
    }
}

/// Strip the surrounding `'…'` of a quoted sheet name and unescape `''` → `'`.
fn unquote_sheet(name: &str) -> String {
    let name = name.trim();
    if name.len() >= 2 && name.starts_with('\'') && name.ends_with('\'') {
        name[1..name.len() - 1].replace("''", "'")
    } else {
        name.to_string()
    }
}

/// `FORMULATEXT(reference)` (Microsoft public docs). Resolves the argument to a
/// CellRef (the top-left of a multi-cell reference, Excel semantics), and returns
/// the cell's formula PRINTED with a leading `=`. `#N/A` if the cell holds no
/// formula (a literal or blank), and `#N/A` if the argument is not a reference.
fn eval_formulatext(model: &SheetModel, args: &[Expr], ctx: &EvalCtx) -> CellValue {
    let spills = SpillState::new();
    let Some(r) = eval_as_ref(model, &args[0], ctx, &spills) else {
        // FORMULATEXT of a non-reference is #N/A (Excel: #VALUE! for a literal;
        // ruling: #N/A — "the formula text is unavailable", documented).
        return CellValue::Error(CellError::Na);
    };
    let cell = r.normalized().start;
    let Some(ws) = model.sheet(cell.sheet) else {
        return CellValue::Error(CellError::Na);
    };
    let Some(c) = ws.cell(cell.row, cell.col) else {
        return CellValue::Error(CellError::Na);
    };
    let Some(fid) = c.formula else {
        return CellValue::Error(CellError::Na);
    };
    let Some(f) = model.formula(fid) else {
        return CellValue::Error(CellError::Na);
    };
    let names = ModelSheetNames { model };
    let mut text = String::with_capacity(1);
    text.push('=');
    text.push_str(&sheet_parser::print(f, cell.sheet, &names));
    CellValue::Text(text.into())
}

/// `ISFORMULA(reference)` (Microsoft public docs). Resolves the argument to a
/// CellRef and returns `TRUE` iff that cell stores a formula. A non-reference
/// argument is `#VALUE!` (Excel semantics for ISFORMULA of a non-reference).
fn eval_isformula(model: &SheetModel, args: &[Expr], ctx: &EvalCtx) -> CellValue {
    let spills = SpillState::new();
    let Some(r) = eval_as_ref(model, &args[0], ctx, &spills) else {
        return CellValue::Error(CellError::Value);
    };
    let cell = r.normalized().start;
    let is_formula = model
        .sheet(cell.sheet)
        .and_then(|ws| ws.cell(cell.row, cell.col))
        .map(|c| c.formula.is_some())
        .unwrap_or(false);
    CellValue::Bool(is_formula)
}

/// The scalar value of a resolved `RangeRef`: the top-left cell's value for a
/// single cell; a multi-cell area in a scalar slot is `#VALUE!` (the same
/// range-in-scalar ruling as `Expr::Range`). A range-aware OUTER function that
/// takes OFFSET/INDIRECT as an argument receives the whole range instead (via
/// `eval_as_ref` in `plan_args` — see the special-form arg handling).
fn range_value_scalar(model: &SheetModel, r: RangeRef) -> CellValue {
    let n = r.normalized();
    if n.rows() == 1 && n.cols() == 1 {
        argview::cell_value(model, n.start)
    } else {
        CellValue::Error(CellError::Value)
    }
}

/// Coerce a special-form numeric argument (rows/cols/height/width) to a
/// truncated `i64`. An error argument propagates; a non-numeric is `#VALUE!`.
/// (OFFSET truncates toward zero, Excel semantics.)
fn arg_to_i64(
    model: &SheetModel,
    expr: &Expr,
    ctx: &EvalCtx,
    spills: &SpillState,
) -> Result<i64, CellError> {
    let v = eval(model, expr, ctx, spills);
    if let CellValue::Error(e) = v {
        return Err(e);
    }
    let n = coerce::to_number(&v)?;
    Ok(n.trunc() as i64)
}

/// A [`sheet_parser::SheetNames`] view over the model, for FORMULATEXT's printer.
struct ModelSheetNames<'a> {
    model: &'a SheetModel,
}

impl sheet_parser::SheetNames for ModelSheetNames<'_> {
    fn sheet_name(&self, id: SheetId) -> Option<&str> {
        self.model.sheet(id).map(|ws| ws.name.as_str())
    }
    fn defined_name(&self, id: sheet_core::ast::NameId) -> Option<&str> {
        self.model.names.get(id).map(|d| d.name.as_str())
    }
}

/// The cell currently being evaluated — exposed for the engine to build the
/// per-cell [`EvalCtx`]. Kept here so the eval layer owns the convention.
pub fn ctx_for(model: &SheetModel, current: CellRef, now_serial: f64, rng_seed: u64) -> EvalCtx {
    EvalCtx::new(model.calc.date_system, current, now_serial, rng_seed)
        .with_locale(model.calc.locale)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sheet_core::ast::{LitValue, OrderedF64};
    use sheet_core::Cell;

    fn cr(row: u32, col: u32) -> CellRef {
        CellRef {
            sheet: 0,
            row,
            col,
            row_abs: false,
            col_abs: false,
        }
    }

    fn model() -> SheetModel {
        let mut m = SheetModel::new();
        m.add_sheet("Sheet1");
        m
    }

    fn set(m: &mut SheetModel, row: u32, col: u32, v: CellValue) {
        m.sheet_mut(0).unwrap().set_cell(
            row,
            col,
            Cell {
                value: v,
                ..Default::default()
            },
        );
    }

    fn ctx() -> EvalCtx {
        EvalCtx::new(sheet_core::DateSystem::Date1900, cr(0, 0), 0.0, 1)
    }

    /// An empty spill ledger — the resting state for non-spilling eval tests.
    fn spills() -> SpillState {
        SpillState::new()
    }

    fn num(n: f64) -> Expr {
        Expr::Lit(LitValue::Number(OrderedF64::new(n)))
    }

    #[test]
    fn arithmetic_and_div0() {
        let m = model();
        let s = spills();
        let add = Expr::Binary(BinOp::Add, Box::new(num(2.0)), Box::new(num(3.0)));
        assert_eq!(eval_expr(&m, &add, &ctx(), &s), CellValue::Number(5.0));
        let div = Expr::Binary(BinOp::Div, Box::new(num(1.0)), Box::new(num(0.0)));
        assert_eq!(
            eval_expr(&m, &div, &ctx(), &s),
            CellValue::Error(CellError::Div0)
        );
    }

    #[test]
    #[allow(non_snake_case)]
    fn arithmetic_overflow_is_num_error__feat__sheet_calc_engine() {
        let m = model();
        let s = spills();
        for (op, a, b) in [
            (BinOp::Mul, 1e308, 10.0),
            (BinOp::Add, f64::MAX, f64::MAX),
            (BinOp::Sub, -f64::MAX, f64::MAX),
            (BinOp::Div, 1e308, 1e-10),
        ] {
            let e = Expr::Binary(op, Box::new(num(a)), Box::new(num(b)));
            assert_eq!(
                eval_expr(&m, &e, &ctx(), &s),
                CellValue::Error(CellError::Num),
                "{op:?}"
            );
        }
        // The error is the operator's result, not only the stored one:
        // `1/(1E308*10)` is `#NUM!`, never 0.
        let inner = Expr::Binary(BinOp::Mul, Box::new(num(1e308)), Box::new(num(10.0)));
        let outer = Expr::Binary(BinOp::Div, Box::new(num(1.0)), Box::new(inner));
        assert_eq!(
            eval_expr(&m, &outer, &ctx(), &s),
            CellValue::Error(CellError::Num)
        );
    }

    #[test]
    fn pow_domain_rulings() {
        let m = model();
        let s = spills();
        let zz = Expr::Binary(BinOp::Pow, Box::new(num(0.0)), Box::new(num(0.0)));
        assert_eq!(
            eval_expr(&m, &zz, &ctx(), &s),
            CellValue::Error(CellError::Num)
        );
        let neg_frac = Expr::Binary(BinOp::Pow, Box::new(num(-2.0)), Box::new(num(0.5)));
        assert_eq!(
            eval_expr(&m, &neg_frac, &ctx(), &s),
            CellValue::Error(CellError::Num)
        );
        let ok = Expr::Binary(BinOp::Pow, Box::new(num(2.0)), Box::new(num(10.0)));
        assert_eq!(eval_expr(&m, &ok, &ctx(), &s), CellValue::Number(1024.0));
    }

    #[test]
    fn ref_reads_current_value_and_empty_is_zero() {
        let mut m = model();
        let s = spills();
        set(&mut m, 0, 0, CellValue::Number(7.0));
        let refa1 = Expr::Ref(cr(0, 0));
        assert_eq!(eval_expr(&m, &refa1, &ctx(), &s), CellValue::Number(7.0));
        // Empty ref in arithmetic coerces to 0.
        let add = Expr::Binary(
            BinOp::Add,
            Box::new(Expr::Ref(cr(5, 5))),
            Box::new(num(1.0)),
        );
        assert_eq!(eval_expr(&m, &add, &ctx(), &s), CellValue::Number(1.0));
    }

    #[test]
    fn comparison_excel_text_equality() {
        let m = model();
        let s = spills();
        let eq = Expr::Binary(
            BinOp::Eq,
            Box::new(Expr::Lit(LitValue::Text("ABC".into()))),
            Box::new(Expr::Lit(LitValue::Text("abc".into()))),
        );
        // Text equality is case-insensitive in Excel.
        assert_eq!(eval_expr(&m, &eq, &ctx(), &s), CellValue::Bool(true));
    }

    #[test]
    fn concat_coerces_to_text() {
        let m = model();
        let s = spills();
        let cat = Expr::Binary(
            BinOp::Concat,
            Box::new(num(1.0)),
            Box::new(Expr::Lit(LitValue::Text("x".into()))),
        );
        assert_eq!(eval_expr(&m, &cat, &ctx(), &s), CellValue::from("1x"));
    }

    #[test]
    fn range_in_scalar_position_intersects() {
        // A range where one value is expected: implicit intersection with the
        // formula's row (the ctx cell is A1, inside A1:A3), else #VALUE!.
        let mut m = model();
        let s = spills();
        set(&mut m, 0, 0, CellValue::Number(7.0));
        let rng = Expr::Range(RangeRef {
            start: cr(0, 0),
            end: cr(2, 0),
        });
        assert_eq!(eval_expr(&m, &rng, &ctx(), &s), CellValue::Number(7.0));
        let off = Expr::Range(RangeRef {
            start: cr(3, 0),
            end: cr(5, 0),
        });
        assert_eq!(
            eval_expr(&m, &off, &ctx(), &s),
            CellValue::Error(CellError::Value)
        );
    }

    #[test]
    fn func_sum_over_range() {
        let mut m = model();
        let s = spills();
        set(&mut m, 0, 0, CellValue::Number(1.0));
        set(&mut m, 1, 0, CellValue::Number(2.0));
        set(&mut m, 2, 0, CellValue::Number(3.0));
        let fid = sheet_core::funcs::lookup_func("SUM").unwrap();
        let call = Expr::Func(
            fid,
            vec![Expr::Range(RangeRef {
                start: cr(0, 0),
                end: cr(2, 0),
            })],
        );
        assert_eq!(eval_expr(&m, &call, &ctx(), &s), CellValue::Number(6.0));
    }

    #[test]
    fn error_propagation_left_first() {
        let mut m = model();
        let s = spills();
        set(&mut m, 0, 0, CellValue::Error(CellError::Div0));
        set(&mut m, 0, 1, CellValue::Error(CellError::Na));
        let add = Expr::Binary(
            BinOp::Add,
            Box::new(Expr::Ref(cr(0, 0))),
            Box::new(Expr::Ref(cr(0, 1))),
        );
        assert_eq!(
            eval_expr(&m, &add, &ctx(), &s),
            CellValue::Error(CellError::Div0)
        );
    }

    #[test]
    fn array_literal_evaluates_to_array() {
        // `{1,2;3,4}` evaluates element-wise to a 2x2 FnResult::Array
        // (sheet.calc.spill.cse-parse — legacy CSE arrays use this path too).
        let m = model();
        let s = spills();
        let lit = Expr::Array(vec![vec![num(1.0), num(2.0)], vec![num(3.0), num(4.0)]]);
        assert!(expr_spills(&lit));
        match eval_expr_rich(&m, &lit, &ctx(), &s) {
            FnResult::Array(grid) => {
                assert_eq!(grid.len(), 2);
                assert_eq!(
                    grid[0],
                    vec![CellValue::Number(1.0), CellValue::Number(2.0)]
                );
                assert_eq!(
                    grid[1],
                    vec![CellValue::Number(3.0), CellValue::Number(4.0)]
                );
            }
            other => panic!("expected Array, got {other:?}"),
        }
    }

    #[test]
    fn expr_spills_detects_array_roots_only() {
        // A returns_array function root spills; a scalar function root does not.
        let seq = sheet_core::funcs::lookup_func("SEQUENCE").unwrap();
        let sum = sheet_core::funcs::lookup_func("SUM").unwrap();
        assert!(expr_spills(&Expr::Func(seq, vec![])));
        assert!(!expr_spills(&Expr::Func(sum, vec![])));
        assert!(!expr_spills(&num(1.0)));
    }

    // ---- Structured (table) references (spec §6.4, tables track) ----

    use sheet_core::ast::TableArea;
    use sheet_core::Table;

    /// A model with `Sales` on sheet 0: header row at row 0, data rows 1..=3,
    /// columns [Region, Units, Total] in cols A..C. Cells seeded with numbers.
    fn table_model() -> SheetModel {
        let mut m = model();
        // Header labels (row 0) + data (rows 1..3).
        set(&mut m, 0, 0, CellValue::from("Region"));
        set(&mut m, 0, 1, CellValue::from("Units"));
        set(&mut m, 0, 2, CellValue::from("Total"));
        for (i, (u, t)) in [(10.0, 100.0), (20.0, 200.0), (30.0, 300.0)]
            .iter()
            .enumerate()
        {
            let r = 1 + i as u32;
            set(&mut m, r, 0, CellValue::from("R"));
            set(&mut m, r, 1, CellValue::Number(*u));
            set(&mut m, r, 2, CellValue::Number(*t));
        }
        let table = Table {
            name: "Sales".into(),
            range: RangeRef {
                start: cr(0, 0),
                end: cr(3, 2),
            }, // A1:C4 (header + 3 data rows)
            columns: vec!["Region".into(), "Units".into(), "Total".into()],
            header_row: true,
            totals_row: false,
            style_name: None,
        };
        m.sheet_mut(0).unwrap().tables.push(table);
        m
    }

    fn sref(table: &str, area: TableArea, col: Option<&str>) -> Expr {
        Expr::StructuredRef(StructuredRef {
            table: table.into(),
            area,
            col_start: col.map(Into::into),
            col_end: None,
        })
    }

    #[test]
    fn structured_ref_column_sum() {
        // SUM(Sales[Units]) over the data body (rows 1..=3) = 60.
        let m = table_model();
        let s = spills();
        let fid = sheet_core::funcs::lookup_func("SUM").unwrap();
        let call = Expr::Func(fid, vec![sref("Sales", TableArea::Data, Some("Units"))]);
        assert_eq!(eval_expr(&m, &call, &ctx(), &s), CellValue::Number(60.0));
        // The Total column sums to 600.
        let call2 = Expr::Func(fid, vec![sref("Sales", TableArea::Data, Some("Total"))]);
        assert_eq!(eval_expr(&m, &call2, &ctx(), &s), CellValue::Number(600.0));
    }

    #[test]
    fn structured_ref_data_excludes_header() {
        // The Data area excludes the header row: COUNT(Sales[Units]) counts only
        // the 3 numeric data cells (the header "Units" text is not counted).
        let m = table_model();
        let s = spills();
        let fid = sheet_core::funcs::lookup_func("COUNT").unwrap();
        let call = Expr::Func(fid, vec![sref("Sales", TableArea::Data, Some("Units"))]);
        assert_eq!(eval_expr(&m, &call, &ctx(), &s), CellValue::Number(3.0));
    }

    #[test]
    fn structured_ref_thisrow_intersects_current_row() {
        // `[@Units]` evaluated at row 2 reads the single data cell (row 2, col 1)
        // = 20. The empty table name is resolved from the formula's own cell.
        let m = table_model();
        let s = spills();
        let ctx_row2 = EvalCtx::new(sheet_core::DateSystem::Date1900, cr(2, 5), 0.0, 1);
        let e = sref("", TableArea::ThisRow, Some("Units"));
        assert_eq!(eval_expr(&m, &e, &ctx_row2, &s), CellValue::Number(20.0));
    }

    #[test]
    fn structured_ref_thisrow_outside_table_is_value_error() {
        // `[@Units]` evaluated at a row OUTSIDE the table data body → #VALUE!.
        let m = table_model();
        let s = spills();
        // Row 0 is the header (not data); row 9 is below the table.
        let e = sref("", TableArea::ThisRow, Some("Units"));
        let ctx_hdr = EvalCtx::new(sheet_core::DateSystem::Date1900, cr(0, 5), 0.0, 1);
        assert_eq!(
            eval_expr(&m, &e, &ctx_hdr, &s),
            CellValue::Error(CellError::Value)
        );
        let ctx_below = EvalCtx::new(sheet_core::DateSystem::Date1900, cr(9, 5), 0.0, 1);
        assert_eq!(
            eval_expr(&m, &e, &ctx_below, &s),
            CellValue::Error(CellError::Value)
        );
    }

    #[test]
    fn structured_ref_multicell_in_scalar_is_value_error() {
        // A multi-row column in a SCALAR slot is #VALUE! (range-in-scalar ruling).
        let m = table_model();
        let s = spills();
        let e = sref("Sales", TableArea::Data, Some("Units"));
        assert_eq!(
            eval_expr(&m, &e, &ctx(), &s),
            CellValue::Error(CellError::Value)
        );
    }

    #[test]
    fn structured_ref_unknown_table_is_name_error() {
        let m = table_model();
        let s = spills();
        let e = sref("Nope", TableArea::Data, Some("Units"));
        assert_eq!(
            eval_expr(&m, &e, &ctx(), &s),
            CellValue::Error(CellError::Name)
        );
    }

    #[test]
    fn structured_ref_unknown_column_is_ref_error() {
        let m = table_model();
        let s = spills();
        let fid = sheet_core::funcs::lookup_func("SUM").unwrap();
        let call = Expr::Func(fid, vec![sref("Sales", TableArea::Data, Some("Missing"))]);
        assert_eq!(
            eval_expr(&m, &call, &ctx(), &s),
            CellValue::Error(CellError::Ref)
        );
    }

    #[test]
    fn structured_ref_headers_area_reads_header_cell() {
        // Sales[[#Headers],[Units]] is the single header cell (row 0, col 1).
        let m = table_model();
        let s = spills();
        let e = sref("Sales", TableArea::Headers, Some("Units"));
        assert_eq!(eval_expr(&m, &e, &ctx(), &s), CellValue::from("Units"));
    }
}
