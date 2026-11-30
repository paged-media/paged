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

//! Argument coercion — the cross-engine hot zone (spec §7). This is where
//! most Excel/LibreOffice incompatibilities live, so each rule carries its
//! own registry row in `registry/features/coerce.yaml` and a golden corpus
//! under `corpus/fn-corpus/coerce/`. Family kernels call these instead of
//! re-deriving conversion behavior, so the rulings are stated once.
//!
//! The conversions are deliberately *total* in their failure mode: a number
//! coercion that cannot succeed returns the Excel error code
//! ([`CellError::Value`] for un-parseable text), and any [`CellValue::Error`]
//! input passes straight through (first-error-wins, §"error propagation").

use compact_str::CompactString;
use sheet_core::{CellError, CellValue};

use crate::arg::Arg;

/// `x` rounded to Excel's 15 significant decimal digits — the precision at
/// which Excel's `=`/`<>`/`<`/`>` operators and the criteria of COUNTIF /
/// SUMIF compare numbers (sheet ADR 513; Excel-recorded:
/// `=0.1+0.2=0.3` is TRUE, `=1+1E-15=1` TRUE, `=1+1E-14=1` FALSE). MATCH,
/// VLOOKUP and XMATCH do NOT use it (recorded: an exact match of
/// `0.1+0.2` against `0.3` is `#N/A`). Non-finite values are returned as is.
pub fn round15(x: f64) -> f64 {
    if x == 0.0 || !x.is_finite() {
        return x;
    }
    format!("{x:.14e}").parse().unwrap_or(x)
}

/// Whether two numbers are equal at 15 significant digits ([`round15`]).
pub fn eq15(a: f64, b: f64) -> bool {
    if a == b {
        return true;
    }
    // Quick reject: farther apart than any 15-digit rounding can bridge.
    let scale = a.abs().max(b.abs());
    if (a - b).abs() > scale * 1e-14 {
        return false;
    }
    round15(a) == round15(b)
}

/// Coerce a value to a number (registry `sheet.fn.coerce.to-number`).
///
/// Rulings (ECMA-376 implicit conversion; OpenFormula §6.3):
/// - [`CellValue::Empty`] → `0.0` (a blank cell is numeric zero in math).
/// - [`CellValue::Bool`] → `1.0` / `0.0`.
/// - [`CellValue::Number`] → itself.
/// - [`CellValue::Text`] → trim ASCII whitespace, then parse as `f64`.
///   Accepts a leading `+`, an `e`/`E` exponent (`"1e5"`), and plain
///   decimals. **T0 rejects thousands separators** (`"1,000"` → `#VALUE!`)
///   and currency/percent decoration — those are number-format concerns, not
///   coercion. The empty/whitespace-only string is `#VALUE!`, not `0`.
/// - [`CellValue::Error`] → that same error (propagates).
pub fn to_number(v: &CellValue) -> Result<f64, CellError> {
    match v {
        CellValue::Empty => Ok(0.0),
        CellValue::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
        CellValue::Number(n) => Ok(*n),
        CellValue::Error(e) => Err(*e),
        CellValue::Text(t) => parse_number_text(t).ok_or(CellError::Value),
    }
}

/// Parse the textual form of a number per the T0 [`to_number`] ruling. The
/// gate is Rust's own `f64::from_str` over the trimmed string, which already
/// accepts `+1`, `1e5`, `.5`, `1.`, and `inf`/`nan` spellings — so we
/// additionally **reject** the non-Excel spellings (`inf`, `nan`,
/// hex/underscore literals) that Rust would otherwise swallow. Thousands
/// separators are absent by construction (a `,` fails the parse).
fn parse_number_text(t: &str) -> Option<f64> {
    let s = t.trim();
    if s.is_empty() {
        return None;
    }
    // Reject Rust-only spellings that Excel does not treat as numbers.
    // (Excel surfaces `inf`/`nan`/underscored/hex text as #VALUE!.)
    let probe = s.strip_prefix(['+', '-']).unwrap_or(s);
    let head = probe.as_bytes().first().copied();
    let numeric_head = matches!(head, Some(b'0'..=b'9') | Some(b'.'));
    if !numeric_head {
        return None;
    }
    if s.bytes().any(|b| b == b'_') {
        return None;
    }
    s.parse::<f64>().ok().filter(|n| n.is_finite())
}

