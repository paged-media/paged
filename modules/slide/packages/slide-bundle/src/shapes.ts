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

// Insert ▸ Shapes (slide ADR 717): any of the 187 DrawingML presets as a
// live preset. The deck's model draws the preset for its box and pastes it
// (`insertShape`, slide ADR 729): the outline and, for a preset with
// stroke-only details, the detail element, each the engine's live preset
// (engine ADR 1096) sharing one key, in one undo step. The engine then
// refits it when it is resized, the host draws its adjust handles, and
// export writes it as `a:prstGeom`.

/** The Shapes panel (Insert ▸ Shapes). */
export const SHAPES_PANEL_ID = "media.paged.slide.panel.shapes";

/** The size the panel offers for a new shape: PowerPoint's click-to-insert
 *  shape is 1 in on its short side; this is 1.5 × 1 in. */
export const DEFAULT_SIZE: readonly [number, number] = [108, 72];
