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

// The Curvature tool's gesture handler — a thin, host-routed shim over
// vector-tools' CurvatureMachine (the pen-machine division of labor):
// pointer/key events feed the machine, the snapshot's rubber curve goes
// out through `host.overlay.setToolPreview` as the cubic
// `ToolPreviewPath` (B-07), and the commit becomes ONE `insertPath`
// through `host.document.mutate` (facade-only — B-17), painted with the
// graphic default in the same batch (`./graphic-default.ts`).

import type {
  BundleHost,
  CanvasPointerEvent,
  GestureHandler,
} from "@paged-media/plugin-api";

import { snapBypassHeld } from "@paged-media/helpers";
import { refusalReason } from "@paged-media/panel-kit";
import {
  CurvatureMachine,
  createSnapper,
  curvaturePreview,
  type CurvatureCommit,
  type CurvatureSnapshot,
} from "@paged-media/vector-tools";

import { defineMessages, t } from "@paged-media/strings";

import { graphicPaintFor, withGraphicPaint } from "./graphic-default";
import { insertPathMutationFor } from "./insert-path";
import { sayRefused } from "../commands/drawing";
import { hostHere } from "../open-document";

const M = defineMessages("draw.curvature", { doing: "draw the path" });

/** Screen-space radius for close-the-path / corner-toggle clicks. */
const CLICK_TOLERANCE_PX = 8;

export function createCurvatureHandler(host: BundleHost): GestureHandler {
  let machine: CurvatureMachine | null = null;
  let pageId: string | null = null;
  /** How many points the run in progress has. */
  let points = 0;

  const reset = () => {
    machine = null;
    pageId = null;
    points = 0;
    host.overlay.setToolPreview(null);
  };

  /** Rejects with the reason when the path was not written. */
  const write = async (c: CurvatureCommit, page: string): Promise<void> => {
    const here = hostHere(host);
    const paint = await graphicPaintFor(here).catch(() => null);
    const outcome = await here.document.mutate(
      withGraphicPaint(insertPathMutationFor(page, c.anchors, c.open), paint),
    );
    if (!outcome.applied) throw new Error(refusalReason(outcome.error));
    if (outcome.createdId)
      await here.selection.set([outcome.createdId]).catch(() => {});
  };

  const say = (err: unknown) =>
    sayRefused(
      host,
      "curvature",
      t(M.doing),
      err instanceof Error ? err.message : String(err),
    );

  const commit = (snapshot: CurvatureSnapshot) => {
    const c = snapshot.commit;
    const page = pageId;
    reset();
    if (!c || !page) return;
    void write(c, page).catch(say);
  };

  /** Put the run in progress into the document; it goes on when the write
   *  does not happen. One point is no path yet and stays. */
  const finish = async () => {
    if (!machine || !pageId || points < 2) return;
    const { commit: path } = machine.handle({ type: "key", key: "Enter" });
    try {
      if (path) await write(path, pageId);
    } catch (err) {
      sync(machine.reopen());
      throw err;
    }
    reset();
  };

  const sync = (snapshot: CurvatureSnapshot) => {
    if (snapshot.commit) {
      commit(snapshot);
      return;
    }
    if (!snapshot.active) {
      reset();
      return;
    }
    points = snapshot.anchors.length;
    host.overlay.setToolPreview(
      pageId ? curvaturePreview(snapshot, pageId, { dashed: true }) : null,
    );
  };

  // C-68 — points snap through the engine (engine ADR 125: every visible
  // element, guides, the page, this run's own placed points), with the
  // snapper the host's Pen uses too (vector-tools' `createSnapper`). The
  // platform's primary modifier held bypasses (editor ADR 1226). The engine answer is asynchronous, so pointer and key
  // events run IN ORDER on one chain — a machine must never see an up
  // before the down it follows.
  const snapper = createSnapper((query) => host.document.snapPoint(query));
  let placed: [number, number][] = [];
  const at = async (
    e: CanvasPointerEvent,
  ): Promise<[number, number] | null> => {
    if (!e.pageId || !e.pagePoint) return null;
    const p = await snapper.snap({
      pageId: e.pageId,
      point: e.pagePoint,
      // CSS px per pt at the current zoom.
      cameraScale: 1 / host.viewport.pxToPt(1),
      extra: placed,
      bypass: snapBypassHeld(e.modifiers),
    });
    return [p[0], p[1]];
  };
  let chain: Promise<void> = Promise.resolve();
  const enqueue = (step: () => Promise<void> | void) => {
    chain = chain
      .then(step)
      .catch((err) => host.log.warn(`curvature: ${String(err)}`));
  };

  return {
    onActivate() {
      /* machine is created lazily on the first down (per-run state) */
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      // Another tool finishes the path, as it does the Pen's. Nobody can
      // go on with one that is refused: it is said, and gone.
      enqueue(() => finish().catch(say).finally(reset));
    },
    onPointerDown(e: CanvasPointerEvent) {
      if (e.button !== 0 || !e.pageId || !e.pagePoint) return;
      enqueue(async () => {
        if (!machine) {
          machine = new CurvatureMachine({
            closeTolerance: host.viewport.pxToPt(CLICK_TOLERANCE_PX),
          });
          pageId = e.pageId;
          placed = [];
        }
        if (e.pageId !== pageId) return; // one page per run
        const point = (await at(e))!;
        if (!machine) return;
        placed.push(point);
        sync(
          machine.handle({
            type: "down",
            point,
            modifiers: { alt: e.modifiers.alt },
          }),
        );
      });
    },
    onPointerMove(e: CanvasPointerEvent) {
      if (!e.pagePoint) return;
      enqueue(async () => {
        if (!machine || e.pageId !== pageId) return;
        const point = (await at(e))!;
        if (machine) sync(machine.handle({ type: "move", point }));
      });
    },
    onPointerUp(e: CanvasPointerEvent) {
      if (!e.pagePoint) return;
      enqueue(async () => {
        if (!machine || e.pageId !== pageId) return;
        const point = (await at(e))!;
        if (machine) sync(machine.handle({ type: "up", point }));
      });
    },
    onKey(e: KeyboardEvent) {
      const key = e.key;
      if (key !== "Enter" && key !== "Escape") return;
      enqueue(() => {
        if (machine) sync(machine.handle({ type: "key", key }));
      });
    },
    busy: () => machine !== null,
    finish: () =>
      new Promise<void>((done, failed) =>
        enqueue(() => finish().then(done, failed)),
      ),
  };
}
