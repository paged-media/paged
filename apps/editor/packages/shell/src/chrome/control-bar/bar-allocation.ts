/*
 * This file is part of paged (https://paged.media).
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

// The bar's part in the workspace allocator (editor ADR 1254; the Direct
// body's `layout/direct/allocation.tsx`, step 2 of `allocator.ts`). The
// bar decides what it moves to More: the workspace asks the bar's own
// allocator (`allocateBar`) at the root's width rather than keeping a rule
// of its own. While mounted the bar publishes what that takes: the width it
// needs with every entry in its full form, and the allocator over its
// entries now. The bar's optional parts are its own allocator's first step
// (compact forms), so it hands the workspace no samples of its own.

import {
  createValueStore,
  scoped,
  type EditorScope,
  type ValueStore,
} from "../../state/editor-scope";
import type { AllocatorInput } from "../../layout/direct/allocator";
import { allocateBar, type BarLayoutInput } from "./bar-layout";

/** What the workspace allocator takes of the bar (null: no bar mounted). */
export type WorkspaceBar = AllocatorInput["bar"];

/** The input of the bar's allocation, its width, hold and focus aside. */
export type BarAllocationInput = Omit<
  BarLayoutInput,
  "width" | "freeze" | "previous" | "active"
>;

/** The workspace's view of the bar. Pure: `required` is the width the bar
 *  takes with every entry full; `allocate(width)` names the entries the
 *  bar's own allocator moves to More whole at that width for want of
 *  room (an entry offered only, priority 0, is in More at any width and is
 *  not named). */
export function workspaceBarOf(
  input: BarAllocationInput,
): NonNullable<WorkspaceBar> {
  const roomy = allocateBar({ ...input, width: Number.MAX_SAFE_INTEGER });
  const always = new Set(roomy.more.filter((m) => m.whole).map((m) => m.id));
  return {
    required: roomy.used,
    samples: [],
    allocate: (width) => ({
      more: allocateBar({ ...input, width })
        .more.filter((m) => m.whole && !always.has(m.id))
        .map((m) => m.id),
    }),
  };
}

/** What identifies an input: the same key, the same answers. */
export function barAllocationKey(input: BarAllocationInput): string {
  return JSON.stringify([
    input.fixed,
    input.more,
    input.gap ?? null,
    input.ordered ?? false,
    input.entries.map((e) => [
      e.id,
      e.full,
      e.compact ?? null,
      e.label ?? null,
      e.hides ?? [],
      e.controls,
      e.priority ?? null,
      e.collapse ?? null,
      e.pinned ?? false,
    ]),
  ]);
}

const WORKSPACE_BAR = scoped("workspaceBar", () => ({
  key: null as string | null,
  store: createValueStore<WorkspaceBar>(null),
}));

/** This editor's published bar (null while no bar is mounted). */
export function workspaceBarStoreOf(
  scope: EditorScope,
): ValueStore<WorkspaceBar> {
  return scope.get(WORKSPACE_BAR).store;
}

/** Publish the mounted bar's allocation input; null when it unmounts. An
 *  input equal to the last one changes nothing. */
export function publishWorkspaceBar(
  scope: EditorScope,
  input: BarAllocationInput | null,
): void {
  const slot = scope.get(WORKSPACE_BAR);
  const key = input ? barAllocationKey(input) : null;
  if (key === slot.key) return;
  slot.key = key;
  slot.store.set(input ? workspaceBarOf(input) : null);
}
