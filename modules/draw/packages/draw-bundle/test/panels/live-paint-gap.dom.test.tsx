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

// DL-24.04 — Live paint: the panel's region list, its Empty filter and
// Show edge, RENDERED (happy-dom) against the real engine.
//
// THE DOCUMENT is the engine's own claim fixture (`chain` in
// engine/core/crates/paged-geom/src/planar_gaps.rs): nine 40 pt squares in
// a row, each overlapping the next, and a tenth on its own: 18 regions.
// Fifteen are painted; region 16 Coral, region 17 Vermilion, region 18
// and two others empty. With automatic updates off, the ninth square is
// redrawn from its bottom-right corner and flagged open, so its right
// side is drawn by nobody: region 17 is open.
//
// HOW THE TEST GETS THE ENGINE'S ANSWER. The gap is engine work (engine
// ADR 1395: `gaps` and `gapIds` on the planar-regions answer). This test
// runs on the engine wasm the workspace has, which may predate it, so the
// host's `planarRegions` door is wrapped (`withEngineGaps`): when the
// engine already answers gaps (its faces carry `edgeIds`), the answer
// passes through untouched; otherwise, once the ninth square is open, the
// wrapper adds exactly the gap the engine computes for this geometry.
// That the engine computes it is proved in Rust on the same squares:
// `an_opened_side_is_a_gap_that_opens_its_face` (planar_gaps.rs) asserts
// one gap `8/0` from (320, 40) to (320, 80), both ends dangling, opening
// `8#0`, the 17th of 18 faces; `GAP` below is that answer. Everything
// else (the faces, their order, the fills, the update) is the real engine.

import { act } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type {
  BundleHost,
  ElementId,
  PlanarGap,
  PlanarRegionsResult,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyFillLivePaintFace,
  applyMakeLivePaintGroup,
  livePaintArrangement,
  livePaintLinks,
  makeLivePaintPanel,
  readLivePaintLibrary,
  setLivePaintFill,
  LIVE_PAINT_DEFAULT_FILL,
} from "../../src";
import { setRecipeAutoUpdate } from "../../src/commands/recipe-auto-update";
import { openHost } from "../headless/host";
import {
  drive,
  mountPanel,
  panelDocument,
  poly,
  squareItem,
  teardownPanels,
} from "./harness";
import { oneDocument } from "../one-document";

/** The squares, as `chain` in planar_gaps.rs draws them: square k is
 *  input k. A group records its members topmost first, so the document
 *  stacks them in reverse (`s0` on top). */
const SQUARES: [number, number][] = [
  ...Array.from({ length: 9 }, (_, k): [number, number] => [40 + 30 * k, 40]),
  [40, 140],
];
const MEMBERS: ElementId[] = SQUARES.map((_, k) => poly(`s${k}`));
const NINTH = MEMBERS[8]!;

/** The engine's gap for the open ninth square (ADR 1395), as the Rust
 *  test `an_opened_side_is_a_gap_that_opens_its_face` asserts it. */
const GAP: PlanarGap = {
  id: "8/0",
  input: 8,
  subpath: 0,
  from: [320, 40],
  to: [320, 80],
  dangling: [true, true],
  edgeIds: ["8~1", "8~2"],
  chordEdgeIds: ["8~3"],
  faceIds: ["8#0"],
};

/** `host` with a `planarRegions` door that carries the engine's gap for
 *  this document when the engine wasm in use does not compute gaps yet
 *  (see the header). */
function withEngineGaps(host: BundleHost): BundleHost {
  const planarRegions = async (
    ids: ElementId[],
    point?: [number, number],
  ): Promise<PlanarRegionsResult> => {
    const answer = await host.document.planarRegions(ids, point);
    if (!answer.found || answer.faces.some((f) => f.edgeIds !== undefined))
      return answer;
    const ninth = await host.document.pathAnchors(NINTH);
    if (ids.length !== MEMBERS.length || ninth?.subpathOpen?.[0] !== true)
      return answer;
    const faces = answer.faces.map((f) =>
      GAP.faceIds.includes(f.id) ? { ...f, gapIds: [GAP.id] } : f,
    );
    const gaps = faces.some((f) => f.gapIds) ? [GAP] : [];
    return { ...answer, faces, gaps };
  };
  const document = new Proxy(host.document, {
    get: (obj, prop, receiver) =>
      prop === "planarRegions"
        ? planarRegions
        : (Reflect.get(obj, prop, receiver) as unknown),
  });
  return oneDocument(
    new Proxy(host, {
      get: (obj, prop, receiver) =>
        prop === "document"
          ? document
          : (Reflect.get(obj, prop, receiver) as unknown),
    }),
  );
}

