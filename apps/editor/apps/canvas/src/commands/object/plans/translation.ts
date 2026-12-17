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

// The translation plan nudge and the Transform panel's X / Y share: the
// ops that move a selection rigidly (facts 7, 8 and 13).

import type {
  CanvasClient,
  ElementId,
  ElementProperties,
  Mutation,
  SceneTreeNode,
} from "@paged-media/client";
import { t } from "@paged-media/strings";
import { M } from "../messages";
import {
  NUDGE_LARGE_STEP_PT,
  NUDGE_STEP_PT,
  type NudgeDirection,
} from "../ids";
import {
  type PageItemId,
  describeElement,
  elementKey,
  isPageItem,
  treePlaces,
} from "./tree";
import { canClipBy, clipPathsInside, clippedContent } from "./clip";

/** A 2×3 affine as the wire carries it: `[a b c d tx ty]`. */
export type Affine = [number, number, number, number, number, number];

/** The step a nudge command stands for, in spread space (y grows
 *  DOWN the page, so "up" is negative). */
export function nudgeDelta(
  direction: NudgeDirection,
  large: boolean,
): [number, number] {
  const step = large ? NUDGE_LARGE_STEP_PT : NUDGE_STEP_PT;
  switch (direction) {
    case "left":
      return [-step, 0];
    case "right":
      return [step, 0];
    case "up":
      return [0, -step];
    case "down":
      return [0, step];
  }
}

/** `transform` moved by `(dx, dy)` in the PARENT's space. The linear
 *  part is untouched, which is the whole point: a rotated frame moves
 *  along the page's axes, not its own. `null` is the engine's identity. */
export function translated(
  transform: readonly number[] | null | undefined,
  dx: number,
  dy: number,
): Affine {
  const [a, b, c, d, tx, ty] = transform ?? [1, 0, 0, 1, 0, 0];
  return [a, b, c, d, tx + dx, ty + dy];
}

/**
 * A page step `(dx, dy)` as the step a group's STORED transform takes.
 *
 * A nested group's transform is stored relative to its parent group, so
 * inside a rotated or scaled ancestor a step along the page's axes is a
 * different step in the parent's frame. `own` is the group's stored
 * transform, `placed` its composed one (what `elementGeometry` answers
 * for the group); the parent's linear part is `placed · own⁻¹`, so the
 * step the stored transform takes is `own · placed⁻¹ · step` (linear
 * parts only). A top-level group has `placed = own`: the step is
 * unchanged.
 *
 * `placed` absent — an engine that answers no geometry for a group —
 * returns the step as it is, which is right for every top-level group
 * (and is what the nudge always did): applying `own`'s rotation without
 * the parent's would turn a rotated top-level group's step. A singular
 * `placed` does the same.
 */
export function stepInParentFrame(
  own: readonly number[] | null | undefined,
  placed: readonly number[] | null | undefined,
  dx: number,
  dy: number,
): [number, number] {
  if (!placed) return [dx, dy];
  const [a, b, c, d] = own ?? [1, 0, 0, 1];
  const [A, B, C, D] = placed;
  const det = A * D - B * C;
  if (!det) return [dx, dy];
  const vx = (D * dx - C * dy) / det;
  const vy = (-B * dx + A * dy) / det;
  return [a * vx + c * vy, b * vx + d * vy];
}

/** The page items a nudge moves: the selection without content
 *  addresses, without repeats, and without anything inside a group
 *  that is itself selected — the group's move already carries its
 *  members (fact 8), so moving them as well would move them twice.
 *  `roots` is only needed for that last rule; pass `null` when the
 *  selection holds no group alongside something else. */
