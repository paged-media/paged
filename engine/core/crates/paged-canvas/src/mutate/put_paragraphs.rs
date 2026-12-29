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

use super::*;

/// Engine ADR 1517 — see [`TextOp::PutParagraphs`].
pub(super) fn apply_put_paragraphs(
    doc: &mut Document,
    story_id: &str,
    cell: &Option<TextCellAddr>,
    at: u32,
    put: &ParagraphSnapshot,
) -> Result<AppliedText, TextOpError> {
    let paragraphs = find_paragraphs_mut(doc, story_id, cell)?;
    let first = at as usize;
    let Some(range) = first
        .checked_add(put.paragraphs.len())
        .filter(|end| *end <= paragraphs.len())
        .map(|end| first..end)
    else {
        return Err(TextOpError::OffsetOutOfRange {
            story_id: story_id.into(),
            offset: at,
            len: paragraphs.len() as u32,
        });
    };
    let was: Vec<_> = paragraphs
        .splice(range, put.paragraphs.iter().cloned())
        .collect();
    Ok(AppliedText {
        story_id: story_id.into(),
        inverse: TextOp::PutParagraphs {
            story_id: story_id.into(),
            cell: cell.clone(),
            at,
            paragraphs: ParagraphSnapshot {
                paragraphs: was,
                anchors: None,
            },
        },
    })
}
