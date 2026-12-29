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

//! What the caret asks of the text: where it is, where a step takes it, how
//! far a line, a word or a paragraph reaches, and a copy of a range (engine
//! ADR 1517).

use super::*;

/// The answer to one of the caret's reads; the dispatch hands in only those.
pub(super) fn answer(model: &CanvasModel, read: MainToWorkerKind) -> WorkerToMainKind {
    match read {
        MainToWorkerKind::RequestSelectionGeometry { selection } => K::SelectionGeometry {
            rects: paged_canvas::selection_geometry(model.built(), &selection),
        },
        MainToWorkerKind::RequestCaretGeometry { selection } => K::CaretGeometry {
            caret: paged_canvas::caret_geometry(model.built(), &selection),
        },
        MainToWorkerKind::RequestCaretNav {
            story_id,
            offset,
            direction,
            cell,
        } => K::CaretNavResult {
            offset: model.caret_nav(&story_id, &cell, offset, direction),
        },
        MainToWorkerKind::RequestLineBounds {
            story_id,
            offset,
            cell,
        } => K::LineBoundsResult {
            bounds: paged_canvas::line_bounds(model.built(), &story_id, &cell, offset),
        },
        MainToWorkerKind::RequestWordBounds {
            story_id,
            offset,
            cell,
        } => K::WordBoundsResult {
            bounds: model.word_bounds(&story_id, cell.as_ref(), offset),
        },
        MainToWorkerKind::RequestParagraphBounds {
            story_id,
            offset,
            cell,
        } => K::ParagraphBoundsResult {
            bounds: model.paragraph_bounds(&story_id, cell.as_ref(), offset),
        },
        MainToWorkerKind::ExportText {
            story_id,
            start,
            end,
            cell,
        } => match model.export_text(&story_id, cell.as_ref(), start, end) {
            Some((text, formatting)) => K::TextExported {
                text,
                formatting: Some(formatting),
            },
            None => K::TextExported {
                text: String::new(),
                formatting: None,
            },
        },
        _ => K::MutationFailed {
            error: WorkerError::NotImplemented {
                what: "not a read of the caret".into(),
            },
        },
    }
}
