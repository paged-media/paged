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

// The built-in tools' ids, option fields and option defaults: what the rail,
// the control bar, the tool-options popover and Settings read from the first
// paint. The handlers that act on a press are code of their own, loaded when
// a tool is first armed (`lazyGesture`, Direct Layout BUD-2), so the data a
// tool shows without its handler lives here and not in the handler's module.
// Each handler module re-exports its own names.

import type { ToolOptionField } from "@paged-media/shell";
import { SAMPLE_SIZES } from "@paged-media/helpers";
import { t } from "@paged-media/strings";

import { FEATHER_TOOL, MESH_NODES } from "./feedback-messages";
import {
  EYEDROPPER_TOOL,
  GRADIENT_TOOL,
  MEASURE_TOOL,
  PEN_TOOL,
  PENCIL_TOOL,
  POLYGON_TOOL,
} from "./messages";
import { ARTBOARD_TOOL, PAGE_TOOL } from "./pages/messages";

export const ARTBOARD_TOOL_ID = "paged.tool.artboard";

/** Direct Layout 09.05 — the tool's options on the bar: the selected
 *  board's name (a readout the tool writes) and whether a moved or
 *  resized board snaps to the others. */
export const ARTBOARD_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "board",
    get label() {
      return t(ARTBOARD_TOOL.board);
    },
    options: [],
    readout: true,
  },
  {
    kind: "toggle",
    key: "snap",
    get label() {
      return t(ARTBOARD_TOOL.snap);
    },
  },
];

/** What the options read as while unset: snapping on. */
export const ARTBOARD_OPTION_DEFAULTS = { snap: true };

export const EYEDROPPER_TOOL_ID = "paged.tool.eyedropper";

export type EyedropperMode = "pixel" | "object";

const PIXEL = { key: "mode", is: "pixel" } as const;
const OBJECT = { key: "mode", is: "object" } as const;

/** A Copy / Keep choice for what Object appearance takes from the source. */
const copyOrKeep = (key: "opacity" | "effects"): ToolOptionField => ({
  kind: "select",
  key,
  get label() {
    return t(EYEDROPPER_TOOL[key]);
  },
  options: (["copy", "keep"] as const).map((value) => ({
    value,
    get label() {
      return t(EYEDROPPER_TOOL[value]);
    },
  })),
  when: OBJECT,
});

/** The tool's options: what a click samples, what it applies, and the last
 *  sample (Direct Layout 09.33). A pixel sample sets one paint, the fill or
 *  the stroke; Object appearance copies the look, less what the target
 *  keeps. */
export const EYEDROPPER_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "mode",
    get label() {
      return t(EYEDROPPER_TOOL.mode);
    },
    options: [
      {
        value: "pixel",
        get label() {
          return t(EYEDROPPER_TOOL.pixel);
        },
      },
      {
        value: "object",
        get label() {
          return t(EYEDROPPER_TOOL.object);
        },
      },
    ],
  },
  {
    kind: "select",
    key: "sampleSize",
    get label() {
      return t(EYEDROPPER_TOOL.sampleSize);
    },
    options: SAMPLE_SIZES.map((n) => ({
      value: String(n),
      get label() {
        return n === 1
          ? t(EYEDROPPER_TOOL.pointSample)
          : t(EYEDROPPER_TOOL.average, { n });
      },
    })),
    when: PIXEL,
  },
  {
    kind: "select",
    key: "applyTo",
    get label() {
      return t(EYEDROPPER_TOOL.applyTo);
    },
    options: (["fill", "stroke"] as const).map((value) => ({
      value,
      get label() {
        return t(EYEDROPPER_TOOL[value]);
      },
    })),
    when: PIXEL,
  },
  copyOrKeep("opacity"),
  copyOrKeep("effects"),
  {
    kind: "select",
    key: "preview",
    get label() {
      return t(EYEDROPPER_TOOL.preview);
    },
    options: [],
    readout: true,
  },
];

/** What the tool's options hold while the user has not set them. */
export const EYEDROPPER_DEFAULTS = {
  mode: "pixel",
  applyTo: "fill",
  opacity: "copy",
  effects: "copy",
} as const;