/// Coerce a value to its General text form (registry `sheet.fn.coerce.to-text`).
///
/// Rulings (ECMA-376 implicit conversion):
/// - [`CellValue::Empty`] → `""`.
/// - [`CellValue::Bool`] → `"TRUE"` / `"FALSE"` (the literal tokens).
/// - [`CellValue::Number`] → the **General** representation (see
///   [`general_number_text`]). This is the same contract the FMT track's
///   `sheet_format::format_general` realizes for display; coercion keeps a
///   self-contained copy so `sheet-fn` is independently testable (D-6,
///   15-significant-digit display).
/// - [`CellValue::Text`] → itself.
/// - [`CellValue::Error`] → its display token (`"#VALUE!"`, …). A function
///   that text-coerces an error has usually already short-circuited via
///   [`first_error`]; this branch keeps the conversion total.
pub fn to_text(v: &CellValue) -> CompactString {
    match v {
        CellValue::Empty => CompactString::default(),
        CellValue::Bool(b) => CompactString::new(if *b { "TRUE" } else { "FALSE" }),
        CellValue::Number(n) => general_number_text(*n),
        CellValue::Text(t) => t.clone(),
        CellValue::Error(e) => CompactString::new(e.as_str()),
    }
}

/// Coerce a value to a boolean (registry `sheet.fn.coerce.to-bool`).
///
/// Rulings (ECMA-376 implicit conversion):
/// - [`CellValue::Bool`] → itself.
/// - [`CellValue::Number`] → `n != 0.0` (so `0`/`-0` are FALSE; everything
///   else TRUE).
/// - [`CellValue::Text`] → `"TRUE"`/`"FALSE"` case-insensitively, after
///   trimming; any other text → `#VALUE!`. (Excel does **not** read numeric
///   text like `"1"` as a boolean — only the two literal words.)
/// - [`CellValue::Empty`] → `false`.
/// - [`CellValue::Error`] → that error (propagates).
pub fn to_bool(v: &CellValue) -> Result<bool, CellError> {
    match v {
        CellValue::Bool(b) => Ok(*b),
        CellValue::Number(n) => Ok(*n != 0.0),
        CellValue::Empty => Ok(false),
        CellValue::Error(e) => Err(*e),
        CellValue::Text(t) => {
            let s = t.trim();
            if s.eq_ignore_ascii_case("TRUE") {
                Ok(true)
            } else if s.eq_ignore_ascii_case("FALSE") {
                Ok(false)
            } else {
                Err(CellError::Value)
            }
        }
    }
}

/// First-error-wins propagation over a kernel's argument list (registry
/// `sheet.fn.coerce.error-propagation`).
///
/// Scans **scalar** arguments left-to-right and returns the first
/// [`CellValue::Error`] it finds. **Ranges are deliberately NOT scanned**:
/// aggregation functions (`COUNT`, `SUM`, `AVERAGE`, …) accept ranges that
/// may contain error cells without the whole call failing — error handling
/// inside a range is per-function (e.g. `SUM` *does* propagate, `COUNT` does
/// not), so it cannot live in this shared pre-pass. Kernels that want the
/// "any error anywhere fails" behavior iterate their ranges and call
/// [`to_number`] (which propagates) themselves. This keeps COUNT-style
/// semantics correct by construction (spec §7).
pub fn first_error(args: &[Arg]) -> Option<CellError> {
    for a in args {
        if let Arg::Scalar(CellValue::Error(e)) = a {
            return Some(*e);
        }
    }
    None
}

