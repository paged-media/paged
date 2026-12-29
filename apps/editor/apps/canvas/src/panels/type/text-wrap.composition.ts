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

// Text Wrap's schema-driven fields (ADR 323): the wrap mode and the four
// offsets (linked or each its own: the bounds field's link), and the two
// switches. Every field is a `PropertyField`: the type comes from the
// target's schema row, reads and writes go through `host.objects` (one
// batch is one undo step over a multi-selection). The panel
// (text-wrap-panel.tsx) puts between them what the engine reads but no
// path writes ("Wrap to") and the contour types the engine draws.

import type { CompositionNode } from "@paged-media/catalog";
import {
  PAGED_INPUT_BOUNDS,
  PAGED_INPUT_TOGGLE_GROUP,
  PAGED_INPUT_TOGGLE_SWITCH,
  PAGED_LAYOUT_SECTION,
  asPropertyFields,
} from "@paged-media/shell";
import { defineMessages, type Strings } from "@paged-media/strings";

const M = defineMessages("app.textWrapComposition", {
  wrapNone: "No text wrap",
  wrapBox: "Around the bounding box",
  wrapShape: "Around the shape",
  wrapJump: "Jump over the object",
  textWrap: "Text Wrap",
  wrap: "Wrap",
  offset: "Offset",
  includeInsideEdges: "Include inside edges",
  invert: "Invert",
});

/** The mode and the offsets. */
export function textWrapComposition(strings: Strings): CompositionNode {
  return asPropertyFields({
    catalogId: PAGED_LAYOUT_SECTION,
    props: { title: strings.t(M.textWrap), heading: false },
    bindings: {},
    children: [
      {
        catalogId: PAGED_INPUT_TOGGLE_GROUP,
        props: {
          label: strings.t(M.wrap),
          labelPosition: "stack",
          options: [
            { value: "None", label: "ui-x", title: strings.t(M.wrapNone) },
            {
              value: "BoundingBoxTextWrap",
              label: "panel-text-wrap",
              title: strings.t(M.wrapBox),
            },
            {
              value: "Contour",
              label: "panel-conditions",
              title: strings.t(M.wrapShape),
            },
            {
              value: "JumpObjectTextWrap",
              label: "ui-rows",
              title: strings.t(M.wrapJump),
            },
          ],
        },
        bindings: {
          value: {
            kind: "selectionProperty",
            scope: "element",
            path: "frameTextWrapMode",
          },
        },
      },
      {
        catalogId: PAGED_LAYOUT_SECTION,
        props: { title: strings.t(M.offset) },
        bindings: {},
        children: [
          {
            // row4 carries the link: on, one value writes all four sides.
            catalogId: PAGED_INPUT_BOUNDS,
            props: { layout: "row4" },
            bindings: {
              value: {
                kind: "selectionProperty",
                scope: "element",
                path: "frameTextWrapOffsets",
              },
            },
          },
        ],
      },
    ],
  });
}

/** One of the two switches: Invert, or Include inside edges (a contour's
 *  holes). Both are kept with the document; the panel says what this
 *  build draws of them. */
export function textWrapSwitch(
  strings: Strings,
  which: "invert" | "inside",
): CompositionNode {
  return asPropertyFields({
    catalogId: PAGED_INPUT_TOGGLE_SWITCH,
    props: {
      label: strings.t(which === "invert" ? M.invert : M.includeInsideEdges),
    },
    bindings: {
      value: {
        kind: "selectionProperty",
        scope: "element",
        path:
          which === "invert"
            ? "textWrapInvert"
            : "frameTextWrapContourIncludeInside",
      },
    },
  });
}
