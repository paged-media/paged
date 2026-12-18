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

// The names of the display units and the Units and measurement page's
// words (the brief's 12.13), shared with Numeric entry (12.14).

import { defineMessages } from "@paged-media/strings";

export const UNITS = defineMessages("settings.units", {
  pt: "Points (pt)",
  pc: "Picas (pc)",
  in: "Inches (in)",
  mm: "Millimeters (mm)",
  cm: "Centimeters (cm)",
  px: "Pixels (px)",
  note: "Lengths are shown in this unit. A length typed with its own unit is read in that unit, and no length of a document changes with this choice.",
  example: "A4 reads {size}",
  conversion: "{mm} · {in} · {pt}",
  keptInPoints:
    "Kept in points: type sizes and leading ({type}), stroke weights ({stroke}).",
});
