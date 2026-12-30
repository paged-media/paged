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

// The RECOLOR ARTWORK, COLOR GUIDE and IMAGE TRACE panels (WP6.5, WP6.6),
// RENDERED (happy-dom) against the real engine: what each shows for the
// selection, that its preview is the plan, and that its buttons change
// the DOCUMENT through the same appliers the commands use — one undo
// step each.

import { t } from "@paged-media/strings";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import type { ElementId, MutationInput } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { covers, waitFor } from "@paged-media/test-kit";
import { act } from "@testing-library/react";

import {
  drawBundle,
  imageTraceOf,
  traceGenerationOf,
  IMAGE_TRACE_PANEL_ID,
  IMAGE_TRACE_PANEL_NOTE,
  RECOLOR_PANEL_ID,
  RECOLOR_PANEL_NOTE,
  leafIdsOf,
} from "../../src";
import { imageItem, packageWithSpread, pngBytes } from "../fixtures/build-idml";
import { ringPixels } from "../fixtures/corpus";
import { openHost } from "../headless/host";
import {
  mountContributed,
  settle,
  squareItem,
  teardownPanels,
} from "./harness";

const P = (id: string) => ({ kind: "polygon", id }) as ElementId;
const A = P("ca");
const B = P("cb");
const IMG = { kind: "rectangle", id: "uimg" } as ElementId;

const doc = () =>
  packageWithSpread(
    squareItem("ca", 40, 40, 60) +
      squareItem("cb", 140, 40, 60) +
      imageItem(
        "uimg",
        "300 40 396 136",
        "file:ring-48.png",
        pngBytes(48, 48, ringPixels(48)),
        {
          width: 48,
          height: 48,
        },
      ),
  );

const sw = (selfId: string, name: string, value: number[]): MutationInput => ({
  op: "createSwatch",
  args: { spec: { selfId, name, space: "RGB", value } },
});
const fill = (id: ElementId, ref: string): MutationInput => ({
  op: "setElementProperty",
  args: {
    elementId: id,
    path: "frameFillColor",
    value: { type: "colorRef", value: ref },
  },
});

async function fillOf(h: HeadlessHost, id: ElementId): Promise<unknown> {
  const props = await h.host.document.elementProperties(id);
  return (
    props?.entries.find((e) => e.path === "frameFillColor")?.value?.value ??
    null
  );
}

