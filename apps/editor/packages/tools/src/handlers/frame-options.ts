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

// Direct Layout 09.29 (editor ADR 1255) — what the three FRAME tools share:
// the ratio a drag keeps and the fitting rule a new frame carries for the
// picture placed into it later. One settings namespace, `paged.tool.frame`,
// so switching between the Rectangle, Ellipse and Polygon Frame tools
// keeps both. They are app state, like every tool option: drawing a frame
// writes the rule onto the frame and loads no picture.
//
// The rule rides the frame's `frameFittingType` (IDML's
// `FittingOnEmptyFrame`), which a rectangle, an oval and a polygon hold
// alike (engine ADR 1398), so each of the three Frame tools writes it and
// a picture placed later is cropped by it inside the frame's own path.

import type { Mutation } from "@paged-media/client";
import type {
  PagedEditor,
  ToolOptionField,
  ToolOptionsSpec,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

export const FRAME_SETTINGS_ID = "paged.tool.frame";
export const RECTANGLE_FRAME_TOOL_ID = "paged.tool.rectangleFrame";
export const ELLIPSE_FRAME_TOOL_ID = "paged.tool.ellipseFrame";
export const POLYGON_FRAME_TOOL_ID = "paged.tool.polygonFrame";
/** The frame tools, in the order the Shape switch offers them. */
export const FRAME_TOOL_IDS = [
  RECTANGLE_FRAME_TOOL_ID,
  ELLIPSE_FRAME_TOOL_ID,
  POLYGON_FRAME_TOOL_ID,
] as const;

export const FRAME_TOOL = defineMessages("tools.frame", {
  ratio: "Ratio",
  ratioFree: "Free",
  fitting: "Fitting",
  fittingNone: "None",
  fittingFill: "Fill and crop",
  fittingFit: "Fit whole picture",
  fittingStretch: "Stretch to frame",
  fittingCenter: "Center at actual size",
});

/** The ratios a frame drag keeps, width over height. */
const RATIOS: Readonly<Record<string, number>> = {
  "1:1": 1,
  "4:3": 4 / 3,
  "3:2": 3 / 2,
  "16:9": 16 / 9,
  "3:4": 3 / 4,
  "2:3": 2 / 3,
};

/** The fitting rules a frame may carry: core's `frameFittingType` values
 *  that fit a picture to its frame. */
export const FRAME_FITTINGS = [
  "None",
  "FillProportionally",
  "Proportionally",
  "ContentToFrame",
  "CenterContent",
] as const;

/** What the frame options read as while unset, and what Reset returns
 *  them to: a free drag and no rule. */
export const FRAME_OPTION_DEFAULTS = {
  ratio: "free",
  fitting: "None",
} as const;

const ratioOption = (value: string) => ({
  value,
  // The ratio sign, as the brief writes it (4∶3), not a colon.
  label: value.replace(":", "∶"),
});

export const FRAME_OPTION_FIELDS: ToolOptionField[] = [
  {
    kind: "select",
    key: "ratio",
    get label() {
      return t(FRAME_TOOL.ratio);
    },
    options: [
      {
        value: "free",
        get label() {
          return t(FRAME_TOOL.ratioFree);
        },
      },
      ...Object.keys(RATIOS).map(ratioOption),
    ],
  },
  {
    kind: "select",
    key: "fitting",
    get label() {
      return t(FRAME_TOOL.fitting);
    },
    options: (
      [
        ["None", FRAME_TOOL.fittingNone],
        ["FillProportionally", FRAME_TOOL.fittingFill],
        ["Proportionally", FRAME_TOOL.fittingFit],
        ["ContentToFrame", FRAME_TOOL.fittingStretch],
        ["CenterContent", FRAME_TOOL.fittingCenter],
      ] as const
    ).map(([value, key]) => ({
      value,
      get label() {
        return t(key);
      },
    })),
  },
];

/** The frame tools' shared options (the bar's Ratio and Fitting). */
export const FRAME_OPTIONS: ToolOptionsSpec = {
  toolId: FRAME_SETTINGS_ID,
  fields: FRAME_OPTION_FIELDS,
};

type Settings = Pick<PagedEditor["toolSettings"], "getValue">;

/** The ratio a frame drag keeps (width over height), or null: free. */
export function frameRatio(settings: Settings): number | null {
  const v = settings.getValue(FRAME_SETTINGS_ID, "ratio");
  return typeof v === "string" ? (RATIOS[v] ?? null) : null;
}

/** The fitting rule a new frame carries, or null: none. */
export function frameFitting(settings: Settings): string | null {
  const v = settings.getValue(FRAME_SETTINGS_ID, "fitting");
  return typeof v === "string" &&
    v !== "None" &&
    (FRAME_FITTINGS as readonly string[]).includes(v)
    ? v
    : null;
}

/**
 * `end` moved so that the drag from `start` keeps `ratio` (width over
 * height): the larger extent wins, as Shift's square does, and each axis
 * keeps its sign so the frame grows toward the pointer.
 */
export function endForRatio(
  start: readonly [number, number],
  end: readonly [number, number],
  ratio: number,
): [number, number] {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const w = Math.max(Math.abs(dx), Math.abs(dy) * ratio);
  const h = w / ratio;
  return [start[0] + Math.sign(dx || 1) * w, start[1] + Math.sign(dy || 1) * h];
}

/**
 * Frame inserts carrying the fitting rule: each insert (a batch's own
 * ops, for a polygon's) followed by its `frameFittingType` on the batch's
 * `$created` of `kind`, so a grid's every cell holds it. One batch, one
 * undo step. No rule: the inserts as they are (one alone, unbatched).
 */
export function withFrameFitting(
  inserts: readonly Mutation[],
  fitting: string | null,
  kind: "rectangle" | "oval" | "polygon" = "rectangle",
): Mutation {
  if (!fitting)
    return inserts.length === 1
      ? inserts[0]!
      : ({ op: "batch", args: { ops: [...inserts] } } as Mutation);
  const ops: Mutation[] = inserts.flatMap((insert) => [
    ...(insert.op === "batch"
      ? (insert.args as { ops: Mutation[] }).ops
      : [insert]),
    {
      op: "setElementProperty",
      args: {
        elementId: { kind, id: "$created" },
        path: "frameFittingType",
        value: { type: "text", value: fitting },
      },
    } as Mutation,
  ]);
  return { op: "batch", args: { ops } } as Mutation;
}
