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

//! The start/end cycle of a table's alternating fills.

/// Resolved Start/End fill pattern for one axis (rows or columns).
/// Picks the (colour, tint) for the `line_idx`-th body line, honouring
/// the Skip-First / Skip-Last counts and the Start-count / End-count
/// alternation cycle. Returns `None` when the line is skipped or no
/// pattern is configured.
pub(super) struct AlternatingFillAxis<'a> {
    pub(super) n_lines: usize,
    pub(super) skip_first: usize,
    pub(super) skip_last: usize,
    pub(super) start_color: Option<&'a str>,
    pub(super) start_count: usize,
    pub(super) start_tint: Option<f32>,
    pub(super) end_color: Option<&'a str>,
    pub(super) end_count: usize,
    pub(super) end_tint: Option<f32>,
}

/// InDesign's default tint for the START of an alternating-fill cycle.
///
/// The attribute is omitted when it equals the default, and a file
/// with no `StartRowFillTint` resolves to 20 in InDesign's own DOM
/// (measured 2026-09-06 by stripping the attribute from an
/// InDesign-authored IDML and reading `table.startRowFillTint` back).
/// Painting the colour at full strength instead made the annual's
/// preflight table a solid warm block where InDesign shows a wash:
/// (250, 247, 240) against InDesign's (254, 254, 252).
const ALTERNATING_START_TINT: f32 = 20.0;
/// …and 100 for the END of the cycle, measured the same way.
const ALTERNATING_END_TINT: f32 = 100.0;

impl<'a> AlternatingFillAxis<'a> {
    pub(super) fn fill_for(&self, line_idx: usize) -> Option<(&'a str, Option<f32>)> {
        if line_idx < self.skip_first || line_idx + self.skip_last >= self.n_lines {
            return None;
        }
        let cycle = self.start_count + self.end_count;
        if cycle == 0 {
            return None;
        }
        let pos = (line_idx - self.skip_first) % cycle;
        if pos < self.start_count {
            self.start_color
                .map(|c| (c, Some(self.start_tint.unwrap_or(ALTERNATING_START_TINT))))
        } else {
            self.end_color
                .map(|c| (c, Some(self.end_tint.unwrap_or(ALTERNATING_END_TINT))))
        }
    }
}