export const GRADIENT_FEATHER_TOOL_ID = "paged.tool.gradientFeather";

/** What the ramp's ends read while the user has not set them: opaque to
 *  transparent, the classic feather. */
export const FEATHER_DEFAULTS = { startOpacity: 100, endOpacity: 0 } as const;

const opacityField = (key: "startOpacity" | "endOpacity"): ToolOptionField => ({
  kind: "number",
  key,
  get label() {
    return t(FEATHER_TOOL[key]);
  },
  min: 0,
  max: 100,
  step: 1,
  unit: "%",
});

/** The tool's options: the opacity at each end of the ramp. */
export const FEATHER_OPTION_FIELDS: ToolOptionField[] = [
  opacityField("startOpacity"),
  opacityField("endOpacity"),
];

export const GRADIENT_SWATCH_TOOL_ID = "paged.tool.gradientSwatch";

/** The tool's options: the mode (Linear listed first, so an unset value
 *  shows as the default it reads as) and the spread of new freeform
 *  points. The words are getters, read in the editor's locale when the
 *  popover shows them. */
export const GRADIENT_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "mode",
    get label() {
      return t(GRADIENT_TOOL.mode);
    },
    options: [
      {
        value: "linear",
        get label() {
          return t(GRADIENT_TOOL.linear);
        },
      },
      {
        value: "freeformPoints",
        get label() {
          return t(GRADIENT_TOOL.freeformPoints);
        },
      },
      {
        value: "freeformLines",
        get label() {
          return t(GRADIENT_TOOL.freeformLines);
        },
      },
    ],
  },
  {
    kind: "number",
    key: "spread",
    get label() {
      return t(GRADIENT_TOOL.spread);
    },
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
  },
];

export const MEASURE_TOOL_ID = "paged.tool.measure";

/** Direct Layout 09.34 — what the measure reads, on the bar: the two
 *  reference edges by name, the signed deltas (Across: + to the right;
 *  Down: + downwards), the unsigned distance and the angle. Lengths are
 *  points in the store and the document's unit on screen. Readouts: the
 *  tool writes them, nobody sets them. */
export const MEASURE_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "from",
    get label() {
      return t(MEASURE_TOOL.from);
    },
    options: [],
    readout: true,
  },
  {
    kind: "select",
    key: "to",
    get label() {
      return t(MEASURE_TOOL.to);
    },
    options: [],
    readout: true,
  },
  {
    kind: "number",
    key: "across",
    get label() {
      return t(MEASURE_TOOL.across);
    },
    unit: "pt",
    readout: true,
  },
  {
    kind: "number",
    key: "down",
    get label() {
      return t(MEASURE_TOOL.down);
    },
    unit: "pt",
    readout: true,
  },
  {
    kind: "number",
    key: "distance",
    get label() {
      return t(MEASURE_TOOL.distance);
    },
    unit: "pt",
    readout: true,
  },
  {
    kind: "number",
    key: "angle",
    get label() {
      return t(MEASURE_TOOL.angle);
    },
    unit: "°",
    step: 0.1,
    readout: true,
  },
];

export const MESH_TOOL_ID = "paged.tool.mesh";

/** The tool's bar: the selected points' colour, a readout the tool
 *  writes. */
export const MESH_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "nodeColor",
    get label() {
      return t(MESH_NODES.nodeColor);
    },
    options: [],
    readout: true,
  },
];

export const PAGE_TOOL_ID = "paged.tool.page";

/** Direct Layout 09.04 — the bar's readout: the page the tool acts on, as
 *  "7 of 96". The tool writes it; nobody sets it. */
export const PAGE_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "page",
    get label() {
      return t(PAGE_TOOL.page);
    },
    options: [],
    readout: true,
  },
];

/** The settings namespace of the Pencil's options. */
export const PENCIL_TOOL_ID = "paged.tool.pencil";

/** The Pencil's options as the rail's popover shows them, with the
 *  defaults the handler uses while a value is unset. */