/// The cross-type order RULING (registry `sheet.fn.coerce.comparison`).
///
/// Excel orders values *across* types: **Number < Text < Bool**. Within a
/// type:
/// - Numbers compare numerically (NaN folds to `Equal` against itself — it
///   should never reach storage, but the order stays total).
/// - Text compares by Excel's collation ([`sheet_core::collate`], sheet ADR
///   533): case, width and kana type aside, accents counted. Two different
///   texts can be `Equal` (`"a"` and `"A"`, `"ß"` and `"ss"`), so this is a
///   total preorder; a stable sort keeps them in their first order, as
///   Excel's `SORT` does.
/// - Bools order `false < true`.
///
/// [`CellValue::Empty`] is not its own rank: it **coerces to the peer's
/// type** — `0` against a Number, `""` against Text, `false` against a Bool,
/// and (Empty vs Empty) compares equal. [`CellValue::Error`] has no place in
/// an ordering (it short-circuits upstream); it is parked at the very end so
/// the function stays total.
pub fn compare(a: &CellValue, b: &CellValue) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    use CellValue::*;

    // Resolve Empty against the other operand's type, so the type-rank and
    // within-type comparisons below see a concrete peer.
    fn rank(v: &CellValue) -> u8 {
        match v {
            CellValue::Number(_) => 0,
            CellValue::Text(_) => 1,
            CellValue::Bool(_) => 2,
            CellValue::Error(_) => 3,
            // Empty has no intrinsic rank; callers resolve it first.
            CellValue::Empty => u8::MAX,
        }
    }

    match (a, b) {
        // Empty vs Empty: equal.
        (Empty, Empty) => Ordering::Equal,
        // Empty coerces to the peer's type.
        (Empty, Number(_)) => Number(0.0).partial_cmp_total(b),
        (Number(_), Empty) => a.partial_cmp_total(&Number(0.0)),
        (Empty, Text(_)) => Text(CompactString::default()).cmp_text(b),
        (Text(_), Empty) => a.cmp_text(&Text(CompactString::default())),
        (Empty, Bool(_)) => Bool(false).cmp_bool(b),
        (Bool(_), Empty) => a.cmp_bool(&Bool(false)),
        // Empty vs Error: park errors last.
        (Empty, Error(_)) => Ordering::Less,
        (Error(_), Empty) => Ordering::Greater,

        // Same concrete type: within-type order.
        (Number(_), Number(_)) => a.partial_cmp_total(b),
        (Text(_), Text(_)) => a.cmp_text(b),
        (Bool(x), Bool(y)) => x.cmp(y),
        (Error(x), Error(y)) => (*x as u8).cmp(&(*y as u8)),

        // Cross type: by the Number<Text<Bool<Error rank.
        _ => rank(a).cmp(&rank(b)),
    }
}

// Small within-type comparison helpers kept private to `compare`'s ruling.
trait CompareExt {
    fn partial_cmp_total(&self, other: &CellValue) -> std::cmp::Ordering;
    fn cmp_text(&self, other: &CellValue) -> std::cmp::Ordering;
    fn cmp_bool(&self, other: &CellValue) -> std::cmp::Ordering;
}

impl CompareExt for CellValue {
    fn partial_cmp_total(&self, other: &CellValue) -> std::cmp::Ordering {
        let x = match self {
            CellValue::Number(n) => *n,
            _ => 0.0,
        };
        let y = match other {
            CellValue::Number(n) => *n,
            _ => 0.0,
        };
        x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal)
    }
    fn cmp_text(&self, other: &CellValue) -> std::cmp::Ordering {
        let x = match self {
            CellValue::Text(t) => t.as_str(),
            _ => "",
        };
        let y = match other {
            CellValue::Text(t) => t.as_str(),
            _ => "",
        };
        // The collation of the comparison operators (sheet ADR 533): `ä`
        // between `a` and `b`, `ß` as `ss`, case, width and kana type aside;
        // no tie-break, so a stable sort keeps equal texts in their order.
        sheet_core::collate::cmp(x, y)
    }
    fn cmp_bool(&self, other: &CellValue) -> std::cmp::Ordering {
        let x = matches!(self, CellValue::Bool(true));
        let y = matches!(other, CellValue::Bool(true));
        x.cmp(&y)
    }
}

/// Render an `f64` as Excel converts a number to text — `CONCAT(x)`, `x&""`,
/// `LEN(x)` (D-6: 15 significant digits). Excel-recorded
/// (`corpus/fn-corpus/text3/arraytotext.golden.tsv`, the `cc-`/`cd-` cases):
///
/// - the value is rounded to 15 significant digits;
/// - it is written in fixed notation, trailing zeros trimmed, while that
///   takes at most 20 characters (sign not counted): `0.0000000001`,
///   `10000000000000000000`, `123456789012345000`;
/// - beyond that in `d.dddE±XX` form: `1E+20`, `1E-19`,
///   `1.23456789012345E-07`.
///
/// This is not the cell display's General format (that one fits a column
/// width: `TEXT(1E-10,"General")` is `1E-10`), which lives in `sheet-format`.
/// Non-finite values (never stored) map to `#NUM!` so the conversion is total.
fn general_number_text(n: f64) -> CompactString {
    if !n.is_finite() {
        return CompactString::new(CellError::Num.as_str());
    }
    CompactString::new(number_text(n, 20))
}

