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

// THE PUPPET WARP TOOL — a host-routed shim over vector-tools'
// `PuppetWarpMachine`, in the host's Free Transform flyout (where
// Illustrator keeps it).
//
// A SESSION per selection: when the tool activates (and whenever the
// selection or the selected artwork changes under it — an undo, an edit
// with another tool) the selection's paths are read and meshed, three
// pins are placed automatically and the mesh and pins are drawn. Then:
//
//   click on the mesh     → a new pin (nothing moves)
//   drag a pin            → the artwork follows, live (ARAP); release
//                           the engine bends every selected path with
//                           the same pins (`puppetWarp`)
//   Alt+click a pin       → the pin goes and the artwork settles (a write)
//   drag the selected pin's RING (just outside it) → turn about it
//   Delete / Backspace    → remove the selected pin (a write)
//   Escape                → a drag in progress goes back
//
// Each write is one undo step. The pins live as long as the session —
// Illustrator's do not survive a deselection either.

import type {
  BundleHost,
  ElementId,
  GestureHandler,
  PathAnchorTriple,
  ToolPreviewShape,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";
import {
  PuppetWarpMachine,
  type PuppetWarpSnapshot,
} from "@paged-media/vector-tools";

import {
  readDistortTargets,
  selectedPaths,
  type DistortTarget,
} from "../commands/distort-shared";
import { sayRefused, type ArgsOf } from "../commands/drawing";
import { applyPuppetWarp } from "../commands/puppet-warp";
import { createToolOptionsReader, PUPPET_WARP_OPTIONS } from "../tool-options";
import {
  ellipseShape,
  polyShape,
  squareShape,
  tableShapes,
} from "./preview-shapes";
import { serial } from "./serial";
import { bootWarpKernel } from "../warp-kernel";
import { hostHere, isOnScreen } from "../open-document";

const M = defineMessages("draw.puppetWarpTool", { bend: "bend the artwork" });

const PICK_PX = 7;
const PIN_PX = 4;

const keyOf = (ids: readonly ElementId[]) =>
  ids
    .map((i) => `${i.kind}:${String(i.id)}`)
    .sort()
    .join("|");

type Density = NonNullable<ArgsOf<"puppetWarp">["density"]>;

/** The meshes the engine makes of each: the preview's is the same. */
const DENSITY: Record<Density, { divisions: number; maxVertices: number }> = {
  normal: { divisions: 24, maxVertices: 320 },
  more: { divisions: 36, maxVertices: 450 },
  fewer: { divisions: 16, maxVertices: 200 },
};

export function createPuppetWarpHandler(
  host: BundleHost,
  hooks: { onCommit?: (applied: boolean) => void } = {},
): GestureHandler {
  const reader = createToolOptionsReader(PUPPET_WARP_OPTIONS);
  const queue = serial(host, "puppet warp");
  let machine: PuppetWarpMachine | null = null;
  /** The paths as they were when the session began, and its mesh. */
  let targets: DistortTarget[] = [];
  let density: Density = "normal";
  let sessionKey = "";
  /** What the session last wrote (or read), to notice outside edits. */
  let expected = "";
  let pageId: string | null = null;
  /** The document of the last press: the queue may still be at work on it
   *  when the tool is put away. */
  let here = host;

  const snapshotOfTargets = (ts: readonly DistortTarget[]) =>
    JSON.stringify(ts.map((t) => t.page.anchors));

  const draw = (snap: PuppetWarpSnapshot) => {
    if (!pageId || !isOnScreen(here)) return;
    const page = pageId;
    const shapes: ToolPreviewShape[] = [];
    if (reader.select("showMesh") === "on")
      for (const [a, b] of snap.meshEdges)
        shapes.push(polyShape(page, [a, b], { dashed: true }));
    for (const bent of snap.tables)
      shapes.push(...tableShapes(page, bent, false));
    const r = host.viewport.pxToPt(PIN_PX);
    for (const pin of snap.pins) {
      shapes.push(squareShape(page, pin.point, pin.selected ? r * 1.5 : r));
      if (pin.selected) {
        const ring = host.viewport.pxToPt(PICK_PX * 2);
        shapes.push(
          ellipseShape(page, pin.point, ring, ring, 0, { dashed: true }),
        );
      }
    }
    host.overlay.setToolPreviews(shapes);
  };

  const clear = () => {
    machine = null;
    targets = [];
    sessionKey = "";
    expected = "";
    pageId = null;
    if (isOnScreen(here)) host.overlay.setToolPreviews(null);
  };

  /** Make sure the session matches the selection and the artwork. */
  const ensureSession = async (): Promise<boolean> => {
    const ids = selectedPaths(here);
    if (ids.length === 0) {
      clear();
      return false;
    }
    const read = await readDistortTargets(here, ids);
    const onPage = read.filter((t) => t.pageId === read[0]?.pageId);
    const key = keyOf(onPage.map((target) => target.id));
    if (machine && key === sessionKey && snapshotOfTargets(onPage) === expected)
      return true;
    if (onPage.length === 0) {
      clear();
      return false;
    }
    const chosen = reader.select("density");
    density = chosen in DENSITY ? (chosen as Density) : "normal";
    const { divisions, maxVertices } = DENSITY[density];
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const target of onPage)
      for (const a of target.page.anchors) {
        x0 = Math.min(x0, a.anchor[0]);
        y0 = Math.min(y0, a.anchor[1]);
        x1 = Math.max(x1, a.anchor[0]);
        y1 = Math.max(y1, a.anchor[1]);
      }
    machine = new PuppetWarpMachine({
      targets: onPage.map((target) => target.page),
      tolerance: host.viewport.pxToPt(PICK_PX),
      spacing: Math.max(1, Math.hypot(x1 - x0, y1 - y0) / divisions),
      maxVertices,
      kernel: await bootWarpKernel(),
    });
    if (!machine.usable) {
      clear();
      return false;
    }
    targets = onPage;
    sessionKey = key;
    expected = snapshotOfTargets(onPage);
    pageId = onPage[0]!.pageId;
    draw(machine.view());
    return true;
  };

  const sync = async (snap: PuppetWarpSnapshot) => {
    draw(snap);
    if (!snap.commit) return;
    const items = targets.map((target) => target.id);
    const rest = targets.map(({ id, page }) => ({
      item: id,
      anchors: page.anchors as PathAnchorTriple[],
      subpathStarts: [...page.subpathStarts],
      subpathOpen: [...(page.subpathOpen ?? [])],
    }));
    const warp = { items, pins: snap.commit, density, rest };
    const done = await applyPuppetWarp(here, warp);
    // The session's own write is not an outside edit.
    if (done.done)
      expected = snapshotOfTargets(await readDistortTargets(here, items));
    else sayRefused(here, "puppet warp", t(M.bend), done.why);
    hooks.onCommit?.(done.done);
  };

  return {
    onActivate(paged) {
      here = hostHere(host);
      reader.attach(paged);
      queue.run(async () => {
        await ensureSession();
      });
    },
    onDeactivate(reason) {
      if (reason === "suspend") return;
      queue.run(() => clear());
    },
    onPointerDown(e) {
      if (e.button !== 0 || !e.pageId || !e.pagePoint) return;
      here = hostHere(host);
      const point = e.pagePoint;
      const page = e.pageId;
      const alt = e.modifiers.alt;
      queue.run(async () => {
        if (!(await ensureSession()) || !machine || page !== pageId) return;
        await sync(machine.handle({ type: "down", point, alt }));
      });
    },
    onPointerMove(e) {
      if (!e.pagePoint) return;
      const point = e.pagePoint;
      const page = e.pageId;
      queue.run(async () => {
        if (machine && page === pageId)
          await sync(machine.handle({ type: "move", point }));
      });
    },
    onPointerUp(e) {
      const point = e.pagePoint;
      const page = e.pageId;
      queue.run(async () => {
        if (!machine) return;
        await sync(
          point && page === pageId
            ? machine.handle({ type: "up", point })
            : machine.handle({ type: "key", key: "Escape" }),
        );
      });
    },
    onKey(e) {
      if (e.key !== "Escape" && e.key !== "Delete" && e.key !== "Backspace")
        return;
      const key = e.key;
      queue.run(async () => {
        if (machine) await sync(machine.handle({ type: "key", key }));
      });
    },
  };
}
