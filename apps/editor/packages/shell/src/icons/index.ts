/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The icon resolver and the three glyph registries live in the input
// primitives (`@paged-media/ui`), which the shell composes: the primitives
// draw icons too, and they sit below the shell, never above it.
export {
  Icon,
  hasIcon,
  type IconProps,
  TOOL_GLYPHS,
  PANEL_GLYPHS,
  UI_GLYPHS,
  CATALOGUE_ICONS,
  catalogueIcon,
} from "@paged-media/ui";
