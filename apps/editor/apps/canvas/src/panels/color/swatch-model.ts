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

// What the Swatches browser and its two drawers share: the provider-first
// write lane (ADR 023) and the colour-group edits, each one step.

import type {
  ColorGroupSummary,
  Mutation,
  SwatchSummary,
} from "@paged-media/client";
import type { ShellObjectOp } from "@paged-media/shell";

/** Core's own op through the panel's provider-first lane; the object-model
 *  ops are its form over the engine. Resolves whether it applied, and the
 *  reason when it did not. */
export type SwatchWrite = (
  mutation: Mutation,
  what: string,
  objectOps?: readonly ShellObjectOp[],
) => Promise<{ applied: boolean; reason: string | null }>;

/** What the browser hands a drawer. */
export interface SwatchContext {
  swatches: readonly SwatchSummary[];
  groups: readonly ColorGroupSummary[];
  write: SwatchWrite;
  /** The rows come from an edit context, not the document. */
  provided: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canGroup: boolean;
  /** Open another swatch's definition, a group, or the list again. */
  open: (view: SwatchView) => void;
}

export type SwatchView =
  | { kind: "list" }
  | { kind: "definition"; id: string; focus?: "name" }
  | { kind: "group"; id: string; focus?: "name" };

/** A group with these members, as one edit. */
export function editGroup(
  group: ColorGroupSummary,
  members: readonly string[],
  name: string = group.name,
): Mutation {
  return {
    op: "editColorGroup",
    args: {
      groupId: group.selfId,
      spec: { selfId: group.selfId, name, members: [...members] },
    },
  } as Mutation;
}

/** Moves `ids` into `target` (`null`: into no group): every group that
 *  holds one of them loses it, the target gains them, as one batch. */
export function moveToGroup(
  groups: readonly ColorGroupSummary[],
  ids: readonly string[],
  target: string | null,
): Mutation | null {
  const moving = new Set(ids);
  const ops: Mutation[] = [];
  for (const g of groups) {
    if (g.selfId === target) {
      const members = [
        ...g.members,
        ...ids.filter((id) => !g.members.includes(id)),
      ];
      if (members.length !== g.members.length) ops.push(editGroup(g, members));
    } else if (g.members.some((m) => moving.has(m))) {
      ops.push(
        editGroup(
          g,
          g.members.filter((m) => !moving.has(m)),
        ),
      );
    }
  }
  if (ops.length === 0) return null;
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as Mutation);
}

/** The address the object model gives a swatch. */
export const swatchAddress = (id: string) => `swatch:${id}`;
