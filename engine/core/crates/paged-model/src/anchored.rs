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

//! What an anchored frame answers about itself.

use crate::AnchoredFrame;

impl AnchoredFrame {
    /// Whether the frame carries anything of a look beyond its fill and
    /// stroke colours: an opacity, a blend mode, an effect in any slot or
    /// stack, a target setting. Such a frame's picture is painted inside
    /// its effect run (see the renderer's anchored pass).
    pub fn has_transparency(&self) -> bool {
        self.opacity.is_some()
            || self.blend_mode.is_some()
            || self.drop_shadow.is_some()
            || self.effects.is_some()
            || !self.effect_stack.is_empty()
            || self.fill_transparency.is_some()
            || self.stroke_transparency.is_some()
            || self.content_transparency.is_some()
            || self.fill_drop_shadow.is_some()
            || self.stroke_drop_shadow.is_some()
            || self.content_drop_shadow.is_some()
    }
}
