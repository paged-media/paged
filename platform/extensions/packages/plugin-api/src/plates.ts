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

// `host.document`'s separations reads (engine ADR 1391, protocol 92):
// the inks the press puts down at a point, read off the plate view.

import type { InkAtReading, PageId } from "./wire.js";

/** The separations reads of the document door. */
export interface DocumentPlateReads {
  /** The inks the press puts down at a page point (engine ADR 1391,
   *  protocol 92): each plate the page prints after the Ink Manager's
   *  conversions and aliases, its tint read off the separations plate view
   *  (knockout and overprint as printed), `totalPct` their sum, and
   *  `unmeasuredPct` the share of the point that is artwork the plates
   *  cannot measure (an RGB or Lab colour, a gradient, a picture, an
   *  effect; above 0 the total is a floor). `null` for a page the document
   *  does not have. A read (`capabilities.document.read`). Gated:
   *  `supports("document.inkAt@1")`. */
  inkAt(pageId: PageId, point: [number, number]): Promise<InkAtReading | null>;
}
