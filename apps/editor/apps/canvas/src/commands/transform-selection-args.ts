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

// Editor ADR 1240, amendment 1 — `paged.object.transformSelection`: what a
// recorded canvas gesture replays through. A step says what the gesture did
// to the selection (`UXI-MUT-013`), and this command does it to the
// selection a replay hands it, as one undo step (engine ADR 1528):
//
//   move       by (dx, dy) pt                              transformItems
//   duplicate  a copy of the targets offset by (dx, dy)    duplicateElements
//   resize     each frame's own box made width × height,
//              its anchor kept                             resizeItems
//   scale      the box around the targets made
//              width × height about its anchor             transformItems
//   rotate     by `angle` (degrees clockwise on the page)
//              about the centre of the box around them     transformItems
//
// A side the step leaves out keeps its size.

import {
  TRANSFORM_ANCHORS,
  TRANSFORM_SELECTION_COMMAND,
  type ShellObjectOp,
  type ShellValueType,
  type TransformAnchor,
} from "@paged-media/shell";

import { HANDLE_ANCHOR } from "./box-anchors";

export { TRANSFORM_SELECTION_COMMAND };

export const TRANSFORM_SELECTION_KINDS = [
  "move",
  "duplicate",
  "resize",
  "scale",
  "rotate",
] as const;
export type TransformSelectionKind = (typeof TRANSFORM_SELECTION_KINDS)[number];

/** The command's declared args (ADR 323): what a replay's payload and its
 *  parameters are checked against. */
export const TRANSFORM_SELECTION_ARGS: ShellValueType = {
  kind: "struct",
  fields: {
    targets: { kind: "list", of: { kind: "text" } },
    transform: { kind: "enum", members: TRANSFORM_SELECTION_KINDS },
    dx: { kind: "number", unit: "pt", optional: true },
    dy: { kind: "number", unit: "pt", optional: true },
    width: { kind: "number", unit: "pt", optional: true },
    height: { kind: "number", unit: "pt", optional: true },
    anchor: { kind: "enum", members: TRANSFORM_ANCHORS, optional: true },
    angle: { kind: "number", unit: "deg", optional: true },
  },
};

export interface TransformSelectionArgs {
  targets: readonly string[];
  transform: TransformSelectionKind;
  dx?: number;
  dy?: number;
  width?: number;
  height?: number;
  anchor?: TransformAnchor;
  angle?: number;
}

/** Why the args cannot be done, or null. */
export function transformSelectionRefusal(
  args: TransformSelectionArgs,
): string | null {
  const need = (k: keyof TransformSelectionArgs) =>
    typeof args[k] === "number" && Number.isFinite(args[k] as number);
  switch (args.transform) {
    case "move":
    case "duplicate":
      return need("dx") || need("dy")
        ? null
        : `${args.transform} needs dx or dy`;
    case "resize":
    case "scale":
      if (!need("width") && !need("height"))
        return `${args.transform} needs a width or a height`;
      if ((args.width ?? 1) <= 0 || (args.height ?? 1) <= 0)
        return `${args.transform} needs a positive size`;
      return null;
    case "rotate":
      return need("angle") ? null : "rotate needs an angle";
  }
}

/** The one operation of a transform (none without targets). */
export function transformSelectionOps(
  args: TransformSelectionArgs,
): ShellObjectOp[] {
  const items = [...args.targets];
  if (items.length === 0) return [];
  const anchor = HANDLE_ANCHOR[args.anchor ?? "center"];
  const by = [args.dx ?? 0, args.dy ?? 0];
  const op = (command: string, rest: Record<string, unknown>) => [
    { op: "invoke" as const, command: `core.${command}`, args: rest },
  ];
  switch (args.transform) {
    case "duplicate":
      return op("duplicateElements", { elementIds: items, offset: by });
    case "move":
      return op("transformItems", { items, change: { translate: by } });
    case "rotate":
      return op("transformItems", {
        items,
        change: { rotate: -(args.angle ?? 0) },
        about: "CenterAnchor",
      });
    case "scale":
      return op("transformItems", {
        items,
        change: { size: [args.width ?? null, args.height ?? null] },
        about: anchor,
      });
    case "resize":
      return op("resizeItems", {
        items,
        ...(args.width !== undefined ? { width: args.width } : {}),
        ...(args.height !== undefined ? { height: args.height } : {}),
        anchor,
      });
  }
}
