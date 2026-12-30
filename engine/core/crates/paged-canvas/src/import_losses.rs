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

//! Engine ADR 1305 — the open document's losses against its source, as loss
//! entries on the load's reply: [`paged_renderer::import_losses`] of the
//! model's last build.

use paged_model::report::LossEntry;
use paged_renderer::import_losses::{import_losses, WorkingSpace};

use crate::model::CanvasModel;

impl CanvasModel {
    /// The losses of the open document against its source, as the last
    /// build found them. Empty for a document that carries and draws
    /// everything it names.
    pub fn import_losses(&self) -> Vec<LossEntry> {
        let space = WorkingSpace {
            missing: self.color_settings_state().missing.as_deref(),
            has_profile: self.icc_bytes().is_some(),
        };
        import_losses(&self.scene, &self.built, space)
    }
}
