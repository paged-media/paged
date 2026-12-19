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

// Draw's tool families on the mounted canvas over the real engine (Direct
// Layout 10.09, 10.10, 10.11; editor ADR 1255, amendments of 2026-12-18
// and 2026-12-19): paged.draw loaded into the editor beside the built-in
// tools, its tools reached by their keys and their family cards, judged by
// the engine's document, its history, the tool in hand and what the tool
// draws before the click (the overlay).

import { act } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { loadBundle, silentConsole } from "@paged-media/plugin-sdk";
import type { ToolPreviewShape } from "@paged-media/shell";
import { buildFixtureIdml, covers, polygon } from "@paged-media/test-kit";
import { dumpDiff } from "@paged-media/test-kit/headless";
import {
  BIND_LIVE_PAINT_FACE,
  MAKE_LIVE_PAINT_GROUP_COMMAND_ID,
  drawBundle,
  livePaintLinks,
} from "@paged-media/draw";

import { mountCanvas, type MountedCanvas } from "./canvas-dom";

let c: MountedCanvas | null = null;
let unload: (() => void) | null = null;
afterEach(() => {
  unload?.();
  unload = null;
  c?.dispose();
  c = null;
});

const T = "media.paged.draw.tool.";
const PAGE = "dp1";

/** A point on the page, page-local pt `[x, y]`. */
const on = (at: readonly [number, number]) => ({
  page: 0,
  at: [at[0], at[1]] as [number, number],
});

type Shape = ToolPreviewShape & {
  fill?: string;
  anchors?: { anchor: [number, number] }[];
};

/** What the tool-preview slot shows now. */
function preview(m: MountedCanvas): Shape[] {
  const p = m.state.paged.overlaySignals.toolPreview as unknown;
  return (p == null ? [] : Array.isArray(p) ? p : [p]) as Shape[];
}

/** Every shape the overlay layers hold now. */
const layered = (m: MountedCanvas): Shape[] =>
  m.state.paged.overlaySignals.overlayLayers.flatMap(
    (l) => l.shapes as Shape[],
  );

/** The axis-aligned box of a filled preview path, `[x0, y0, x1, y1]`. */
const boxOf = (s: Shape): number[] => {
  const xs = (s.anchors ?? []).map((a) => a.anchor[0]);
  const ys = (s.anchors ?? []).map((a) => a.anchor[1]);
  return [
    Math.min(...xs),
    Math.min(...ys),
    Math.max(...xs),
    Math.max(...ys),
  ].map((v) => Math.round(v));
};

/** A key as the browser delivers it to the document. */
async function key(init: KeyboardEventInit, target: EventTarget = document) {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
    target.dispatchEvent(
      new KeyboardEvent("keyup", { bubbles: true, cancelable: true, ...init }),
    );
  });
}

/** The canvas on `idml` with paged.draw loaded as the editor loads a
 *  bundle: its tools, keys and commands in the editor's registries, its
 *  tool options in the editor's one tool-settings store. */
async function mountDraw(
  idml: Uint8Array,
): Promise<{ m: MountedCanvas; host: BundleHost }> {
  const m = (c = await mountCanvas(idml));
  let host: BundleHost | null = null;
  const editor = () => m.state.paged;
  const loaded = loadBundle(
    () => editor() as never,
    {
      ...drawBundle,
      activate: (bh: BundleHost) => {
        host = bh;
        return drawBundle.activate(bh);
      },
    },
    {
      console: silentConsole,
      toolSettings: {
        get: (toolId) => editor().toolSettings.get(toolId) ?? {},
        subscribe: (toolId, listener) =>
          editor().toolSettings.subscribe(toolId, listener),
        set: (toolId, k, value) => editor().toolSettings.set(toolId, k, value),
      },
    },
  );
  unload = () => loaded.dispose();
  if (!loaded.active) throw new Error(String(loaded.activationError));
  await m.settle();
  return { m, host: host! };
}

const history = async (m: MountedCanvas) => (await m.client.undoLog()).undoLen;

/** The fill and stroke of each element. */
async function fills(m: MountedCanvas, ids: readonly ElementId[]) {
  return Promise.all(
    ids.map(async (id) => {
      const p = await m.client.elementProperties(id);
      const by = Object.fromEntries(
        (p?.entries ?? []).map((e) => [e.path, e.value]),
      ) as Record<string, unknown>;
      return [by.frameFillColor, by.frameStrokeColor];
    }),
  );
}

// ---------------------------------------------------------------- 10.09

/** Two overlapping squares, A (100…300)² behind B (200…400)². */
const overlap = () =>
  buildFixtureIdml({
    name: "dl-live-paint",
    pages: [
      {
        id: PAGE,
        items: [
          polygon(
            "ua",
            [
              [100, 100],
              [300, 100],
              [300, 300],
              [100, 300],
            ],
            false,
          ),
          polygon(
            "ub",
            [
              [200, 200],
              [400, 200],
              [400, 400],
              [200, 400],
            ],
            false,
          ),
        ],
      },
    ],
  });

