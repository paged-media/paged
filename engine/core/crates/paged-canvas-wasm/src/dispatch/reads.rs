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

//! The reads that need only a document (engine ADRs 1389, 1390): each
//! answers from the model, or `NoDocument` when none is loaded.

use super::*;

impl WorkerCore {
    pub(super) fn read(
        &self,
        answer: impl FnOnce(&CanvasModel) -> WorkerToMainKind,
    ) -> WorkerToMainKind {
        match self.model.as_ref() {
            Some(model) => answer(model),
            None => WorkerToMainKind::MutationFailed {
                error: WorkerError::NoDocument,
            },
        }
    }
}