export const PENCIL_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "number",
    key: "fidelity",
    get label() {
      return t(PENCIL_TOOL.fidelity);
    },
    min: 0.5,
    max: 20,
    step: 0.5,
    unit: "px",
  },
  {
    // The default first: an unset select shows its first option.
    kind: "select",
    key: "smoothing",
    get label() {
      return t(PENCIL_TOOL.smoothing);
    },
    options: [
      {
        value: "smooth",
        get label() {
          return t(PENCIL_TOOL.smoothCurves);
        },
      },
      {
        value: "corners",
        get label() {
          return t(PENCIL_TOOL.cornerPoints);
        },
      },
    ],
  },
  {
    kind: "number",
    key: "closeDistance",
    get label() {
      return t(PENCIL_TOOL.closeWithin);
    },
    min: 0,
    max: 50,
    step: 1,
    unit: "px",
  },
];

/** ~1.5 px of screen-space simplification keeps the gesture's intent
 *  while shedding the pointer-event noise the curve fitter would
 *  otherwise chase; lifting within 8 px of the start closes the path. */
export const PENCIL_DEFAULTS = {
  fidelity: 1.5,
  smoothing: "smooth",
  closeDistance: 8,
} as const;

export const PEN_TOOL_ID = "paged.tool.pen";

/** Direct Layout 09.39 — what the Pen says on the bar while a path is
 *  drawn: the page path's points so far, and what Enter, a click on the
 *  first point and Escape will do. Readouts: the tool writes them (editor
 *  ADR 1255), and clears them when the run ends. */
export const PEN_OPTION_FIELDS: ToolOptionField[] = (
  [
    ["path", PEN_TOOL.pagePath],
    ["enter", PEN_TOOL.enter],
    ["firstPoint", PEN_TOOL.firstPoint],
    ["escape", PEN_TOOL.escape],
  ] as const
).map(([key, label]) => ({
  kind: "select",
  key,
  get label() {
    return t(label);
  },
  options: [],
  readout: true,
}));

/** What the options read as while unset, and what Reset this tool returns
 *  them to (Direct Layout 12.12): a hexagon, the star off. */
export const POLYGON_OPTION_DEFAULTS = {
  sides: 6,
  star: false,
  starInset: 0,
} as const;
/** The star inset the Star option gives when none is set: Illustrator's
 *  Star defaults to Radius 2 = half of Radius 1. */
export const STAR_OPTION_DEFAULT_INSET = 50;

/** The Polygon (and Polygon Frame) tool's options: the sides, a Star switch
 *  and the star inset. They are read from the `paged.tool.polygon` settings
 *  key by both tools. */
export const POLYGON_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "number",
    key: "sides",
    get label() {
      return t(POLYGON_TOOL.sides);
    },
    min: 3,
    max: 100,
    step: 1,
    // Direct Layout 09.30 — the shapes people draw most, one choice each.
    preset: [
      {
        get label() {
          return t(POLYGON_TOOL.presetTriangle);
        },
        values: { sides: 3, star: false },
      },
      {
        get label() {
          return t(POLYGON_TOOL.presetHexagon);
        },
        values: { sides: 6, star: false },
      },
      {
        get label() {
          return t(POLYGON_TOOL.presetStar);
        },
        values: { sides: 5, star: true, starInset: STAR_OPTION_DEFAULT_INSET },
      },
      {
        get label() {
          return t(POLYGON_TOOL.presetBurst);
        },
        values: { sides: 12, star: true, starInset: 25 },
      },
    ],
  },
  {
    kind: "toggle",
    key: "star",
    get label() {
      return t(POLYGON_TOOL.star);
    },
  },
  {
    kind: "number",
    key: "starInset",
    get label() {
      return t(POLYGON_TOOL.starInset);
    },
    // Direct Layout 09.30 — the inset is the star's: hidden while Star is
    // off, and kept, so switching Star on again draws the same star.
    when: { key: "star", is: true },
    min: 0,
    // Engine ADR 1047: a live star's inset stops at 99 %.
    max: 99,
    step: 1,
    unit: "%",
  },
];

/** The Smooth tool's tolerance while unset, pt: half a point of slack —
 *  enough to drop the redundant anchors a freehand Pencil stroke leaves
 *  behind without visibly moving the curve. Matches the tolerance the
 *  path-ops capability probe uses. */
export const DEFAULT_TOLERANCE_PT = 1.5;
