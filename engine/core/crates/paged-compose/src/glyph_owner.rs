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

//! Which text frame a captured glyph belongs to (engine ADR 1503).

use std::ops::Range;
use std::sync::Arc;

use crate::display_list::GlyphRunTable;

impl GlyphRunTable {
    /// The glyphs of `commands` are text of the frame `id`. A glyph that is
    /// owned already keeps its owner: the text of a frame anchored inside
    /// this one was recorded first.
    pub fn own(&mut self, commands: Range<usize>, id: &str) {
        let id: Arc<str> = Arc::from(id);
        for entry in &mut self.entries {
            if entry.owner.is_none() && commands.contains(&(entry.command_index as usize)) {
                entry.owner = Some(id.clone());
            }
        }
    }
}
