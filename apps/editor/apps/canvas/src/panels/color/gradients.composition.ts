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

// The Gradients tab's placement fields (Direct Layout 19.07): the applied
// gradient's angle and length on the selected objects, the fill's or the
// stroke's, as schema-driven `PropertyField`s (ADR 323: reads and writes go
// through `host.objects`, one batch over a multi-selection, one undo step;
// each field offers "Bind to data…" with its badge). Core answers them for
// any frame; they show an effect only while that paint is a gradient.
//
// Each placement is the object's own: a shared gradient's definition
// (`gradient:<id>`, the stops) is not touched here. A length is measured
// from the start, which a length entry leaves where it is: the axis grows
// or shrinks at its far end.

import type { CompositionNode } from "@paged-media/catalog";
import {
  PAGED_INPUT_LENGTH,
  PAGED_INPUT_NUMERIC_SCRUB,
  PAGED_LAYOUT_SECTION,
  asPropertyFields,
} from "@paged-media/shell";
import { defineMessages, type Strings } from "@paged-media/strings";

const M = defineMessages("app.gradientsComposition", {
  placement: "On this object",
  angle: "Angle",
  length: "Length",
});

/** The placement paths of the fill and of the stroke. */
export const PLACEMENT_PATHS = {
  fill: {
    angle: "frameGradientFillAngle",
    length: "frameGradientFillLength",
  },
  stroke: {
    angle: "frameGradientStrokeAngle",
    length: "frameGradientStrokeLength",
  },
} as const;

export function placementComposition(
  strings: Strings,
  well: "fill" | "stroke",
): CompositionNode {
  const paths = PLACEMENT_PATHS[well];
  return asPropertyFields({
    catalogId: PAGED_LAYOUT_SECTION,
    props: { title: strings.t(M.placement) },
    bindings: {},
    children: [
      {
        catalogId: PAGED_INPUT_NUMERIC_SCRUB,
        props: { label: strings.t(M.angle), suffix: "°" },
        bindings: {
          value: {
            kind: "selectionProperty",
            scope: "element",
            path: paths.angle,
          },
        },
      },
      {
        catalogId: PAGED_INPUT_LENGTH,
        props: { label: strings.t(M.length) },
        bindings: {
          value: {
            kind: "selectionProperty",
            scope: "element",
            path: paths.length,
          },
        },
      },
    ],
  });
}