const corner = (x: number, y: number) => ({
  anchor: [x, y] as [number, number],
  left: [x, y] as [number, number],
  right: [x, y] as [number, number],
});

const swatch = (selfId: string, name: string, value: number[]) => ({
  op: "createSwatch" as const,
  args: { spec: { selfId, name, space: "RGB", value } },
});

describe("DL-24.04 — Live paint: Show edge marks the gap before an update", () => {
  let h: HeadlessHost;
  /** The face ids in the engine's order: "Region n" is `faces[n - 1]`. */
  let faces: string[] = [];

  beforeAll(async () => {
    h = await openHost();
    await h.load(
      panelDocument(
        SQUARES.map(([x, y], k) => squareItem(`s${k}`, x, y, 40))
          .reverse()
          .join(""),
      ),
    );
    h.loadBundle(drawBundle);
    await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          swatch("Color/Coral", "Coral", [255, 127, 80]),
          swatch("Color/Vermilion", "Vermilion", [227, 66, 52]),
        ],
      },
    } as Parameters<BundleHost["document"]["mutate"]>[0]);
    setRecipeAutoUpdate(h.host, false);
    await h.host.selection.set(MEMBERS);
    await applyMakeLivePaintGroup(h.host);
    const group = (await readLivePaintLibrary(h.host)).groups[0]!;
    expect(group.inputs.map((e) => e.id)).toEqual(MEMBERS.map((e) => e.id));
    const arrangement = await livePaintArrangement(h.host, group, "fixture");
    faces = arrangement!.faces.map((f) => f.id);
    // Regions 1, 2 and 18 stay empty; 16 is Coral, 17 Vermilion.
    const black = faces.slice(2, 15);
    for (const [ids, fill] of [
      [black, "Color/Black"],
      [[faces[15]!], "Color/Coral"],
      [[faces[16]!], "Color/Vermilion"],
    ] as const) {
      const painted = await applyFillLivePaintFace(h.host, {
        groupId: group.id,
        faces: [...ids],
        fill,
      });
      expect(painted).toHaveLength(ids.length);
    }
    await h.host.selection.set([poly("p0")]);
  });
  afterEach(() => teardownPanels(h));
  afterAll(() => {
    setRecipeAutoUpdate(h.host, true);
    setLivePaintFill(LIVE_PAINT_DEFAULT_FILL);
    h?.dispose();
  });

  it("DL-24.04 — region 17's row is focused, Show edge marks its gap without touching the selection, and its fill survives until Update this", async () => {
    expect(faces).toHaveLength(18);
    expect([faces[15], faces[16], faces[17]]).toEqual(["7-8#0", "8#0", "9#0"]);
    const panel = await mountPanel(h, (host) =>
      makeLivePaintPanel(withEngineGaps(host)),
    );
    const row = (n: number) =>
      panel.get(`[data-draw-live-paint-face="${faces[n - 1]}"]`);

    // Before the edit: nothing is open.
    expect(panel.count("[data-draw-live-paint-opened]")).toBe(0);

    // Open the boundary of region 17 (automatic updates are off): the
    // ninth square drawn from its bottom-right corner and flagged open,
    // so its right side is drawn by nobody.
    await drive(
      () =>
        h.host.document.mutate({
          op: "setElementProperty",
          args: {
            elementId: NINTH,
            path: "framePath",
            value: {
              type: "framePath",
              value: {
                anchors: [
                  corner(320, 80),
                  corner(280, 80),
                  corner(280, 40),
                  corner(320, 40),
                ],
                subpathStarts: [0],
                subpathOpen: [true],
              },
            },
          },
        }),
      panel.work,
    );
    expect((await h.host.document.pathAnchors(NINTH))?.subpathOpen).toEqual([
      true,
    ]);

    // The filter counts the whole arrangement; Empty lists region 18.
    expect(panel.get("[data-draw-live-paint-filters]").textContent).toBe(
      "All 18 · Filled 15 · Empty 3",
    );
    await panel.click('[data-draw-live-paint-filter="empty"]');
    expect(
      panel
        .all("[data-draw-live-paint-face]")
        .map((r) => r.getAttribute("aria-label")),
    ).toEqual(["Region 1 · Empty", "Region 2 · Empty", "Region 18 · Empty"]);
    await panel.click('[data-draw-live-paint-filter="all"]');
    expect(panel.count("[data-draw-live-paint-face]")).toBe(18);
    expect(row(16).getAttribute("aria-label")).toBe("Region 16 · Coral");
    expect(row(17).getAttribute("aria-label")).toBe("Region 17 · Vermilion");
    expect(
      row(17)
        .querySelector("[data-draw-live-paint-face-delete]")
        ?.getAttribute("aria-label"),
    ).toBe("Remove fill · Region 17");
    expect(panel.get("[data-draw-live-paint-opened]").textContent).toBe(
      "The edited edge opens region 17. Updating will remove its Vermilion fill.",
    );
    // Only the open region offers Show edge.
    expect(panel.count("[data-draw-live-paint-show-edge]")).toBe(1);

    // Focus region 17's row: its outline is drawn, the selection stays.
    act(() => {
      row(17).focus();
    });
    await drive(() => undefined, panel.work);
    expect(row(17).getAttribute("data-draw-live-paint-face-focused")).toBe(
      "true",
    );
    const outline = h.overlayLayers().flatMap((l) => l.shapes);
    expect(outline).toHaveLength(1);
    expect(h.host.selection.get().map((e) => e.id)).toEqual(["p0"]);

    // Show edge: the gap is marked (the undrawn side as a line, a round
    // mark on each open end); neither the selection nor the document
    // changes.
    panel.reset();
    await panel.click(
      `[data-draw-live-paint-face="${faces[16]}"] [data-draw-live-paint-show-edge]`,
    );
    await drive(() => undefined, panel.work);
    const marks = h
      .overlayLayers()
      .flatMap((l) => l.shapes) as unknown as Record<string, unknown>[];
    expect(marks).toContainEqual(
      expect.objectContaining({
        anchors: [
          expect.objectContaining({ anchor: [320, 40] }),
          expect.objectContaining({ anchor: [320, 80] }),
        ],
        close: false,
      }),
    );
    expect(
      marks.filter((m) => m.kind === "handle").map((m) => [m.x, m.y, m.shape]),
    ).toEqual([
      [320, 40, "round"],
      [320, 80, "round"],
    ]);
    expect(panel.work.mutations).toEqual([]);
    expect(h.host.selection.get().map((e) => e.id)).toEqual(["p0"]);

    // The fill survives until Update this; painting the open region is
    // refused and leaves it too.
    const fillsOf = async () =>
      (await livePaintLinks(h.host, "lp-1")).fills.map((f) => f.ref.face);
    expect(await fillsOf()).toContain("8#0");
    expect(await fillsOf()).toHaveLength(15);
    expect(
      await applyFillLivePaintFace(withEngineGaps(h.host), {
        groupId: "lp-1",
        faces: ["8#0"],
        fill: "Color/Black",
      }),
    ).toEqual([]);
    expect(await fillsOf()).toContain("8#0");
    expect(
      (await readLivePaintLibrary(h.host)).groups[0]!.faces.find(
        (f) => f.face === "8#0",
      )?.fill,
    ).toBe("Color/Vermilion");

    await panel.click("[data-draw-live-paint-regenerate]");
    await drive(() => undefined, panel.work);
    expect(panel.get("[data-draw-live-paint-regenerate]").textContent).toBe(
      "Update this",
    );
    const dialog = panel.get("[data-confirm-dialog]").textContent;
    expect(dialog).toContain("Updating will remove 1 fill.");
    expect(dialog).toContain(
      "The edited edge opens region 17. Updating will remove its Vermilion fill.",
    );
    expect(dialog).toContain(
      "Undo restores the fills, but not the group's record.",
    );
    // Nothing is written before the answer.
    expect(await fillsOf()).toContain("8#0");
    await panel.click("[data-confirm-action]");
    await drive(() => undefined, panel.work);

    const after = await fillsOf();
    expect(after).not.toContain("8#0");
    expect(after).toContain("7-8#0");
    expect(after).toHaveLength(14);
    const group = (await readLivePaintLibrary(h.host)).groups[0]!;
    expect(group.faces.map((f) => f.face)).not.toContain("8#0");
    expect(panel.count("[data-draw-live-paint-opened]")).toBe(0);
    expect(row(17).getAttribute("aria-label")).toBe("Region 17 · Empty");
  });
});