describe("the colour and trace panels", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => {
    h?.dispose();
  });
  beforeEach(async () => {
    await h.load(doc());
    await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          sw("Color/ured", "#ff0000", [255, 0, 0]),
          sw("Color/ublue", "#0000ff", [0, 0, 255]),
          fill(A, "Color/ured"),
          fill(B, "Color/ublue"),
        ] as never,
      },
    });
  });
  afterEach(() => teardownPanels(h));

  it("RECOLOR ARTWORK: the colour group, the wheel's handles, a preview row per colour, and Apply in one undo step", async () => {
    covers("panel:media.paged.draw.panel.recolorArtwork");
    const panel = await mountContributed(h, RECOLOR_PANEL_ID);
    expect(panel.text()).toContain("Select artwork to recolor.");
    await h.host.selection.set([A, B]);
    await settle();
    const ready = await mountContributed(h, RECOLOR_PANEL_ID);
    expect(
      ready.attr("[data-draw-recolor-panel]", "data-draw-recolor-panel"),
    ).toBe("2");
    expect(ready.text()).toContain("2 colors in the selection");
    expect(ready.count("[data-draw-recolor-row]")).toBe(2);
    // Complementary of red: two handles on the wheel.
    expect(ready.count("[data-draw-recolor-handle]")).toBe(2);
    ready.change("[data-draw-recolor-rule]", "triadic");
    await settle();
    expect(ready.count("[data-draw-recolor-handle]")).toBe(3);
    // The preview names the new colour of the blue row.
    expect(
      ready.attr(
        '[data-draw-recolor-row="Color/ublue"]',
        "data-draw-recolor-to",
      ),
    ).toMatch(/^#/);
    await ready.click("[data-draw-recolor-apply]");
    expect(await fillOf(h, B)).not.toBe("Color/ublue");
    await h.host.document.undo();
    await settle();
    expect(await fillOf(h, B)).toBe("Color/ublue");
    // REDUCE to one colour: the blue row becomes red; Apply mints nothing.
    await ready.click('[data-draw-recolor-mode-tab="reduce"]');
    ready.change("[data-draw-recolor-reduce]", "1");
    await settle();
    expect(
      ready.attr(
        '[data-draw-recolor-row="Color/ublue"]',
        "data-draw-recolor-to",
      ),
    ).toBe("#FF0000");
    expect(ready.get("[data-draw-recolor-note]").textContent).toBe(
      t(RECOLOR_PANEL_NOTE),
    );
  });

  it("IMAGE TRACE: a preset sets the options, Trace and Re-trace act on the selected image", async () => {
    covers("panel:media.paged.draw.panel.imageTrace");
    await h.host.selection.set([IMG]);
    const panel = await mountContributed(h, IMAGE_TRACE_PANEL_ID);
    expect(
      panel.attr(
        "[data-draw-image-trace-panel]",
        "data-draw-image-trace-preset",
      ),
    ).toBe("default");
    // An image not yet traced offers Trace only.
    expect(panel.count("[data-draw-image-trace-retrace]")).toBe(0);
    expect(panel.count("[data-draw-image-trace-copy]")).toBe(0);
    panel.change("[data-draw-image-trace-preset-select]", "blackAndWhiteLogo");
    expect(
      panel.attr(
        "[data-draw-image-trace-panel]",
        "data-draw-image-trace-preset",
      ),
    ).toBe("blackAndWhiteLogo");
    expect(
      (panel.get("[data-draw-image-trace-mode]") as HTMLSelectElement).value,
    ).toBe("bw");
    // Changing one option makes it Custom.
    panel.change("[data-draw-image-trace-threshold]", "100");
    expect(
      panel.attr(
        "[data-draw-image-trace-panel]",
        "data-draw-image-trace-preset",
      ),
    ).toBe("custom");
    panel.change("[data-draw-image-trace-preset-select]", "lineArt");
    await panel.click("[data-draw-image-trace-run]");
    const presetNow = async () =>
      imageTraceOf(await h.host.document.getMetadata(IMG))?.preset ?? null;
    await waitFor(async () => expect(await presetNow()).toBe("lineArt"));
    await h.host.selection.set([IMG]);
    await waitFor(() =>
      expect(panel.count("[data-draw-image-trace-retrace]")).toBe(1),
    );
    expect(panel.text()).toContain("Selected trace: Line art");
    panel.change("[data-draw-image-trace-preset-select]", "silhouettes");
    // Replace… asks first.
    await panel.click("[data-draw-image-trace-retrace]");
    await waitFor(() => expect(panel.count("[data-confirm-dialog]")).toBe(1));
    await panel.click("[data-confirm-action]");
    await waitFor(async () => expect(await presetNow()).toBe("silhouettes"));
    expect(panel.get("[data-draw-image-trace-note]").textContent).toBe(
      t(IMAGE_TRACE_PANEL_NOTE),
    );
  });
});

