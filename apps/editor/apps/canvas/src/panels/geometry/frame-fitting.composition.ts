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

// Frame Fitting fields, one composition per section of the panel
// (Direct Layout 18.07): the fitting rule, Auto-fit, the crop.
//
//   Fitting method (select, DL-11.05); the panel calls it Resize rule
//   Auto-fit
//   Crop (stacked 4-up T/L/B/R)
//
// A graphic frame's own fields (rectangle, oval and polygon, engine ADR
// 1398); other kinds have no PropertyEntry and em-dash. The focal point
// and the one-time fit are the panel's (picture-fit.tsx).

import type { CompositionNode } from "@paged-media/catalog";
import {
  PAGED_INPUT_BOUNDS,
  PAGED_INPUT_SELECT,
  PAGED_INPUT_TOGGLE_SWITCH,
  PAGED_LAYOUT_SECTION,
  asPropertyFields,
} from "@paged-media/shell";
import { defineMessages, type Strings } from "@paged-media/strings";

const M = defineMessages("app.frameFittingComposition", {
  frameFitting: "Frame Fitting",
  fittingMethod: "Fitting method",
  none: "None",
  noneHint: "Leave the picture where it was placed",
  proportionally: "Fit proportionally",
  proportionallyHint: "Show the entire image",
  fillProportionally: "Fill proportionally",
  fillProportionallyHint: "Fill the frame and crop excess",
  contentToFrame: "Fit content to frame",
  contentToFrameHint: "Stretch the image to the frame's size",
  centerContent: "Center content",
  centerContentHint: "Keep the image's size, centered in the frame",
  frameToContent: "Fit frame to content",
  frameToContentHint: "Resize the frame to the image",
  contentAwareFit: "Content-aware fit",
  contentAwareFitHint: "Fill the frame; placed as Fill proportionally",
  crop: "Crop",
  autoFit: "Auto-fit",
});

/** The fitting methods, one per member of core's `frameFittingType` enum
 *  (`paged-introspect` `FITTING`), each with what it does. A value the
 *  engine holds that is none of them (an imported one) is shown as itself
 *  and kept (Direct Layout 11.05). */
export function fittingOptions(
  strings: Strings,
): { value: string; label: string; description: string }[] {
  const methods: [
    string,
    (typeof M)[keyof typeof M],
    (typeof M)[keyof typeof M],
  ][] = [
    ["None", M.none, M.noneHint],
    ["Proportionally", M.proportionally, M.proportionallyHint],
    ["FillProportionally", M.fillProportionally, M.fillProportionallyHint],
    ["ContentToFrame", M.contentToFrame, M.contentToFrameHint],
    ["CenterContent", M.centerContent, M.centerContentHint],
    ["FrameToContent", M.frameToContent, M.frameToContentHint],
    ["ContentAwareFit", M.contentAwareFit, M.contentAwareFitHint],
  ];
  return methods.map(([value, label, description]) => ({
    value,
    label: strings.t(label),
    description: strings.t(description),
  }));
}

// ADR 323 — every live field is a schema-driven `PropertyField`: the
// type comes from the target's schema row, reads/writes go through
// `host.objects` (one batch = one undo step over a multi-selection), and
// each field offers "Bind to data…" with a binding badge. Seams stay seams.
// Direct Layout 11.05 — the fitting method is a select: seven methods
// with what each does do not fit a row of segments, and a select shows
// "Mixed" and an imported value it does not know as they are.
export function frameFittingFitComposition(
  strings: Strings,
  label: string = strings.t(M.fittingMethod),
): CompositionNode {
  return asPropertyFields({
    catalogId: PAGED_LAYOUT_SECTION,
    props: { title: strings.t(M.frameFitting), heading: false },
    bindings: {},
    children: [
      {
        catalogId: PAGED_INPUT_SELECT,
        props: {
          label,
          labelPosition: "stack",
          options: fittingOptions(strings),
        },
        bindings: {
          value: {
            kind: "selectionProperty",
            scope: "element",
            path: "frameFittingType",
          },
        },
      },
    ],
  });
}

/** Combined tree (fit + crop + auto-fit) — the Properties panel's
 *  Image-inspector embed, where the bespoke ref-grid interleave
 *  isn't needed. */
// Not wrapped: its children are the two migrated compositions' own
// (already `PropertyField`s), read lazily through the getter.
export function frameFittingComposition(strings: Strings): CompositionNode {
  return {
    catalogId: PAGED_LAYOUT_SECTION,
    props: { title: strings.t(M.frameFitting), heading: false },
    bindings: {},
    get children() {
      return [
        ...(frameFittingFitComposition(strings).children ?? []),
        ...(frameFittingCropComposition(strings).children ?? []),
        ...(frameAutoFitComposition(strings).children ?? []),
      ];
    },
  };
}

// ADR 323 — every live field is a schema-driven `PropertyField`: the
// type comes from the target's schema row, reads/writes go through
// `host.objects` (one batch = one undo step over a multi-selection), and
// each field offers "Bind to data…" with a binding badge. Seams stay seams.
export function frameFittingCropComposition(strings: Strings): CompositionNode {
  return asPropertyFields({
    catalogId: PAGED_LAYOUT_SECTION,
    props: { title: strings.t(M.crop), heading: false },
    bindings: {},
    children: [
      {
        catalogId: PAGED_INPUT_BOUNDS,
        props: {
          label: strings.t(M.crop),
          labelPosition: "stack",
          layout: "row4",
        },
        bindings: {
          value: {
            kind: "selectionProperty",
            scope: "element",
            path: "frameFittingCrops",
          },
        },
      },
    ],
  });
}

/** Whether a resize refits the picture by the rule (engine ADR 1397). */
export function frameAutoFitComposition(strings: Strings): CompositionNode {
  return asPropertyFields({
    catalogId: PAGED_LAYOUT_SECTION,
    props: { title: strings.t(M.autoFit), heading: false },
    bindings: {},
    children: [
      {
        catalogId: PAGED_INPUT_TOGGLE_SWITCH,
        props: { label: strings.t(M.autoFit) },
        bindings: {
          value: {
            kind: "selectionProperty",
            scope: "element",
            path: "frameAutoFit",
          },
        },
      },
    ],
  });
}