/// `n` with 15 significant digits: fixed notation while it fits
/// `max_fixed` characters (sign excluded), scientific beyond. Shared with
/// the complex-number text form (which allows 21).
pub(crate) fn number_text(n: f64, max_fixed: usize) -> String {
    if n == 0.0 {
        // Collapses -0.0 to "0".
        return "0".to_string();
    }
    let sci = format!("{:.14e}", n.abs());
    let (mant, exp) = sci.split_once('e').unwrap_or((sci.as_str(), "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let digits: String = mant.chars().filter(|c| c.is_ascii_digit()).collect();
    let digits = digits.trim_end_matches('0');
    let digits = if digits.is_empty() { "0" } else { digits };
    let neg = if n < 0.0 { "-" } else { "" };
    let fixed = if exp >= 0 {
        let e = exp as usize;
        if digits.len() <= e + 1 {
            format!("{digits}{}", "0".repeat(e + 1 - digits.len()))
        } else {
            format!("{}.{}", &digits[..=e], &digits[e + 1..])
        }
    } else {
        format!("0.{}{digits}", "0".repeat((-exp - 1) as usize))
    };
    if fixed.len() <= max_fixed {
        return format!("{neg}{fixed}");
    }
    let m = if digits.len() > 1 {
        format!("{}.{}", &digits[..1], &digits[1..])
    } else {
        digits.to_string()
    };
    let es = if exp < 0 { '-' } else { '+' };
    format!("{neg}{m}E{es}{:02}", exp.abs())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn num(n: f64) -> CellValue {
        CellValue::Number(n)
    }
    fn txt(s: &str) -> CellValue {
        CellValue::from(s)
    }

    #[test]
    fn to_number_basic() {
        assert_eq!(to_number(&CellValue::Empty), Ok(0.0));
        assert_eq!(to_number(&CellValue::Bool(true)), Ok(1.0));
        assert_eq!(to_number(&CellValue::Bool(false)), Ok(0.0));
        assert_eq!(to_number(&num(3.5)), Ok(3.5));
        assert_eq!(to_number(&txt("  42  ")), Ok(42.0));
        assert_eq!(to_number(&txt("1e5")), Ok(100000.0));
        assert_eq!(to_number(&txt("+7")), Ok(7.0));
        assert_eq!(to_number(&txt(".5")), Ok(0.5));
    }

    #[test]
    fn to_number_rejections() {
        assert_eq!(to_number(&txt("1,000")), Err(CellError::Value));
        assert_eq!(to_number(&txt("abc")), Err(CellError::Value));
        assert_eq!(to_number(&txt("")), Err(CellError::Value));
        assert_eq!(to_number(&txt("   ")), Err(CellError::Value));
        assert_eq!(to_number(&txt("inf")), Err(CellError::Value));
        assert_eq!(to_number(&txt("NaN")), Err(CellError::Value));
        assert_eq!(to_number(&txt("1_000")), Err(CellError::Value));
        assert_eq!(
            to_number(&CellValue::Error(CellError::Div0)),
            Err(CellError::Div0)
        );
    }

    #[test]
    fn to_text_basic() {
        assert_eq!(to_text(&CellValue::Empty).as_str(), "");
        assert_eq!(to_text(&CellValue::Bool(true)).as_str(), "TRUE");
        assert_eq!(to_text(&CellValue::Bool(false)).as_str(), "FALSE");
        assert_eq!(to_text(&txt("hi")).as_str(), "hi");
        assert_eq!(
            to_text(&CellValue::Error(CellError::Value)).as_str(),
            "#VALUE!"
        );
    }

    #[test]
    fn to_text_general_numbers() {
        assert_eq!(to_text(&num(0.0)).as_str(), "0");
        assert_eq!(to_text(&num(-0.0)).as_str(), "0");
        assert_eq!(to_text(&num(42.0)).as_str(), "42");
        assert_eq!(to_text(&num(-3.0)).as_str(), "-3");
        assert_eq!(to_text(&num(1.5)).as_str(), "1.5");
        assert_eq!(to_text(&num(0.1)).as_str(), "0.1");
        assert_eq!(to_text(&num(100000.0)).as_str(), "100000");
        // 15-sig-digit fixed.
        assert_eq!(to_text(&num(1.0 / 3.0)).as_str(), "0.333333333333333");
    }

    #[test]
    fn to_text_scientific() {
        assert_eq!(to_text(&num(1e20)).as_str(), "1E+20");
        assert_eq!(to_text(&num(1.5e20)).as_str(), "1.5E+20");
        // Fixed while it fits 20 characters (Excel-recorded CONCAT).
        assert_eq!(to_text(&num(1e-5)).as_str(), "0.00001");
        assert_eq!(to_text(&num(1.25e-7)).as_str(), "0.000000125");
        assert_eq!(to_text(&num(1e19)).as_str(), "10000000000000000000");
        assert_eq!(to_text(&num(1e-19)).as_str(), "1E-19");
        assert_eq!(
            to_text(&num(1.23456789012345e-7)).as_str(),
            "1.23456789012345E-07"
        );
    }

    #[test]
    fn to_bool_basic() {
        assert_eq!(to_bool(&CellValue::Bool(true)), Ok(true));
        assert_eq!(to_bool(&num(0.0)), Ok(false));
        assert_eq!(to_bool(&num(-2.0)), Ok(true));
        assert_eq!(to_bool(&txt("true")), Ok(true));
        assert_eq!(to_bool(&txt("FALSE")), Ok(false));
        assert_eq!(to_bool(&txt("  True  ")), Ok(true));
        assert_eq!(to_bool(&CellValue::Empty), Ok(false));
        assert_eq!(to_bool(&txt("1")), Err(CellError::Value));
        assert_eq!(to_bool(&txt("yes")), Err(CellError::Value));
        assert_eq!(
            to_bool(&CellValue::Error(CellError::Na)),
            Err(CellError::Na)
        );
    }

    #[test]
    fn first_error_scalars_only() {
        let args = [
            Arg::Scalar(num(1.0)),
            Arg::Scalar(CellValue::Error(CellError::Div0)),
            Arg::Scalar(CellValue::Error(CellError::Na)),
        ];
        assert_eq!(first_error(&args), Some(CellError::Div0));

        let clean = [Arg::Scalar(num(1.0)), Arg::Scalar(txt("x"))];
        assert_eq!(first_error(&clean), None);
    }

    #[test]
    fn first_error_ignores_ranges() {
        use crate::arg::RangeView;
        use sheet_core::CellRef;
        let origin = CellRef {
            sheet: 0,
            row: 0,
            col: 0,
            row_abs: false,
            col_abs: false,
        };
        let cells = [num(1.0), CellValue::Error(CellError::Div0)];
        let v = RangeView::from_slice(origin, 1, 2, &cells);
        let args = [Arg::Range(v)];
        // The error is INSIDE a range -> first_error does NOT see it.
        assert_eq!(first_error(&args), None);
    }

    #[test]
    fn compare_within_type() {
        use std::cmp::Ordering::*;
        assert_eq!(compare(&num(1.0), &num(2.0)), Less);
        assert_eq!(compare(&num(2.0), &num(2.0)), Equal);
        assert_eq!(compare(&txt("apple"), &txt("banana")), Less);
        // The collation: case aside, no tie-break; `ä` between `a` and `b`.
        assert_eq!(compare(&txt("A"), &txt("a")), Equal);
        assert_eq!(compare(&txt("abc"), &txt("ABC")), Equal);
        assert_eq!(compare(&txt("ä"), &txt("b")), Less);
        assert_eq!(
            compare(&CellValue::Bool(false), &CellValue::Bool(true)),
            Less
        );
    }

    #[test]
    fn compare_cross_type_ranks() {
        use std::cmp::Ordering::*;
        // Number < Text < Bool.
        assert_eq!(compare(&num(999.0), &txt("a")), Less);
        assert_eq!(compare(&txt("z"), &CellValue::Bool(false)), Less);
        assert_eq!(compare(&num(0.0), &CellValue::Bool(false)), Less);
        assert_eq!(compare(&CellValue::Bool(true), &num(0.0)), Greater);
    }

    #[test]
    fn compare_empty_coerces() {
        use std::cmp::Ordering::*;
        assert_eq!(compare(&CellValue::Empty, &CellValue::Empty), Equal);
        // Empty vs Number coerces to 0.
        assert_eq!(compare(&CellValue::Empty, &num(0.0)), Equal);
        assert_eq!(compare(&CellValue::Empty, &num(1.0)), Less);
        // Empty vs Text coerces to "".
        assert_eq!(compare(&CellValue::Empty, &txt("")), Equal);
        assert_eq!(compare(&CellValue::Empty, &txt("a")), Less);
        // Empty vs Bool coerces to false.
        assert_eq!(compare(&CellValue::Empty, &CellValue::Bool(false)), Equal);
        assert_eq!(compare(&CellValue::Empty, &CellValue::Bool(true)), Less);
    }
}
