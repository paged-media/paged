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

// Group, Ungroup and Select parent group.

import type { ElementId, SceneTreeNode } from "@paged-media/client";
import type { ObjectCommandDeps } from "../deps";
import {
  asOneMutation,
  blockedByEditContext,
  refusalOf,
  refused,
} from "../report";
import { groupMembersOf, parentGroupOf } from "../plans/tree";

/** Wrap the selection (≥ 2 page items — the InDesign floor) in a new
 *  group and select it. */
export async function groupSelection(deps: ObjectCommandDeps): Promise<void> {
  if (blockedByEditContext(deps, "Group")) return;
  const memberIds = [...deps.getSelection()];
  if (memberIds.length < 2) return;

  const reply = await deps.client.mutate({
    op: "createGroup",
    args: { memberIds },
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refused("Group", refusal));
    return;
  }
  // The engine echoes the minted group id, so follow-up verbs (move,
  // Ungroup, Arrange) address the group rather than its members.
  if (reply.kind === "mutationApplied" && reply.payload.createdId) {
    await deps.setSelection([reply.payload.createdId]);
  }
}

/** Dissolve every selected GROUP back into its members and select
 *  those members. A selection holding no group is a no-op. */
export async function ungroupSelection(deps: ObjectCommandDeps): Promise<void> {
  if (blockedByEditContext(deps, "Ungroup")) return;
  const selection = [...deps.getSelection()];
  const groups = selection.filter((id) => id.kind === "group");
  if (groups.length === 0) return;

  // Capture each group's direct members BEFORE the dissolve — the
  // group node vanishes from the tree afterwards.
  let roots: SceneTreeNode[] = [];
  try {
    roots = await deps.client.sceneTree();
  } catch {
    /* no tree — the dissolve still runs, the re-selection is thinner. */
  }
  const members: ElementId[] = [];
  for (const group of groups) {
    members.push(...groupMembersOf(roots, group.id as string));
  }

  const reply = await deps.client.mutate(
    asOneMutation(
      groups.map((group) => ({
        op: "dissolveGroup" as const,
        args: { groupId: group.id as string },
      })),
    ),
  );
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refused("Ungroup", refusal));
    return;
  }
  await deps.setSelection([
    ...selection.filter((id) => id.kind !== "group"),
    ...members,
  ]);
}

/** Climb one level: select the group CONTAINING the selection. Invoke
 *  again to climb another (nested groups cycle upward). Pure
 *  selection — no mutation. */
export async function selectParentGroup(
  deps: ObjectCommandDeps,
): Promise<void> {
  if (blockedByEditContext(deps, "Select parent group")) return;
  const selection = deps.getSelection();
  if (selection.length === 0) return;
  const roots = await deps.client.sceneTree();
  // The FIRST selected element anchors the climb.
  const parent = parentGroupOf(roots, selection[0]);
  if (!parent) return; // already at the top — an honest no-op.
  await deps.setSelection([parent]);
}