// DIRECT LAYOUT 24.11 — the acceptance: lock the 65% Fold red spot tint,
// merge Coral and Scarlet into Vermilion (a library of paper tones), apply
// to one mark: six uses change there, both spot tints survive and the
// second mark keeps its colors.
describe("DL-24.11 — Recolor artwork: locked inks, shared destinations, one mark", () => {
  let h: HeadlessHost;
  const MARK1 = ["m1a", "m1b", "m1c", "m1d", "m1e", "m1f"].map(P);
  const [M1A, M1B, M1C, M1D, M1E, M1F] = MARK1 as [
    ElementId,
    ElementId,
    ElementId,
    ElementId,
    ElementId,
    ElementId,
  ];
  const M2A = P("m2a");
  const M2B = P("m2b");
  const stroke = (id: ElementId, ref: string): MutationInput => ({
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "frameStrokeColor",
      value: { type: "colorRef", value: ref },
    },
  });
  const tint = (id: ElementId, value: number): MutationInput => ({
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "frameFillTint",
      value: { type: "length", value },
    },
  });
  const spot = (
    selfId: string,
    name: string,
    value: number[],
  ): MutationInput => ({
    op: "createSwatch",
    args: { spec: { selfId, name, space: "RGB", value, model: "Spot" } },
  });
  const propOf = async (id: ElementId, path: string) =>
    (await h.host.document.elementProperties(id))?.entries.find(
      (e) => e.path === path,
    )?.value?.value ?? null;

  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
    await h.load(
      packageWithSpread(
        ["m1a", "m1b", "m1c", "m1d", "m1e", "m1f"]
          .map((id, i) => squareItem(id, 40 + i * 70, 40, 50))
          .join("") +
          squareItem("m2a", 40, 300, 50) +
          squareItem("m2b", 110, 300, 50),
      ),
    );
    const out = await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          sw("Color/ucoral", "Coral", [250, 114, 80]),
          sw("Color/uscarlet", "Scarlet", [228, 52, 32]),
          sw("Color/upeach", "Peach", [239, 164, 99]),
          spot("Color/ufoldred", "Fold red", [187, 32, 31]),
          sw("Color/uvermilion", "Vermilion", [227, 66, 52]),
          sw("Color/ustraw", "Straw", [242, 214, 159]),
          sw("Color/uoxblood", "Oxblood", [130, 15, 17]),
          {
            op: "createColorGroup",
            args: {
              spec: {
                selfId: "ColorGroup/upaper",
                name: "Paper tones",
                members: ["Color/uvermilion", "Color/ustraw", "Color/uoxblood"],
              },
            },
          },
          // Mark one: Coral four times, Scarlet twice, Peach once, and
          // the Fold red spot at a 65% tint twice.
          fill(M1A, "Color/ucoral"),
          stroke(M1A, "Color/ucoral"),
          fill(M1B, "Color/ucoral"),
          stroke(M1B, "Color/ucoral"),
          fill(M1C, "Color/uscarlet"),
          stroke(M1C, "Color/uscarlet"),
          fill(M1D, "Color/upeach"),
          fill(M1E, "Color/ufoldred"),
          tint(M1E, 65),
          fill(M1F, "Color/ufoldred"),
          tint(M1F, 65),
          // Mark two, not selected.
          fill(M2A, "Color/ucoral"),
          fill(M2B, "Color/uscarlet"),
        ] as never,
      },
    });
    expect(out.applied).toBe(true);
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  it("DL-24.11 — lock the 65% Fold red spot tint, merge Coral and Scarlet into Vermilion, apply to one mark", async () => {
    await h.host.selection.set(MARK1);
    const panel = await mountContributed(h, RECOLOR_PANEL_ID);
    await settle();
    await panel.click('[data-draw-recolor-mode-tab="library"]');
    panel.change("[data-draw-recolor-library]", "ColorGroup/upaper");
    await settle();

    // Uses per row.
    const uses = (ref: string) =>
      panel.get(`[data-draw-recolor-uses="${ref}"]`).textContent;
    expect(uses("Color/ucoral")).toBe("4");
    expect(uses("Color/uscarlet")).toBe("2");
    expect(uses("Color/ufoldred")).toBe("2");

    // The Fold red row in focus: its ink and its tint; its shapes outlined.
    act(() => panel.get('[data-draw-recolor-row="Color/ufoldred"]').focus());
    await settle();
    expect(panel.get("[data-draw-recolor-detail]").textContent).toContain(
      "Fold red · Spot · 65% tint →",
    );
    const outlined = h.overlayLayers().flatMap((l) => l.shapes);
    expect(outlined).toHaveLength(2);

    // Lock it: Locked, whatever the library says.
    await panel.click('[data-draw-recolor-lock="Color/ufoldred"]');
    expect(
      panel.attr(
        '[data-draw-recolor-row="Color/ufoldred"]',
        "data-draw-recolor-locked",
      ),
    ).toBe("true");
    expect(
      panel.get('[data-draw-recolor-new="Color/ufoldred"]').textContent,
    ).toBe("Locked");

    // Coral and Scarlet share Vermilion, side by side, and the panel says so.
    expect(
      panel.get('[data-draw-recolor-new="Color/ucoral"]').textContent,
    ).toBe("Vermilion");
    expect(
      panel.get('[data-draw-recolor-new="Color/uscarlet"]').textContent,
    ).toBe("Vermilion");
    const order = panel
      .all("[data-draw-recolor-row]")
      .map((r) => r.getAttribute("data-draw-recolor-row"));
    expect(order.indexOf("Color/uscarlet")).toBe(
      order.indexOf("Color/ucoral") + 1,
    );
    expect(order.at(-1)).toBe("Color/ufoldred");
    expect(panel.get("[data-draw-recolor-shared]").textContent).toBe(
      "Two source colors now share Vermilion. The remaining artwork keeps its colors.",
    );

    // Apply to mark one.
    await panel.click("[data-draw-recolor-apply]");
    await settle();
    const vermilion = [
      await propOf(M1A, "frameFillColor"),
      await propOf(M1A, "frameStrokeColor"),
      await propOf(M1B, "frameFillColor"),
      await propOf(M1B, "frameStrokeColor"),
      await propOf(M1C, "frameFillColor"),
      await propOf(M1C, "frameStrokeColor"),
    ];
    expect(vermilion).toEqual(Array(6).fill("Color/uvermilion"));
    // Both spot tints survive: the same spot, the same 65%.
    for (const id of [M1E, M1F]) {
      expect(await propOf(id, "frameFillColor")).toBe("Color/ufoldred");
      expect(await propOf(id, "frameFillTint")).toBe(65);
    }
    // The second mark is unchanged.
    expect(await propOf(M2A, "frameFillColor")).toBe("Color/ucoral");
    expect(await propOf(M2B, "frameFillColor")).toBe("Color/uscarlet");
  });
});

