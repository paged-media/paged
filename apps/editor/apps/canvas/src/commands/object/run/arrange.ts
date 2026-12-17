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

// Arrange: the four stacking verbs over the selection.

import { t } from "@paged-media/strings";
import { M } from "../messages";
import type { ArrangeTarget } from "../ids";
import type { ObjectCommandDeps } from "../deps";
import {
  asOneMutation,
  blockedByEditContext,
  refusalOf,
  refused,
} from "../report";
import { zSlots } from "../plans/tree";
import { arrangePlan } from "../plans/arrange";

/** Arrange the current selection. Multi-selection keeps its relative
 *  order — see `arrangePlan`. */
export async function arrangeSelection(
  deps: ObjectCommandDeps,
  target: ArrangeTarget,
): Promise<void> {
  if (blockedByEditContext(deps, "Arrange")) return;
  const selection = [...deps.getSelection()];
  if (selection.length === 0) return;

  let plan = selection;
  try {
    plan = arrangePlan(
      selection,
      zSlots(await deps.client.sceneTree()),
      target,
    );
  } catch {
    // An unreadable tree leaves selection order in place rather than
    // aborting: the single-selection case (the common one) is correct
    // either way, and a multi-selection still moves.
  }
  if (plan.length === 0) return; // every operand was blocked — nothing to do.

  const reply = await deps.client.mutate(
    asOneMutation(
      plan.map((elementId) => ({
        op: "reorderElement" as const,
        args: { elementId, to: target },
      })),
    ),
  );
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refused("Arrange", refusal));
    return;
  }
  await reportLayerLimit(deps);
}

/** Fact 3, surfaced rather than discovered. The z table moved; whether
 *  anything moves ON CANVAS depends on `ItemLayer`, which outranks it.
 *  Best-effort — a failed layers read never turns a successful arrange
 *  into an error. */
async function reportLayerLimit(deps: ObjectCommandDeps): Promise<void> {
  try {
    const layers = await deps.client.layers();
    if (layers.length > 1) {
      deps.report("info", t(M.layerLimit, { count: layers.length }));
    }
  } catch {
    /* no layers read — the arrange still applied. */
  }
}
