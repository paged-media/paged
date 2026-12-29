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

// Make, Release and Edit contents of a clipping mask.

import type { ElementId, Mutation, SceneTreeNode } from "@paged-media/client";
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
import {
  type PageItemId,
  describeElement,
  elementKey,
  groupMembersOf,
  isPageItem,
} from "../plans/tree";
import {
  canClipBy,
  clipGroupContent,
  clipGroupFor,
  clipPlan,
  pastedInContentOf,
} from "../plans/clip";
import { type ClipRelease, releasePlan } from "../plans/release";

/** Each selected item's LAYER position, when the document has more
 *  than one layer — the renderer sorts by layer before stacking order
 *  (fact 3), so "topmost" means topmost layer first. `undefined` when
 *  there is one layer or the reads fail: stacking order alone decides. */
async function layerPositions(
  deps: ObjectCommandDeps,
  selection: readonly ElementId[],
): Promise<Map<string, number> | undefined> {
  try {
    const layers = await deps.client.layers();
    if (layers.length < 2) return undefined;
    // `z == 0` is the BACKMOST layer (the wire's own LayerSummary doc).
    const zOf = new Map(layers.map((l) => [l.selfId, l.z]));
    const out = new Map<string, number>();
    for (const id of selection.filter(isPageItem)) {
      const entry = (await deps.client.elementProperties(id))?.entries.find(
        (e) => e.path === "itemLayer",
      );
      const layer = entry?.value?.type === "text" ? entry.value.value : null;
      out.set(
        elementKey(id),
        (layer != null ? zOf.get(layer) : undefined) ?? 0,
      );
    }
    return out;
  } catch {
    return undefined;
  }
}

/**
 * Make clipping mask — Illustrator's rule: the TOPMOST selected object
 * becomes the clipping path and the rest its content, as ONE clip group
 * and so one undo step (fact 10). Afterwards the clip group is selected.
 *
 * Refused, with the reason, before the wire: fewer than two objects, a
 * topmost object that cannot clip, an object inside a group
 * (`clipPlan`). Refused by the engine, verbatim: anything else (two
 * spreads, a path that holds pasted-in content, a stale id) — nothing is
 * half clipped.
 */
export async function makeClippingMask(deps: ObjectCommandDeps): Promise<void> {
  if (blockedByEditContext(deps, "Make clipping mask")) return;
  const selection = [...deps.getSelection()];
  if (!selection.some(isPageItem)) return;

  let roots: SceneTreeNode[];
  try {
    roots = await deps.client.sceneTree();
  } catch {
    deps.report(
      "error",
      refused("Make clipping mask", t(M.treeUnreadableTopmost)),
    );
    return;
  }
  const layerZ = await layerPositions(deps, selection);
  const plan = clipPlan(selection, roots, { layerZ });
  if (!plan.ok) {
    deps.report("error", refused("Make clipping mask", plan.reason));
    return;
  }
  const reply = await deps.client.mutate(asOneMutation(plan.ops), {
    label: verbText("Make clipping mask"),
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refused("Make clipping mask", refusal));
    return;
  }
  if (reply.kind === "mutationApplied" && reply.payload.createdId) {
    await deps.setSelection([reply.payload.createdId]);
  }
}

/** What the selection names to release or edit: the clip groups it
 *  holds or sits in, and the frames it selects that hold pasted-in
 *  content, each once. */
function clippingTargets(
  roots: readonly SceneTreeNode[],
  selection: readonly ElementId[],
): { groups: PageItemId[]; frames: ClipRelease[]; empty: PageItemId[] } {
  const groups: PageItemId[] = [];
  const frames: ClipRelease[] = [];
  const empty: PageItemId[] = [];
  const seen = new Set<string>();
  for (const id of selection) {
    if (!isPageItem(id)) continue;
    const group = clipGroupFor(roots, id);
    if (group) {
      if (!seen.has(elementKey(group))) groups.push(group);
      seen.add(elementKey(group));
      continue;
    }
    if (!canClipBy(id) || seen.has(elementKey(id))) continue;
    seen.add(elementKey(id));
    const content = pastedInContentOf(roots, id);
    if (content.length > 0) frames.push({ container: id, content });
    else empty.push(id);
  }
  return { groups, frames, empty };
}

/**
 * Release clipping mask — in ONE batch and one undo step: every clip
 * group the selection holds or sits in is dissolved (its members stay in
 * place, the former path on top), and every selected frame's pasted-in
 * content pops out beneath it, in order (`releasePlan`, fact 12).
 * Afterwards the released objects are selected, as Illustrator leaves
 * them.
 */
export async function releaseClippingMask(
  deps: ObjectCommandDeps,
): Promise<void> {
  if (blockedByEditContext(deps, "Release clipping mask")) return;
  const selection = [...deps.getSelection()];
  if (!selection.some(isPageItem)) return;

  let roots: SceneTreeNode[];
  try {
    roots = await deps.client.sceneTree();
  } catch {
    deps.report(
      "error",
      refused("Release clipping mask", t(M.clipsUnreadable)),
    );
    return;
  }
  const { groups, frames, empty } = clippingTargets(roots, selection);
  if (groups.length === 0 && frames.length === 0) {
    deps.report(
      "error",
      refused(
        "Release clipping mask",
        empty.length > 0
          ? t(M.noClipContent, {
              items: empty.map(describeElement).join(", "),
            })
          : t(M.selectClipPath),
      ),
    );
    return;
  }
  const released: ElementId[] = [];
  for (const group of groups) {
    released.push(...groupMembersOf(roots, group.id));
  }
  const ops: Mutation[] = [
    ...groups.map((group) => ({
      op: "dissolveGroup" as const,
      args: { groupId: group.id },
    })),
    ...releasePlan(frames, roots),
  ];
  const reply = await deps.client.mutate(asOneMutation(ops), {
    label: verbText("Release clipping mask"),
  });
  const refusal = refusalOf(reply);
  if (refusal) {
    deps.report("error", refused("Release clipping mask", refusal));
    return;
  }
  await deps.setSelection([
    ...released,
    ...frames.flatMap((r) => r.content),
    ...frames.map((r) => r.container),
  ]);
}

/**
 * Edit clipping mask contents — Illustrator's Edit Contents: select
 * what the mask clips, leaving the clipping path out, so the content can
 * be moved, restyled or deleted inside the mask. For a clip group that
 * is its members but the top-most; for a frame, its pasted-in content.
 * Selects; writes nothing.
 */
export async function editClippingContents(
  deps: ObjectCommandDeps,
): Promise<void> {
  if (blockedByEditContext(deps, "Edit clipping mask contents")) return;
  const selection = [...deps.getSelection()];
  if (!selection.some(isPageItem)) return;
  let roots: SceneTreeNode[];
  try {
    roots = await deps.client.sceneTree();
  } catch {
    deps.report(
      "error",
      refused("Edit clipping mask contents", t(M.treeUnreadable)),
    );
    return;
  }
  const { groups, frames } = clippingTargets(roots, selection);
  const content: PageItemId[] = [
    ...groups.flatMap((g) => clipGroupContent(roots, g).content),
    ...frames.flatMap((f) => f.content),
  ];
  if (content.length === 0) {
    deps.report(
      "error",
      refused("Edit clipping mask contents", t(M.selectClipPath)),
    );
    return;
  }
  await deps.setSelection(content);
}