describe("DL-10.09 — Draw · Regions and cuts: a face is shown before it is picked or painted", () => {
  test("DL-10.09 — on two overlapping squares in a Live Paint group, Shift+V shows and picks the face under the pointer (filled, alone), K shows the paint on that face and a click paints it alone; one undo takes the paint back, and the two squares are the separate outlines they were", async () => {
    covers(
      "tool:media.paged.draw.tool.livePaintSelect",
      "tool:media.paged.draw.tool.livePaintBucket",
      "command:media.paged.draw.command.makeLivePaintGroup",
    );
    const { m, host } = await mountDraw(overlap());
    const A = { kind: "polygon", id: "ua" } as ElementId;
    const B = { kind: "polygon", id: "ub" } as ElementId;
    await m.g.tool("paged.tool.select").zoom(1).settle();
    await act(async () => {
      m.state.paged.selection.setElementSelection([A, B]);
    });
    await m.invoke(MAKE_LIVE_PAINT_GROUP_COMMAND_ID);
    const [squareA, squareB] = [await m.bounds(A), await m.bounds(B)];
    const made = await m.dump();
    const steps = await history(m);
    const paintsBefore = await fills(m, [A, B]);

    // Shift+V: the Live Paint Selection. Over A's own corner the face
    // there is filled with the region tint, and only that face.
    await key({ key: "V", code: "KeyV", shiftKey: true });
    await m.settle();
    expect(m.state.paged.tool.effectiveTool).toBe(`${T}livePaintSelect`);
    await m.g.move(on([150, 150])).settle();
    let shown = preview(m);
    expect(shown.map((s) => s.fill)).toEqual(["region"]);
    expect(boxOf(shown[0]!)).toEqual([100, 100, 300, 300]);
    // A's face is A less the overlap: its outline turns at (200, 200).
    expect(
      shown[0]!.anchors!.some(
        (a) =>
          Math.round(a.anchor[0]) === 200 && Math.round(a.anchor[1]) === 200,
      ),
    ).toBe(true);
    const face = host.bindings.get(BIND_LIVE_PAINT_FACE) as string;
    expect(typeof face).toBe("string");

    // The click picks it: it stays marked while the tool is in hand, and
    // nothing is written (an unpainted face is no element).
    await m.g.click(on([150, 150])).settle();
    expect(layered(m).map((s) => [s.fill, boxOf(s)])).toEqual([
      ["region", [100, 100, 300, 300]],
    ]);
    expect(host.bindings.get(BIND_LIVE_PAINT_FACE)).toBe(face);
    expect(await history(m)).toBe(steps);

    // K: the Bucket. Over the same face it shows the paint it will put
    // there (the black swatch, as the screen shows it), on that face alone.
    await key({ key: "k", code: "KeyK" });
    await m.settle();
    expect(m.state.paged.tool.effectiveTool).toBe(`${T}livePaintBucket`);
    expect(layered(m)).toEqual([]);
    await m.g.move(on([152, 150])).settle();
    shown = preview(m);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.fill).toMatch(/^#[0-9a-f]{6}$/i);
    expect(boxOf(shown[0]!)).toEqual([100, 100, 300, 300]);
    expect(host.bindings.get(BIND_LIVE_PAINT_FACE)).toBe(face);

    // The click paints that face, and only it: one new fill for it, the
    // squares as they were, one undo step.
    await m.g.click(on([152, 150])).settle();
    await m.settle();
    const links = await livePaintLinks(host);
    expect(links.fills.map((f) => f.ref.face)).toEqual([face]);
    expect(await m.bounds(A)).toEqual(squareA);
    expect(await m.bounds(B)).toEqual(squareB);
    expect(await history(m)).toBe(steps + 1);
    expect(await fills(m, [A, B])).toEqual(paintsBefore);

    // One undo: the paint is gone, and the two squares are the separate
    // outlines they were — nothing merged, nothing moved.
    await act(async () => {
      await m.client.undo();
    });
    await m.settle();
    expect((await livePaintLinks(host)).fills).toEqual([]);
    expect(dumpDiff(made, await m.dump())).toEqual([]);
    expect(await m.bounds(A)).toEqual(squareA);
    expect(await m.bounds(B)).toEqual(squareB);
    const anchors = async (id: ElementId) =>
      (await m.client.pathAnchors(id))?.anchors.map((a) => a.anchor);
    expect(await anchors(A)).toEqual([
      [100, 100],
      [300, 100],
      [300, 300],
      [100, 300],
    ]);
    expect(await anchors(B)).toEqual([
      [200, 200],
      [400, 200],
      [400, 400],
      [200, 400],
    ]);
  });
});