export function nudgeTargets(
  selection: readonly ElementId[],
  roots: readonly SceneTreeNode[] | null,
): PageItemId[] {
  const out: PageItemId[] = [];
  const seen = new Set<string>();
  for (const id of selection) {
    if (!isPageItem(id)) continue;
    const key = elementKey(id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(id);
  }
  if (!roots) return out;
  const places = treePlaces(roots);
  return out.filter((id) => {
    const place = places.get(elementKey(id));
    return !place || !place.groups.some((g) => seen.has(elementKey(g)));
  });
}

/** A group's OWN `ItemTransform`, read off its property snapshot.
 *  `null` is identity; `undefined` means the snapshot does not carry
 *  one (the group is gone, or this is not a group's snapshot). */
export function ownTransformOf(
  props: ElementProperties | null,
): number[] | null | undefined {
  const entry = props?.entries.find((e) => e.path === "frameTransform");
  const value = entry?.value;
  if (!value || value.type !== "transform") return undefined;
  return value.value;
}

/** The reads a translation needs — a subset of `CanvasClient`, so a
 *  panel can plan one from the client it already holds. */
export type TranslationClient = Pick<
  CanvasClient,
  "sceneTree" | "elementGeometry" | "elementProperties"
>;

/** What `translationPlan` hands its caller: the ops, or why not. */
export type TranslationPlan =
  { ok: true; ops: Mutation[] } | { ok: false; reason: string };

/**
 * The ops that move `selection` by `(dx, dy)` in spread space, rigidly,
 * for every kind (facts 7, 8 and 13): a leaf rides `moveFrame` (its
 * whole transform, translated), a group `setGroupTransform`, a group's
 * own selected members are not moved twice, and whatever the object
 * layer clipped inside a moving clipping path moves by the same step.
 *
 * Shared by the nudge and by the Transform panel's X / Y, so a typed
 * position and an arrow press are one write path. Reads only; the
 * caller sends the ops (as ONE batch) and reports a refusal.
 */
export async function translationPlan(
  client: TranslationClient,
  selection: readonly ElementId[],
  dx: number,
  dy: number,
): Promise<TranslationPlan> {
  const holdsGroup = selection.some((id) => id.kind === "group");

  let roots: SceneTreeNode[] | null = null;
  if (holdsGroup && selection.length > 1) {
    try {
      roots = await client.sceneTree();
    } catch {
      return {
        ok: false,
        reason: t(M.treeUnreadableGroups),
      };
    }
  }
  const targets = nudgeTargets(selection, roots);
  const leaves = targets.filter((id) => id.kind !== "group");
  const groups = targets.filter((id) => id.kind === "group");

  const ops: Mutation[] = [];
  try {
    if (leaves.length > 0) {
      const geometry = await client.elementGeometry(leaves);
      const byKey = new Map(geometry.map((g) => [elementKey(g.id), g]));
      for (const leaf of leaves) {
        const item = byKey.get(elementKey(leaf));
        if (!item) {
          // No geometry is the engine saying this is not a free page
          // item — an anchored frame rides its text, a stale id is
          // gone. There is no transform to write back.
          return {
            ok: false,
            reason: t(M.noGeometry, { item: describeElement(leaf) }),
          };
        }
        ops.push({
          op: "moveFrame",
          args: {
            frameId: leaf.id,
            transform: translated(item.itemTransform, dx, dy),
          },
        });
      }
    }
    for (const group of groups) {
      const own = ownTransformOf(await client.elementProperties(group));
      if (own === undefined) {
        return {
          ok: false,
          reason: t(M.notInDocument, { item: describeElement(group) }),
        };
      }
      // A nested group steps in its parent's frame. Engines that answer
      // no geometry for a group leave `placed` absent: the step as is.
      let placed: readonly number[] | null = null;
      try {
        const [box] = await client.elementGeometry([group]);
        if (box) placed = box.itemTransform ?? [1, 0, 0, 1, 0, 0];
      } catch {
        // No box: today's step.
      }
      const [lx, ly] = stepInParentFrame(own, placed, dx, dy);
      ops.push({
        op: "setGroupTransform",
        args: { groupId: group.id, transform: translated(own, lx, ly) },
      });
    }
    // Fact 13 — what is pasted into a moving frame moves by the same
    // step, or the mask would slide over content that stayed. A group's
    // `setGroupTransform` rebases its MEMBERS, and pasted-in content is
    // no member, so frames inside a group count too.
    if (groups.length > 0 || leaves.some(canClipBy)) {
      roots ??= await client.sceneTree();
    }
    const containers = [
      ...leaves.filter(canClipBy),
      ...clipPathsInside(groups, roots),
    ];
    if (containers.length > 0 && roots) {
      const moving = new Set(targets.map(elementKey));
      const content = clippedContent(roots, containers).filter(
        (id) => !moving.has(elementKey(id)),
      );
      const contentLeaves = content.filter((id) => id.kind !== "group");
      if (contentLeaves.length > 0) {
        for (const item of await client.elementGeometry(contentLeaves)) {
          if (!isPageItem(item.id)) continue;
          ops.push({
            op: "moveFrame",
            args: {
              frameId: item.id.id,
              transform: translated(item.itemTransform, dx, dy),
            },
          });
        }
      }
      // A pasted-in group's frame is spread space (engine ADR 1010).
      for (const group of content.filter((id) => id.kind === "group")) {
        const own = ownTransformOf(await client.elementProperties(group));
        if (own === undefined) continue;
        ops.push({
          op: "setGroupTransform",
          args: { groupId: group.id, transform: translated(own, dx, dy) },
        });
      }
    }
  } catch (err) {
    return {
      ok: false,
      reason:
        `${t(M.positionUnreadable)} ` +
        `(${err instanceof Error ? err.message : String(err)}).`,
    };
  }
  return { ok: true, ops };
}
