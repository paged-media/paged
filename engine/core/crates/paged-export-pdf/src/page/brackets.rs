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

//! The display list's brackets: where a group, a symbol copy and a soft
//! mask close.

use paged_compose::DisplayCommand;

/// Find the index of the EndBlendGroup/PopLayer matching the
/// Begin/Push at `start`. The bracket pairs form a well-nested tree,
/// so counting only the same pair kind is sufficient.
pub(crate) fn find_group_end(commands: &[DisplayCommand], start: usize) -> usize {
    let is_layer = matches!(commands[start], DisplayCommand::PushLayer { .. });
    let mut depth = 0usize;
    for (idx, cmd) in commands.iter().enumerate().skip(start) {
        match (is_layer, cmd) {
            (false, DisplayCommand::BeginBlendGroup { .. })
            | (true, DisplayCommand::PushLayer { .. }) => depth += 1,
            (false, DisplayCommand::EndBlendGroup(_)) | (true, DisplayCommand::PopLayer(_)) => {
                depth -= 1;
                if depth == 0 {
                    return idx;
                }
            }
            _ => {}
        }
    }
    // Unbalanced list — treat everything to the end as the group.
    commands.len()
}

/// Engine ADR 1039 — the `EndSymbol` closing the `BeginSymbol` at `start`
/// (symbols do not nest; an unclosed one runs to the end).
pub(super) fn find_symbol_end(commands: &[DisplayCommand], start: usize) -> usize {
    commands
        .iter()
        .enumerate()
        .skip(start + 1)
        .find(|(_, c)| matches!(c, DisplayCommand::EndSymbol(_)))
        .map(|(i, _)| i)
        .unwrap_or(commands.len())
}

/// C-28 — locate the `BeginMaskedContent` and `EndSoftMask` matching
/// the `BeginSoftMask` at `start`. Returns `(mid, end)` such that
/// `start+1..mid` is the mask ARTWORK and `mid+1..end` is the masked
/// content. Soft-mask brackets nest well-formed, so counting only the
/// soft-mask markers is sufficient — the artwork itself may contain a
/// whole nested bracket.
///
/// An unbalanced list degrades safely: a missing `BeginMaskedContent`
/// makes the whole tail artwork (nothing paints, which is the honest
/// reading of "the mask never closed"); a missing `EndSoftMask` runs
/// the masked content to the end of the list.
pub(crate) fn find_soft_mask_parts(commands: &[DisplayCommand], start: usize) -> (usize, usize) {
    let mut depth = 0usize;
    let mut mid = commands.len();
    for (idx, cmd) in commands.iter().enumerate().skip(start) {
        match cmd {
            DisplayCommand::BeginSoftMask { .. } => depth += 1,
            DisplayCommand::BeginMaskedContent(_) => {
                if depth == 1 && mid == commands.len() {
                    mid = idx;
                }
            }
            DisplayCommand::EndSoftMask(_) => {
                depth -= 1;
                if depth == 0 {
                    return (mid.min(idx), idx);
                }
            }
            _ => {}
        }
    }
    (mid, commands.len())
}
