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

use super::a1_of;

#[test]
fn a1_of_is_sheet_core_labels_past_z() {
    assert_eq!(a1_of(0, 0), "A1");
    assert_eq!(a1_of(2, 25), "Z3");
    assert_eq!(a1_of(0, 26), "AA1");
    assert_eq!(a1_of(9, 701), "ZZ10");
    assert_eq!(a1_of(0, 702), "AAA1");
    assert_eq!(
        a1_of(sheet_core::MAX_ROW, sheet_core::MAX_COL),
        "XFD1048576"
    );
}

/// Spreadsheet column labels (`sheet_core::col_to_a1`, 0-based) and the
/// engine's alphabetic list numbering (`paged_model::alpha`, 1-based) are
/// the same bijective base-26; sheet-core is a leaf crate and the engine
/// cannot depend on a module, so the two are held equal here, over every
/// column of the grid and back through `a1_to_col`.
#[test]
fn column_labels_equal_engine_alpha_numbering() {
    for col in 0..=sheet_core::MAX_COL {
        let label = sheet_core::col_to_a1(col);
        assert_eq!(label, paged_model::alpha(col + 1, false), "column {col}");
        assert_eq!(sheet_core::a1_to_col(&label), Some(col), "label {label}");
    }
}
