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

// Free Transform's NUMERIC amounts (Direct Layout 09.11): a scale, a turn
// or a shear of the selection about the editor's reference point, shown
// before it is applied. Each drives the engine's own arm, the one a drag
// of the box drives: begun and updated, it previews on the page; committed
// it is one undo step; cancelled, the artwork is as it was. The shear's
// one-shot twin is `shearSelectionBy` (./free-transform-tool).

import type { ElementId, GestureAnchor } from "@paged-media/client";

import type { FreeTransformBox } from "./free-transform-tool";

export type TransformAmount =
  | { kind: "scale"; sx: number; sy: number }
  | { kind: "rotate"; degrees: number }
  | { kind: "shear"; degrees: number };

/** What the numeric arms need of the engine client. */
export interface TransformArmClient {
  beginGesture(
    nodes: ElementId[],
    gesture: { kind: "scale" | "rotate" | "shear" },
    anchor: GestureAnchor,
  ): Promise<number>;
  updateGesture(
    handle: number,
    delta: [number, number],
    modifiers: { shift: boolean; alt: boolean },
  ): Promise<unknown>;
  commitGesture(handle: number): Promise<unknown>;
  cancelGesture(handle: number): Promise<unknown>;
}

/** How far from the pivot the arm is gripped, in points. */
const LEVER = 100;

/** Where the arm is gripped and how far it moves for `amount` (pure); null
 *  for an amount that changes nothing or cannot be made. */
export function transformArmOf(
  amount: TransformAmount,
  pivot: readonly [number, number],
): { grip: [number, number]; delta: [number, number] } | null {
  const [px, py] = pivot;
  switch (amount.kind) {
    case "scale": {
      const { sx, sy } = amount;
      if (!(sx > 0 && sy > 0 && Number.isFinite(sx) && Number.isFinite(sy)))
        return null;
      if (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9) return null;
      return {
        grip: [px + LEVER, py + LEVER],
        delta: [LEVER * (sx - 1), LEVER * (sy - 1)],
      };
    }
    case "rotate": {
      // Counter-clockwise on the page for a positive angle, as the
      // rotation angle reads (y grows down the page).
      const a = (amount.degrees * Math.PI) / 180;
      if (!Number.isFinite(a) || Math.abs(a) < 1e-9) return null;
      return {
        grip: [px + LEVER, py],
        delta: [LEVER * Math.cos(a) - LEVER, -LEVER * Math.sin(a)],
      };
    }
    case "shear": {
      // The Shear tool's arm: gripped one lever above the pivot, slid
      // along x by tan(angle) times the lever.
      const k = Math.tan((amount.degrees * Math.PI) / 180);
      if (!Number.isFinite(k) || Math.abs(k) < 1e-9) return null;
      return { grip: [px, py - LEVER], delta: [-k * LEVER, 0] };
    }
  }
}

/** An amount on show: change it, apply it (one undo step) or drop it. */
export interface TransformPreview {
  readonly kind: TransformAmount["kind"];
  /** Show another amount of the same kind; false for another kind or one
   *  that cannot be made (the preview is unchanged). */
  update(amount: TransformAmount): Promise<boolean>;
  commit(): Promise<void>;
  cancel(): Promise<void>;
}

/** Begin showing `amount` on the box's items about `pivot` (page space);
 *  null when it changes nothing. */
export async function previewTransform(
  client: TransformArmClient,
  box: FreeTransformBox,
  pivot: readonly [number, number],
  amount: TransformAmount,
): Promise<TransformPreview | null> {
  const arm = transformArmOf(amount, pivot);
  if (!arm) return null;
  const anchor: GestureAnchor = {
    pageId: box.pageId,
    pointInPage: arm.grip,
    pivotInPage: [pivot[0], pivot[1]],
    ...(amount.kind === "shear" ? { shearAxis: "x" as const } : {}),
  } as GestureAnchor;
  const handle = await client.beginGesture(
    box.targets,
    { kind: amount.kind },
    anchor,
  );
  const plain = { shift: false, alt: false };
  try {
    await client.updateGesture(handle, arm.delta, plain);
  } catch (err) {
    await client.cancelGesture(handle).catch(() => {});
    throw err;
  }
  let open = true;
  return {
    kind: amount.kind,
    async update(next) {
      if (!open || next.kind !== amount.kind) return false;
      // The grip stays where the gesture began; only the reach changes.
      const moved = transformArmOf(next, pivot);
      if (!moved) return false;
      await client.updateGesture(handle, moved.delta, plain);
      return true;
    },
    async commit() {
      if (!open) return;
      open = false;
      await client.commitGesture(handle);
    },
    async cancel() {
      if (!open) return;
      open = false;
      await client.cancelGesture(handle).catch(() => {});
    },
  };
}
