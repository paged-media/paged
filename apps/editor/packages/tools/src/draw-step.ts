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

// The name of a drawing tool's undo step ("Draw rectangle"). A drawn shape
// is a group of writes, the insert and its paint, and a group carries the
// name its caller gives it (engine ADR 1030, amendment).

import type { Mutation } from "@paged-media/client";
import { t } from "@paged-media/strings";

import { DRAW_STEPS } from "./messages";

type Op = { op: string; args?: { path?: string } };

const STEP_OF: Readonly<Record<string, string>> = {
  insertFrame: DRAW_STEPS.rectangle,
  insertOval: DRAW_STEPS.ellipse,
  insertLine: DRAW_STEPS.line,
  insertPath: DRAW_STEPS.path,
};

/** `mutation`, which makes a drawn shape, as a step named after the shape;
 *  a mutation that makes none, or already has a name, as it is. */
export function drawStep(mutation: Mutation): Mutation {
  const group =
    mutation.op === "batch"
      ? (mutation.args as { ops: Mutation[]; label?: string })
      : null;
  if (group?.label) return mutation;
  const ops = group?.ops ?? [mutation];
  const made = ops.find((o) => STEP_OF[o.op]);
  if (!made) return mutation;
  // The Polygon tool's path carries its number of sides.
  const polygon = (ops as Op[]).some((o) => o.args?.path === "frameShapeSides");
  const name = t(polygon ? DRAW_STEPS.polygon : STEP_OF[made.op]!);
  return { op: "batch", args: { ops, label: name } } as Mutation;
}
