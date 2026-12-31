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
// Layout 10.07, 10.09, 10.10, 10.11; editor ADR 1255, amendments of 2026-12-18
// and 2026-12-19): paged.draw loaded into the editor beside the built-in
// tools, its tools reached by their keys and their family cards, judged by
// the engine's document, its history, the tool in hand and what the tool
// draws before the click (the overlay).

import { act } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { loadBundle, silentConsole } from "@paged-media/plugin-sdk";
import type { ToolPreviewShape } from "@paged-media/shell";
import {
  buildFixtureIdml,
  covers,
  polygon,
  textFrame,
} from "@paged-media/test-kit";
import { dumpDiff } from "@paged-media/test-kit/headless";
import {
  BIND_LIVE_PAINT_FACE,
  MAKE_LIVE_PAINT_GROUP_COMMAND_ID,
  drawBundle,
  livePaintGroups,
  textOnPathOf,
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
    const painted = async () =>
      (await livePaintGroups(host)).flatMap((g) => g.livePaint.faces);
    expect((await painted()).map((f) => f.face)).toEqual([face]);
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
    expect(await painted()).toEqual([]);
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

// ---------------------------------------------------------------- 10.07

const CURVE = { kind: "polygon", id: "ucurve" } as ElementId;
const CAPTION_FRAME = { kind: "textFrame", id: "ucaption" } as ElementId;
const CAPTION = "The paper folds along the long edge";

/** An open curve of two cubic segments, (100, 300) over (250, 200) to
 *  (400, 300), and a text frame whose story is the caption. */
const curveAndCaption = () => {
  const point = (a: string, l: string, r: string) =>
    `<PathPointType Anchor="${a}" LeftDirection="${l}" RightDirection="${r}"/>`;
  return buildFixtureIdml({
    name: "dl-anchors",
    pages: [
      {
        id: PAGE,
        items: [
          `<Polygon Self="ucurve" GeometricBounds="200 100 300 400" ` +
            `ItemTransform="1 0 0 1 0 0" FillColor="Swatch/None" ` +
            `StrokeColor="Color/Black" StrokeWeight="1"><Properties>` +
            `<PathGeometry><GeometryPathType PathOpen="true"><PathPointArray>` +
            point("100 300", "100 300", "100 245") +
            point("250 200", "180 200", "320 200") +
            point("400 300", "400 245", "400 300") +
            `</PathPointArray></GeometryPathType></PathGeometry>` +
            `</Properties></Polygon>`,
          textFrame("ucaption", [500, 100, 560, 400], "scaption"),
        ],
      },
    ],
    stories: [{ id: "scaption", paragraphs: [CAPTION] }],
  });
};

const anchorsOf = async (m: MountedCanvas) =>
  (await m.client.pathAnchors(CURVE))?.anchors.map((a) => a.anchor);

const storyFrames = async (m: MountedCanvas) =>
  (await m.client.frameChain("scaption")).map((l) => l.frameId);

describe("DL-10.07 — Draw · Anchors and paths: the point and the text are seen before they change the path", () => {
  test("DL-10.07 — Draw opened with no tool asked for: a click on the curve inserts no anchor; Add shows the point it would add, hollow, and Delete and Convert the point they would take, filled", async () => {
    covers(
      "tool:media.paged.draw.tool.addAnchor",
      "tool:media.paged.draw.tool.deleteAnchor",
      "tool:media.paged.draw.tool.convertAnchor",
    );
    const { m } = await mountDraw(curveAndCaption());
    await m.g.tool("paged.tool.select").zoom(1).settle();
    const drawn = await anchorsOf(m);
    expect(drawn).toHaveLength(3);
    const steps = await history(m);

    // Draw is entered by a double-click on the curve, as any vector object
    // is. The tool in hand stays the Selection tool.
    await m.g.dblclick(on([250, 200])).settle();
    expect(m.state.paged.editContext?.type).toBe("vectorGraphic");
    expect(m.state.paged.tool.effectiveTool).toBe("paged.tool.select");
    await m.g.click(on([162, 220])).settle();
    expect(await anchorsOf(m)).toEqual(drawn);
    expect(await history(m)).toBe(steps);

    // Add: between two points the proposed one is a hollow ring on the
    // curve, and away from the curve there is none.
    await m.g.tool(`${T}addAnchor`).settle();
    await m.g.move(on([250, 203])).settle();
    await m.g.move(on([162, 218])).settle();
    const proposed = preview(m) as unknown as Record<string, unknown>[];
    expect(proposed).toHaveLength(1);
    expect(proposed[0]).toMatchObject({ kind: "handle", shape: "round" });
    expect(proposed[0]!.active).toBeUndefined();
    expect(Math.abs((proposed[0]!.x as number) - 162)).toBeLessThan(6);
    await m.g.move(on([250, 420])).settle();
    expect(preview(m)).toEqual([]);
    expect(await anchorsOf(m)).toEqual(drawn);

    // Delete and Convert: the point under the pointer is highlighted, and
    // what becomes of it named. Nothing is written yet.
    for (const [tool, says] of [
      ["deleteAnchor", "Delete point"],
      ["convertAnchor", "Make corner"],
    ] as const) {
      await m.g.tool(`${T}${tool}`).settle();
      await m.g.move(on([252, 201])).settle();
      expect(preview(m)).toMatchObject([
        { kind: "handle", x: 250, y: 200, active: true },
        { kind: "text", text: says },
      ]);
    }
    expect(await anchorsOf(m)).toEqual(drawn);
    expect(await history(m)).toBe(steps);

    // The click takes the point that was shown, in one step.
    await m.g
      .tool(`${T}deleteAnchor`)
      .click(on([252, 201]))
      .settle();
    expect(await anchorsOf(m)).toEqual([
      [100, 300],
      [400, 300],
    ]);
    expect(await history(m)).toBe(steps + 1);
  });

  test("DL-10.07 — Type on a Path with the caption's frame selected: the pointer over the curve and a click preview the caption on it, Escape cancels, and the caption is still in its frame; a click and Enter run it along the curve in one step, and one undo puts it back", async () => {
    covers("tool:media.paged.draw.tool.typeOnPath");
    const { m, host } = await mountDraw(curveAndCaption());
    await m.g.tool("paged.tool.select").zoom(1).settle();
    await act(async () => {
      m.state.paged.selection.setElementSelection([CAPTION_FRAME]);
    });
    const before = await m.dump();
    const steps = await history(m);

    await key({ key: "H", code: "KeyH", shiftKey: true });
    await m.settle();
    expect(m.state.paged.tool.effectiveTool).toBe(`${T}typeOnPath`);
    // Over the curve: its outline, the reading direction, the words.
    await m.g.move(on([250, 201])).settle();
    const words = `“${CAPTION.slice(0, 32).trimEnd()}…” · 7 words`;
    expect(preview(m)).toHaveLength(3);
    expect(preview(m)[2]).toMatchObject({ kind: "text", text: words });

    // A click keeps the preview on the curve and writes nothing.
    await m.g.click(on([250, 201])).settle();
    expect(m.state.paged.selection.elementSelection).toEqual([CURVE]);
    expect(layered(m)).toHaveLength(3);
    expect(layered(m)[2]).toMatchObject({ kind: "text", text: words });
    expect(await storyFrames(m)).toEqual(["ucaption"]);

    // Cancelled: the preview is gone and the caption is in its frame, the
    // document untouched.
    await key({ key: "Escape", code: "Escape" });
    await m.settle();
    expect(layered(m)).toEqual([]);
    expect(dumpDiff(before, await m.dump())).toEqual([]);
    expect(await storyFrames(m)).toEqual(["ucaption"]);
    expect(await history(m)).toBe(steps);

    // Again, and Enter attaches: one step out of the frame and back.
    await m.g.click(on([250, 201])).settle();
    expect(layered(m)).toHaveLength(3);
    await key({ key: "Enter", code: "Enter" });
    await m.settle();
    await m.settle();
    expect(layered(m)).toEqual([]);
    expect(textOnPathOf(await host.document.getMetadata(CURVE))?.story).toBe(
      "scaption",
    );
    expect(await storyFrames(m)).toEqual([]);
    expect(await history(m)).toBe(steps + 1);
    await act(async () => {
      await m.client.undo();
    });
    await m.settle();
    expect(await storyFrames(m)).toEqual(["ucaption"]);
    expect(dumpDiff(before, await m.dump())).toEqual([]);
  });
});
