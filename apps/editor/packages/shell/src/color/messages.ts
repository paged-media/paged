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

// The words of the shared colour controls: the one swatch chooser and the
// colour destination line (Direct Layout 19.01, 19.10).

import { defineMessages } from "@paged-media/strings";

export const COLOR = defineMessages("shell.color", {
  // the destination line
  destination: "Color destination",
  text: "Text",
  frame: "Frame",
  fill: "Fill",
  stroke: "Stroke",
  newObjectDefault: "New object default",
  defaultsHint:
    "Nothing is selected. Choose New object default to change what the next object uses.",
  textStrokeUnavailable:
    "Text stroke: the engine does not set a stroke on text yet. Choose Text fill, or the frame's stroke.",
  // the chooser
  swatches: "Swatches",
  none: "None",
  noResults: "No swatch matches “{query}”.",
  empty: "This document has no swatches.",
  documentColors: "Document colors",
  gradients: "Gradients",
  group: "{name} · {count, plural, one {# color} other {# colors}}",
  collapse: "Collapse {name}",
  expand: "Expand {name}",
  find: "Find a swatch",
  // a swatch's identity: what it is beyond its colour
  process: "Process",
  processIn: "Process · {space}",
  spot: "Spot",
  tint: "Tint",
  gradient: "Gradient",
  pattern: "Pattern",
  registration: "Registration · All plates",
  paper: "Paper",
  noFill: "No fill",
  reserved: "Reserved",
  outOfGamut: "Out of gamut",
  unresolved: "No document swatch carries this id — color unresolved",
});
