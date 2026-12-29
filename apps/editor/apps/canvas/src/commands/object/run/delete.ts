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

// Delete: the selection in one batch.

import type { ElementId, SceneTreeNode } from "@paged-media/client";
import { t } from "@paged-media/strings";
import { M } from "../messages";
import type { ObjectCommandDeps } from "../deps";
import {
  asOneMutation,
  blockedByEditContext,
  refusalOf,
  refused,
  verbText,
} from "../report";
import { elementKey, isPageItem } from "../plans/tree";
import { deletePlan } from "../plans/delete";

/**
 * Delete every selected page item in ONE batch — one undo step brings
 * all of them back, at the z slots they left. Afterwards nothing of it is
 * selected. Cut names its `items`: what it copied, whatever is selected by
 * then, and that stays selected.
 *
 * Two ways this ends without deleting, each of them reported:
 *
 *  · THE PLAN REFUSES — an item inside a group that is staying
 *    (`deletePlan`).
 *  · THE ENGINE REFUSES — an id it cannot resolve, or an item pasted
 *    into a container ("release it before removing"). A batch is
 *    atomic, so a refusal deletes nothing; the engine's sentence is
 *    surfaced verbatim.
 */
export async function deleteSelection(
  deps: ObjectCommandDeps,
  items: readonly ElementId[] = deps.getSelection(),
): Promise<void> {
  if (blockedByEditContext(deps, "Delete")) return;
  const selection = [...items];
  if (!selection.some(isPageItem)) return;

  // The tree is not optional here the way it is for Arrange: without
  // it a group cannot be taken apart, and a member of a surviving group
  // cannot be told from a free item.
  let roots: SceneTreeNode[];
  try {
    roots = await deps.client.sceneTree();
  } catch {
    deps.report("error", refused("Delete", t(M.treeUnreadableNothingRemoved)));
    return;
  }

  const plan = deletePlan(selection, roots);
  if (!plan.ok) {
    deps.report("error", refused("Delete", plan.reason));
    return;
  }
  // Fact 13 — a frame's pasted-in content goes with it: the engine
  // removes it with its container (0.65+), a pasted-in group too (engine
  // ADR 1010), and one undo puts it back inside.
  if (plan.ops.length === 0) return;

  const reply = await deps.client.mutate(
    asOneMutation(plan.ops),
    plan.ops.length > 1 ? { label: verbText("Delete") } : {},
  );
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refused("Delete", refusal));
    return;
  }

  const gone = new Set([...selection, ...plan.removed].map(elementKey));
  await deps.setSelection(
    deps.getSelection().filter((id) => !gone.has(elementKey(id))),
  );
}
