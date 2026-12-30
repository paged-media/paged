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

// THE REPEAT TOOL. With a repeat selected (its artwork, a copy or its clip
// frame), a drag steers its settings, and which ones is its kind's:
//   · radial: the pointer is the centre of the circle, so radius and start
//     angle follow it and the artwork stays where it is;
//   · grid: the pointer is where the next cell lies, so the gaps follow it;
//     inside the artwork they are negative and the copies overlap;
//   · mirror: the pointer is a point of the axis, which runs across the drag.
// Shift snaps the angles to 45°, Escape cancels.
//
// The outlines are the engine's: what `updateRecipe` would draw with the
// settings of the moment (engine ADR 1551). Letting go writes the settings
// through the object model, as the bar does, so they and the copies are one
// undo step. Without a repeat the tool does nothing; the three make commands
// build one.

import type {
  BundleHost,
  CanvasPointerEvent,
  GestureHandler,
  ObjectOp,
} from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";
import type { Vec2 } from "@paged-media/vector-geometry";
import { repeatSteer, type RepeatSteer } from "@paged-media/vector-tools";

import { BAR } from "../bar/messages";
import { drawingPreview } from "../commands/drawing";
import { recipeAutoUpdateEnabled } from "../commands/recipe-auto-update";
import { recipeFor } from "../commands/recipes";
import {
  applyUpdateRepeat,
  repeatParams,
  type RepeatKind,
} from "../commands/repeat";
import { addressOf } from "../object-model/shared";
import { hostHere } from "../open-document";
import { pageBoxOf } from "../page-origin";
import { serial } from "./serial";

interface Drag {
  repeat: string;
  kind: RepeatKind;
  center: Vec2;
  size: Vec2;
  pageId: string;
  steer: RepeatSteer;
}

/** Write a drag's settings into `repeat`: through the object model where the
 *  copies are made again in the same undo step, else with the update command. */
export async function commitRepeatSteer(
  host: BundleHost,
  repeat: string,
  steer: RepeatSteer,
): Promise<void> {
  host = hostHere(host);
  if (
    recipeAutoUpdateEnabled(host) &&
    host.supports("document.mutate.amend@2")
  ) {
    const address = addressOf("repeat", repeat);
    const ops: ObjectOp[] = Object.entries(steer).map(([path, value]) => ({
      op: "set",
      address,
      path,
      value,
    }));
    const out = await host.objects.batch(ops, { label: t(BAR.repeatGroup) });
    if (out.applied) return;
    host.log.debug(
      `repeat tool: the parameter write was refused (${JSON.stringify(out)}) — updating instead`,
    );
  }
  await applyUpdateRepeat(host, { repeatId: repeat, ...steer });
}

export function createRepeatHandler(host: BundleHost): GestureHandler {
  const queue = serial(host, "repeat");
  let drag: Drag | null = null;
  /** The settings drawn last; only the newest are drawn. */
  let drawn: RepeatSteer | null = null;
  let here = host;
  /** The tool was put away: a press still being read arms nothing. */
  let away = false;

  const reset = () => {
    drag = null;
    drawn = null;
    host.overlay.setToolPreviews(null);
  };

  const preview = async () => {
    if (!drag || drag.steer === drawn) return;
    const { repeat, steer, pageId } = drag;
    drawn = steer;
    const shapes = await drawingPreview(
      here,
      { op: "updateRecipe", args: { recipe: repeat, repeat: steer } },
      pageId,
    );
    if (drag && !away) host.overlay.setToolPreviews(shapes);
  };

  const arm = async (pageId: string, point: Vec2) => {
    const found = await recipeFor(here, "repeat");
    if (!found) {
      here.log.debug("repeat tool: no repeat is selected");
      return;
    }
    const box = pageBoxOf(await here.document.elementGeometry(found.sources));
    if (!box || away) return;
    const [top, left, bottom, right] = box;
    const { kind } = repeatParams(found);
    const center: Vec2 = [(left + right) / 2, (top + bottom) / 2];
    const size: Vec2 = [right - left, bottom - top];
    const steer = repeatSteer(kind, center, point, size);
    drag = { repeat: found.id, kind, center, size, pageId, steer };
  };

  return {
    onActivate() {
      away = false;
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      away = true;
      reset();
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (e.button !== 0 || !e.pageId || !e.pagePoint) return;
      const { pageId, pagePoint } = e;
      here = hostHere(host);
      queue.run(() => arm(pageId, [pagePoint[0], pagePoint[1]]));
      queue.run(preview);
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!e.pagePoint) return;
      const point: Vec2 = [e.pagePoint[0], e.pagePoint[1]];
      const constrain = e.modifiers?.shift === true;
      queue.run(() => {
        if (!drag) return;
        const { kind, center, size } = drag;
        drag.steer = repeatSteer(kind, center, point, size, { constrain });
      });
      queue.run(preview);
    },
    onPointerUp() {
      queue.run(async () => {
        const done = drag;
        reset();
        if (done) await commitRepeatSteer(here, done.repeat, done.steer);
      });
    },
    onKey(e: KeyboardEvent) {
      if (e.key === "Escape") queue.run(reset);
    },
  };
}
