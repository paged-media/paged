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

//! How wide a column is: the one rule from the width a workbook stores to
//! pixels and points (ECMA-376 Part 1 §18.3.1.13, sheet ADR 544).
//!
//! A stored width counts the digits of the workbook's default font that fit,
//! with 5 px of padding in it: 9.140625 is the 64 px of a column that shows
//! 8.43 characters of Calibri 11. Excel works in whole pixels at 96 dpi, so
//! the widest digit is a whole number of pixels and so is every column.

use crate::model::SheetModel;
use crate::refs::SheetId;

/// The widest digit of Calibri 11, and of a font that is not in the table.
pub const DEFAULT_DIGIT_PX: u32 = 7;

/// Excel's padding in every column: 2 px on each side and the gridline.
const PADDING_PX: f64 = 5.0;

/// What a fitted column has beside its text: the grid's 3 pt on each side.
/// Excel's AutoFit leaves 7 px.
const FIT_PADDING_PX: f64 = 8.0;

/// The characters a column shows when the sheet does not say.
const DEFAULT_BASE_CHARS: u32 = 8;

/// The widest column, in characters.
pub const MAX_COL_WIDTH: f64 = 255.0;

const PT_PER_PX: f64 = 0.75;

/// Which rule turns stored widths into points.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub enum WidthRule {
    /// Excel's, in whole pixels.
    #[default]
    Excel,
    /// The one pages were written with before sheet ADR 544: 5.25 pt for
    /// each stored character, 8.43 of them without a stored width. Only to
    /// recognise what a document recorded of a placed table.
    Earlier,
}

/// The font sizes of [`DIGITS`].
const SIZES: [f64; 6] = [8.0, 9.0, 10.0, 11.0, 12.0, 14.0];

/// The widest digit in px at 96 dpi per font and size; 0 is not known. The
/// numbers are the fonts' own device widths (their `hdmx` table). Calibri,
/// Calibri Light and Aptos Narrow have no such table: 11 pt is the 7 px of
/// the specification's example (their digits are equally wide), and the two
/// other sizes are those where rounding and truncating agree.
const DIGITS: &[(&str, [u32; 6])] = &[
    ("Calibri", [0, 6, 0, 7, 8, 0]),
    ("Calibri Light", [0, 6, 0, 7, 8, 0]),
    ("Aptos Narrow", [0, 6, 0, 7, 8, 0]),
    ("Arial", [6, 7, 7, 8, 9, 11]),
    ("Century Gothic", [6, 7, 7, 8, 9, 11]),
    ("Franklin Gothic Book", [6, 7, 8, 9, 9, 11]),
    ("Garamond", [5, 6, 6, 7, 8, 9]),
    ("Georgia", [8, 8, 9, 9, 10, 12]),
    ("Segoe UI", [6, 6, 7, 8, 9, 10]),
    ("Tahoma", [6, 7, 7, 8, 9, 10]),
    ("Times New Roman", [6, 6, 6, 7, 8, 9]),
    ("Trebuchet MS", [6, 6, 7, 8, 8, 10]),
    ("Verdana", [7, 8, 8, 10, 10, 12]),
];

/// The widest digit of `font` at `size_pt`, in px at 96 dpi.
pub fn digit_px(font: &str, size_pt: f64) -> u32 {
    let known = || {
        let (_, sizes) = DIGITS
            .iter()
            .find(|(name, _)| crate::casefold::eq(name, font))?;
        let at = SIZES.iter().position(|s| *s == size_pt)?;
        (sizes[at] > 0).then_some(sizes[at])
    };
    known().unwrap_or(DEFAULT_DIGIT_PX)
}

/// A stored width in px.
pub fn width_to_px(width: f64, digit_px: u32) -> f64 {
    let pad = f64::from(128 / digit_px.max(1));
    ((256.0 * width + pad) / 256.0 * f64::from(digit_px)).trunc()
}

/// The width to store for a column of `px`.
pub fn px_to_width(px: f64, digit_px: u32) -> f64 {
    ((px / f64::from(digit_px.max(1)) * 256.0).trunc() / 256.0).clamp(0.0, MAX_COL_WIDTH)
}

/// The characters a column of `px` shows: the number in Excel's Column Width
/// dialog and of `CELL("width")`.
pub fn shown_chars(px: f64, digit_px: u32) -> f64 {
    let digit = f64::from(digit_px.max(1));
    let chars = if px < digit + PADDING_PX {
        px / (digit + PADDING_PX)
    } else {
        (px - PADDING_PX) / digit
    };
    (chars * 100.0 + 0.5).trunc() / 100.0
}

/// The width of a column nobody sized: `base` characters and the padding, up
/// to the next multiple of 8 px.
fn default_px(base: u32, digit_px: u32) -> f64 {
    let px = f64::from(base) * f64::from(digit_px) + PADDING_PX;
    (px / 8.0).ceil() * 8.0
}

impl SheetModel {
    /// The stored width of a column of `sheet` nobody sized.
    pub fn default_col_width(&self, sheet: SheetId) -> f64 {
        let ws = self.sheet(sheet);
        ws.and_then(|w| w.default_col_width).unwrap_or_else(|| {
            let base = ws.and_then(|w| w.base_col_width);
            let digit = self.styles.digit_px;
            px_to_width(default_px(base.unwrap_or(DEFAULT_BASE_CHARS), digit), digit)
        })
    }

    /// The width of a column in px at 96 dpi; a hidden one keeps its width.
    pub fn col_width_px(&self, sheet: SheetId, col: u32) -> f64 {
        let own = self
            .sheet(sheet)
            .and_then(|w| w.col_widths.get(&col).copied());
        width_to_px(
            own.unwrap_or_else(|| self.default_col_width(sheet)),
            self.styles.digit_px,
        )
    }