// DIRECT LAYOUT 24.10 — the acceptance: trace an image, edit three
// regions, relink the source and choose Trace as copy. Both traces
// remain, the first keeps its edits, and one Undo removes only the copy.
describe("DL-24.10 — Image trace: Replace… counts the hand edits; Trace as copy keeps them", () => {
  let h: HeadlessHost;
  const QUAD = { kind: "rectangle", id: "uquad" } as ElementId;
  /** Four colored blocks on white (white is ignored): four regions. */
  const quadPixels = (shift: number) => {
    const size = 48;
    const out = new Uint8Array(size * size * 4);
    const inks: [number, number, number][] = [
      [220, 30, 30],
      [30, 160, 60],
      [30, 60, 200],
      [230, 200, 20],
    ];
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const at = (y * size + x) * 4;
        const bx = x - shift;
        const inBlock = (lo: number) => bx >= lo && bx < lo + 14;
        const col = inBlock(4) ? 0 : inBlock(28) ? 1 : -1;
        const row = y >= 4 && y < 18 ? 0 : y >= 28 && y < 42 ? 1 : -1;
        const ink = col >= 0 && row >= 0 ? inks[row * 2 + col]! : null;
        out[at] = ink ? ink[0] : 255;
        out[at + 1] = ink ? ink[1] : 255;
        out[at + 2] = ink ? ink[2] : 255;
        out[at + 3] = 255;
      }
    return out;
  };
  const regionsOf = async () => {
    const record = imageTraceOf(await h.host.document.getMetadata(QUAD));
    return (await traceGenerationOf(h.host, QUAD, record)).regions;
  };
  const leaves = async () => leafIdsOf(await h.host.document.tree()).length;

  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
    await h.load(
      packageWithSpread(
        imageItem(
          "uquad",
          "40 40 184 184",
          "file:blocks.png",
          pngBytes(48, 48, quadPixels(0)),
          { width: 48, height: 48 },
        ),
      ),
    );
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  it("DL-24.10 — edit three regions, relink the source, Trace as copy: both traces remain, the first keeps its edits, Undo removes only the copy", async () => {
    await h.host.selection.set([QUAD]);
    const panel = await mountContributed(h, IMAGE_TRACE_PANEL_ID);
    await panel.click("[data-draw-image-trace-run]");
    await waitFor(async () => expect((await regionsOf()).length).toBe(4));
    const first = await regionsOf();
    await h.host.selection.set([QUAD]);
    await waitFor(() =>
      expect(panel.count("[data-draw-image-trace-copy]")).toBe(1),
    );
    expect(panel.get("[data-draw-image-trace-source]").textContent).toBe(
      "Source · blocks.png",
    );
    // Freshly traced: nothing edited.
    await panel.click('[data-draw-image-trace-tab="compare"]');
    await waitFor(() =>
      expect(panel.text()).toContain(
        "No region of this trace was edited by hand (4 regions checked).",
      ),
    );
    expect(panel.count("[data-draw-image-trace-compare]")).toBe(2);
    await panel.click('[data-draw-image-trace-tab="trace"]');

    // Edit three regions: a new paint, a move, a moved point.
    const [r1, r2, r3] = first as [ElementId, ElementId, ElementId];
    const geo = (await h.host.document.elementGeometry([r2]))[0]!;
    const m = geo.itemTransform ?? [1, 0, 0, 1, 0, 0];
    const anchors = (await h.host.document.pathAnchors(r3))!.anchors;
    const edit = await h.host.document.mutate({
      op: "batch",
      args: {
        ops: [
          sw("Color/uedit", "#ff00ff", [255, 0, 255]),
          fill(r1, "Color/uedit"),
          {
            op: "moveFrame",
            args: {
              frameId: String(r2.id),
              transform: [m[0], m[1], m[2], m[3], m[4] + 12, m[5]],
            },
          },
          {
            op: "pathPointSet",
            args: {
              elementId: r3,
              index: 0,
              role: "anchor",
              position: [anchors[0]!.anchor[0] + 6, anchors[0]!.anchor[1]],
            },
          },
        ] as never,
      },
    });
    expect(edit.applied).toBe(true);
    const edited = async () => ({
      r1: (await h.host.document.elementProperties(r1))?.entries.find(
        (e) => e.path === "frameFillColor",
      )?.value?.value,
      r2: (await h.host.document.elementGeometry([r2]))[0]!.itemTransform,
      r3: (await h.host.document.pathAnchors(r3))!.anchors[0]!.anchor,
    });
    const editedBefore = await edited();

    // Relink the source (live is off: the trace stays as it is).
    expect(panel.get("[data-draw-image-trace-live-effect]").textContent).toBe(
      "Off: a new link leaves this trace as it is.",
    );
    const relinked = await h.host.document.mutate({
      op: "relinkImage",
      args: {
        elementId: "uquad",
        uri: "file:blocks-2.png",
        bytes: [...pngBytes(48, 48, quadPixels(2))],
      },
    } as never);
    expect(relinked.applied).toBe(true);
    await h.host.selection.set([QUAD]);
    await settle();

    // The panel says the picture is no longer the one traced (ADR 377).
    await waitFor(() =>
      expect(panel.count("[data-draw-image-trace-outdated]")).toBe(1),
    );
    expect(panel.get("[data-draw-image-trace-sampled]").textContent).toBe(
      "Traced at 48 × 48 px (100% of the image's resolution), 4 paths",
    );
    // It does not follow its picture, so there is nothing to stop.
    expect(panel.count("[data-draw-image-trace-keep]")).toBe(0);

    // Replace… says what it would discard, and is cancelled.
    await panel.click("[data-draw-image-trace-retrace]");
    await waitFor(() => expect(panel.count("[data-confirm-dialog]")).toBe(1));
    expect(panel.get("[data-confirm-dialog]").textContent).toContain(
      "Replacing this trace discards edits in 3 regions. Trace a copy to retain them.",
    );
    await panel.click("[data-confirm-cancel]");

    // Trace as copy.
    const before = await leaves();
    await panel.click("[data-draw-image-trace-copy]");
    await waitFor(async () => expect(await leaves()).toBeGreaterThan(before));
    const copy = await regionsOf();
    expect(copy.length).toBeGreaterThan(0);
    const firstIds = new Set(first.map((id) => String(id.id)));
    expect(copy.some((id) => firstIds.has(String(id.id)))).toBe(false);
    // Both traces remain; the first keeps its three edits.
    const all = new Set(
      leafIdsOf(await h.host.document.tree()).map((id) => String(id.id)),
    );
    for (const id of first) expect(all.has(String(id.id))).toBe(true);
    expect(await edited()).toEqual(editedBefore);
    expect(editedBefore.r1).toBe("Color/uedit");

    // One Undo removes only the copy.
    await h.host.document.undo();
    await settle();
    expect(await leaves()).toBe(before);
    const after = new Set(
      leafIdsOf(await h.host.document.tree()).map((id) => String(id.id)),
    );
    for (const id of first) expect(after.has(String(id.id))).toBe(true);
    for (const id of copy) expect(after.has(String(id.id))).toBe(false);
    expect(await edited()).toEqual(editedBefore);
  });
});
