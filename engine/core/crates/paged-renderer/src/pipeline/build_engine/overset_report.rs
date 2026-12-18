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

//! The report of a story whose text overflows the last frame of its chain.

use super::StoryEmitter;
use crate::diagnostics::{Diagnostic, DiagnosticCode};

/// The `OversetTextDropped` diagnostic of the story `em` emits: on `page`,
/// at `line` of its paragraph — the first line that did not fit
/// (`paged_flow::Overset::Remains`) — naming the frame the text overflows,
/// what a preflight finding selects (engine ADR 1389).
pub(super) fn overset_dropped(em: &StoryEmitter, page: usize, line: u32) -> Diagnostic {
    let mut d = Diagnostic::new(
        DiagnosticCode::OversetTextDropped,
        "text overflows the last frame in its chain; trailing lines clipped (overset)",
    )
    .with_page(page)
    .with_overset(em.paragraph_idx, line);
    if !em.current_story_id.is_empty() {
        d = d.with_story(em.current_story_id.clone());
    }
    if let Some(id) = em
        .chain
        .get(em.frame_idx)
        .and_then(|f| f.self_id.as_deref())
    {
        d = d.with_frame(id);
    }
    d
}