    /// The width of a column in points.
    pub fn col_width_pt(&self, sheet: SheetId, col: u32) -> f64 {
        match self.width_rule {
            WidthRule::Excel => self.col_width_px(sheet, col) * PT_PER_PX,
            WidthRule::Earlier => {
                let own = self
                    .sheet(sheet)
                    .and_then(|w| w.col_widths.get(&col).copied());
                own.unwrap_or(8.43) * 5.25
            }
        }
    }

    /// The width to store for a column `pt` wide: the nearest whole pixel,
    /// none for less than half of one.
    pub fn col_width_of_pt(&self, pt: f64) -> f64 {
        px_to_width((pt.max(0.0) / PT_PER_PX).round(), self.styles.digit_px)
    }

    /// The width to store for a column that fits a text `text_pt` wide.
    pub fn fit_col_width(&self, text_pt: f64) -> f64 {
        let px = (text_pt.max(0.0) / PT_PER_PX).ceil() + FIT_PADDING_PX;
        px_to_width(px, self.styles.digit_px)
    }
}

#[cfg(test)]
#[allow(non_snake_case)] // `__feat__<id>` test-name links
mod tests {
    use super::*;

    #[test]
    fn the_default_column_is_64_px__feat__sheet_grid_col_width() {
        let mut m = SheetModel::new();
        m.add_sheet("S");
        assert_eq!(m.default_col_width(0), 9.140625);
        assert_eq!((m.col_width_px(0, 3), m.col_width_pt(0, 3)), (64.0, 48.0));
        assert_eq!(shown_chars(64.0, 7), 8.43);
        // Arial 10 has the same digits; Arial 11 wider ones.
        m.styles.digit_px = digit_px("Arial", 11.0);
        assert_eq!(m.col_width_px(0, 3), 72.0);
        // What the sheet says goes first, then the column's own width.
        m.sheets[0].base_col_width = Some(10);
        assert_eq!(m.col_width_px(0, 3), 88.0);
        m.sheets[0].default_col_width = Some(4.0);
        assert_eq!(m.col_width_px(0, 3), 32.0);
        m.sheets[0].col_widths.insert(3, 0.0);
        assert_eq!(m.col_width_px(0, 3), 0.0);
    }

    /// The specification's own numbers (§18.3.1.13): 10 characters of Calibri
    /// 11 are stored as 10.7109375 and are 75 px wide.
    #[test]
    fn widths_convert_as_the_specification_says__feat__sheet_grid_col_width() {
        assert_eq!(px_to_width(75.0, 7), 10.7109375);
        assert_eq!(width_to_px(10.7109375, 7), 75.0);
        assert_eq!(shown_chars(75.0, 7), 10.0);
        assert_eq!(shown_chars(6.0, 7), 0.5);
        for digit in 5..=12 {
            for px in 0..1200 {
                let px = f64::from(px);
                let back = width_to_px(px_to_width(px, digit), digit);
                assert_eq!(back, px, "{px} px at {digit}");
            }
        }
    }

    #[test]
    fn an_unknown_font_counts_as_calibri_11__feat__sheet_grid_col_width() {
        assert_eq!(digit_px("calibri", 11.0), 7);
        assert_eq!(digit_px("Arial", 10.0), 7);
        assert_eq!(digit_px("Aptos Narrow", 11.0), 7);
        assert_eq!(digit_px("Verdana", 10.0), 8);
        assert_eq!(digit_px("Verdana", 10.5), DEFAULT_DIGIT_PX);
        assert_eq!(digit_px("Calibri", 14.0), DEFAULT_DIGIT_PX);
        assert_eq!(digit_px("House Sans", 24.0), DEFAULT_DIGIT_PX);
    }

    #[test]
    fn the_earlier_rule_counts_characters__feat__sheet_grid_col_width() {
        let mut m = SheetModel::new();
        m.add_sheet("S");
        m.sheets[0].default_col_width = Some(20.0);
        m.sheets[0].col_widths.insert(1, 9.140625);
        m.width_rule = WidthRule::Earlier;
        assert_eq!(m.col_width_pt(0, 0), 8.43 * 5.25);
        assert_eq!(m.col_width_pt(0, 1), 47.98828125);
    }

    #[test]
    fn a_fitted_column_holds_its_text__feat__sheet_grid_fit_text() {
        let mut m = SheetModel::new();
        m.add_sheet("S");
        // Ten digits of 7 px and the padding.
        assert_eq!(m.fit_col_width(52.5), px_to_width(78.0, 7));
        assert_eq!(m.fit_col_width(0.0), px_to_width(8.0, 7));
        assert_eq!(m.fit_col_width(1e9), MAX_COL_WIDTH);
    }

    #[test]
    fn a_dragged_column_is_as_wide_as_it_was_dragged__feat__sheet_grid_col_width() {
        let mut m = SheetModel::new();
        m.add_sheet("S");
        for digit in [5, 7, 8, 12] {
            m.styles.digit_px = digit;
            for px in 0..1200 {
                let width = m.col_width_of_pt(f64::from(px) * PT_PER_PX + 0.3);
                m.sheets[0].col_widths.insert(0, width);
                assert_eq!(m.col_width_px(0, 0), f64::from(px), "{px} px of {digit}");
            }
        }
        assert_eq!(m.col_width_of_pt(-4.0), 0.0);
        assert_eq!(m.col_width_of_pt(1e9), MAX_COL_WIDTH);
    }
}
