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

// Text Wrap (paged.text-wrap; Properties → Wrap, Direct Layout 18.23):
// the wrap mode, the offsets (linked or each its own), the side and the
// switches of the selected frames; the contour drawn on the canvas, its
// holes too; the contour types, with the one the document cannot answer
// named; and what a change did to the text around it, with Revert. The
// claim (an inverted contour with a hole, two columns) is at the end.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId, Mutation } from "@paged-media/client";
import { createEditorScope, useDocument } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { wrapContourContribution } from "../../src/overlays/wrap-contour";
import { TextWrapPanel } from "../../src/panels/type/text-wrap-panel";
import { wrapContourKey } from "../../src/panels/type/wrap-contour-state";
import { apply, newestStory, richScene, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import {
  addr,
  allDisabled,
  batch,
  bool,
  bounds,
  boundsCell,
  set,
  shown,
  state,
  text,
} from "./support/frames";

afterEach(unmountAll);

const mount = () =>
  mountPanel(TextWrapPanel, { id: "paged.text-wrap", scene: richScene });

/** The fields every mode shows; the contour's show in Contour mode. */
const FIELDS = ["frameTextWrapMode", "frameTextWrapOffsets", "textWrapInvert"];

async function until(h: PanelHarness<unknown>, ok: () => boolean) {
  for (let i = 0; i < 60 && !ok(); i++) {
    await h.settle();
    await new Promise((r) => setTimeout(r, 25));
  }
}

const q = (h: PanelHarness<unknown>, selector: string) =>
  h.root.querySelector<HTMLElement>(selector);
const action = (h: PanelHarness<unknown>, id: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-cockpit-action="${id}"]`);

describe("Text Wrap panel: states", () => {
  test("nothing selected: every field disabled", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    for (const path of FIELDS) {
      expect(state(h, path)).toBe("none");
      expect(allDisabled(h.field(path))).toBe(true);
    }
  });

  test("a text frame: the wrap settings read from the model", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.textFrame]);
    for (const path of FIELDS) expect(state(h, path)).toBe("value");
    expect(boundsCell(h, "frameTextWrapOffsets", "T").value).toBe("0");
  });

  test("a frame wrapped and one not: the mode reads mixed", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.mutate(
      set(addr(h.scene.groupA), "frameTextWrapMode", text("Contour")) as never,
    );
    await h.select([h.scene.rect, h.scene.groupA]);
    expect(state(h, "frameTextWrapMode")).toBe("mixed");
  });

  test("Wrap to: choosing a side writes it, one undo puts it back", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.press("frameTextWrapMode", "BoundingBoxTextWrap");
    await until(h, () => q(h, "[data-wrap-side]") !== null);
    expect(q(h, "[data-wrap-side]")!.getAttribute("data-wrap-side")).toBe(
      "BothSides",
    );
    const from = h.mark();
    await h.choose("frameTextWrapSide", "SideTowardsSpine");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), "frameTextWrapSide", text("SideTowardsSpine")),
    ] as never);
    expect(await h.get(addr(h.scene.rect), "frameTextWrapSide")).toEqual(
      text("SideTowardsSpine"),
    );
    await h.act(() => h.client.undo());
    expect(await h.get(addr(h.scene.rect), "frameTextWrapSide")).toEqual(
      text(""),
    );
    expect(h.root.querySelector('select[data-seam="true"]')).toBe(null);
  });
});

describe("Text Wrap panel: every control writes the selected frame", () => {
  for (const value of [
    "BoundingBoxTextWrap",
    "Contour",
    "JumpObjectTextWrap",
    "None",
  ]) {
    test(`Wrap: the ${value} segment writes it and becomes the active one`, async () => {
      covers("panel:paged.text-wrap");
      const h = await mount();
      await h.select([h.scene.rect]);
      const from = h.mark();
      await h.press("frameTextWrapMode", value);
      expect(h.mutations(from)).toEqual([
        set(addr(h.scene.rect), "frameTextWrapMode", text(value)),
      ] as never);
      expect(await h.get(addr(h.scene.rect), "frameTextWrapMode")).toEqual(
        text(value),
      );
      expect(shown(h, "frameTextWrapMode")).toBe(value);
    });
  }

  test("Offset, each its own: typing into the top side keeps the rest", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.typeInto(boundsCell(h, "frameTextWrapOffsets", "T"), "6");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), "frameTextWrapOffsets", bounds([6, 0, 0, 0])),
    ] as never);
    expect(await h.get(addr(h.scene.rect), "frameTextWrapOffsets")).toEqual(
      bounds([6, 0, 0, 0]),
    );
  });

  test("Offset, linked: one value writes all four sides", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.rect]);
    const link = h
      .field("frameTextWrapOffsets")
      .querySelector<HTMLButtonElement>("[data-bounds-link]")!;
    await h.click(link);
    expect(link.getAttribute("data-bounds-link")).toBe("on");
    const from = h.mark();
    await h.typeInto(boundsCell(h, "frameTextWrapOffsets", "L"), "4");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), "frameTextWrapOffsets", bounds([4, 4, 4, 4])),
    ] as never);
  });

  test("Contour: InDesign's types are offered, and choosing one writes it", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(h.hasField("frameTextWrapContourType")).toBe(false);
    await h.press("frameTextWrapMode", "Contour");
    const options = [
      ...h.field("frameTextWrapContourType").querySelectorAll("option"),
    ].map((o) => o.value);
    expect(options).toEqual([
      "BoundingBox",
      "DetectEdges",
      "AlphaChannel",
      "PhotoshopPath",
      "GraphicFrame",
      "SameAsClipping",
    ]);
    const from = h.mark();
    await h.choose("frameTextWrapContourType", "SameAsClipping");
    expect(h.mutations(from)).toEqual([
      set(
        addr(h.scene.rect),
        "frameTextWrapContourType",
        text("SameAsClipping"),
      ),
    ] as never);
  });

  test("Contour: a type the picture cannot answer is named; the frame's path stands in", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.mutate({
      op: "placeImage",
      args: { elementId: String(h.scene.rect.id), uri: "file:///p/x.png" },
    } as never);
    await h.mutate(
      batch(
        set(addr(h.scene.rect), "frameTextWrapMode", text("Contour")),
        set(
          addr(h.scene.rect),
          "frameTextWrapContourType",
          text("DetectEdges"),
        ),
      ) as never,
    );
    await h.select([h.scene.rect]);
    expect(shown(h, "frameTextWrapContourType")).toBe("DetectEdges");
    await until(h, () => q(h, "[data-wrap-contour-unavailable]") !== null);
    expect(q(h, "[data-wrap-contour-unavailable]")!.textContent).toContain(
      "Detect edges is not available in this document",
    );
    await h.choose("frameTextWrapContourType", "GraphicFrame");
    expect(await h.get(addr(h.scene.rect), "frameTextWrapContourType")).toEqual(
      text("GraphicFrame"),
    );
    await until(h, () => q(h, "[data-wrap-contour-unavailable]") === null);
    expect(q(h, "[data-wrap-contour-unavailable]")).toBe(null);
  });

  test("Invert: round a picture's contour, the panel says InDesign does not invert it", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.mutate({
      op: "placeImage",
      args: { elementId: String(h.scene.rect.id), uri: "file:///p/x.png" },
    } as never);
    await h.mutate(
      batch(
        set(addr(h.scene.rect), "frameTextWrapMode", text("Contour")),
        set(addr(h.scene.rect), "textWrapInvert", bool(true)),
      ) as never,
    );
    await h.select([h.scene.rect]);
    await until(h, () => q(h, "[data-wrap-invert-note]") !== null);
    expect(q(h, "[data-wrap-invert-note]")!.textContent).toContain(
      "is not inverted",
    );
    await h.press("frameTextWrapMode", "BoundingBoxTextWrap");
    await until(h, () => q(h, "[data-wrap-invert-note]") === null);
    expect(q(h, "[data-wrap-invert-note]")).toBe(null);
  });

  test("Invert: the switch flips it", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    const target = h.scene.textFrame;
    await h.select([target]);
    const sw = h
      .field("textWrapInvert")
      .querySelector<HTMLElement>('[role="switch"]')!;
    expect(sw.getAttribute("aria-checked")).toBe("false");
    const from = h.mark();
    await h.click(sw);
    expect(h.mutations(from)).toEqual([
      set(addr(target), "textWrapInvert", bool(true)),
    ] as never);
    expect(await h.get(addr(target), "textWrapInvert")).toEqual(bool(true));
    expect(q(h, "[data-wrap-invert-note]")).toBe(null);
  });

  test("Include inside edges: in Contour mode, the switch flips it", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.press("frameTextWrapMode", "Contour");
    const path = "frameTextWrapContourIncludeInside";
    const sw = h.field(path).querySelector<HTMLElement>('[role="switch"]')!;
    const was = sw.getAttribute("aria-checked") === "true";
    const from = h.mark();
    await h.click(sw);
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), path, bool(!was)),
    ] as never);
    expect(await h.get(addr(h.scene.rect), path)).toEqual(bool(!was));
  });

  test("two frames: the mode is one batch, one undo restores both", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.rect, h.scene.groupA]);
    const before = await h.get(addr(h.scene.rect), "frameTextWrapMode");
    const from = h.mark();
    await h.press("frameTextWrapMode", "BoundingBoxTextWrap");
    expect(h.mutations(from)).toEqual([
      batch(
        set(
          addr(h.scene.rect),
          "frameTextWrapMode",
          text("BoundingBoxTextWrap"),
        ),
        set(
          addr(h.scene.groupA),
          "frameTextWrapMode",
          text("BoundingBoxTextWrap"),
        ),
      ),
    ] as never);
    await h.act(() => h.client.undo());
    expect(await h.get(addr(h.scene.rect), "frameTextWrapMode")).toEqual(
      before,
    );
    expect(await h.get(addr(h.scene.groupA), "frameTextWrapMode")).toEqual(
      before,
    );
  });
});

/** Six one-line paragraphs in a frame, and a rectangle over its top
 *  left corner. */
interface WrapScene {
  storyId: string;
  frame: ElementId;
  rect: ElementId;
}

const wrapScene: SceneBuilder<WrapScene> = async ({ client, handle }) => {
  // Lines are set only with a face to set them in.
  await client.registerFont(
    "Inter",
    new Uint8Array(
      readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
    ),
  );
  const pageId = handle.pageIds[0];
  const frame = (
    await apply(client, {
      op: "insertTextFrame",
      args: { pageId, bounds: [72, 72, 252, 432] },
    } as Mutation)
  ).createdId!;
  const storyId = await newestStory(client);
  const body = Array.from({ length: 6 }, (_, i) => `Paper ${i + 1}`).join("\n");
  await apply(client, {
    op: "insertText",
    args: { storyId, offset: 0, text: body },
  } as Mutation);
  await apply(client, {
    op: "setElementProperty",
    args: {
      elementId: {
        kind: "storyRange",
        id: { story_id: storyId, start: 0, end: body.length },
      },
      path: "characterFontFamily",
      value: { type: "text", value: "Inter" },
    },
  } as Mutation);
  const rect = (
    await apply(client, {
      op: "insertFrame",
      args: { pageId, bounds: [60, 60, 150, 200] },
    } as Mutation)
  ).createdId!;
  return { storyId, frame, rect };
};

/** The panel, and the canvas overlay with the page at the origin. */
function WrapAndContour() {
  const { handle } = useDocument();
  const Render = wrapContourContribution.render;
  const pageRects = new Map(
    (handle?.pageIds ?? []).map((id) => [id, { x: 0, y: 0, w: 612, h: 792 }]),
  );
  return (
    <>
      <TextWrapPanel />
      <svg>
        <Render
          paged={null}
          camera={{ scale: 1, tx: 0, ty: 0 }}
          pageRects={pageRects as never}
        />
      </svg>
    </>
  );
}

type W = PanelHarness<WrapScene>;

const lineStarts = async (h: W) =>
  (await h.client.lineEvidence({ story: h.scene.storyId })).lines.map(
    (l) => l.start,
  );

describe("Text Wrap panel: the contour and what a change did", () => {
  test("the contour and its offsets are drawn while the panel is open", async () => {
    covers("panel:paged.text-wrap");
    const scope = createEditorScope();
    const store = scope.get(wrapContourKey);
    const h = (await mountPanel(WrapAndContour, {
      id: "paged.text-wrap",
      scene: wrapScene,
      scope,
    })) as W;
    await h.select([h.scene.rect]);
    expect(store.get()).toEqual([]);
    await h.press("frameTextWrapMode", "BoundingBoxTextWrap");
    await h.typeInto(boundsCell(h, "frameTextWrapOffsets", "B"), "40");
    const item = addr(h.scene.rect);
    const contour = () =>
      q(h, `[data-wrap-contour="${item}"] path`)?.getAttribute("d") ?? "";
    await until(h, () => contour().includes("200 190"));
    expect(contour()).toBe("M 60 60 L 200 60 L 200 190 L 60 190 Z");
    const box = q(h, `[data-wrap-contour="${item}"] [data-wrap-item-bounds]`)!;
    expect([box.getAttribute("y"), box.getAttribute("height")]).toEqual([
      "60",
      "90",
    ]);
    unmountAll();
    expect(store.get()).toEqual([]);
  });

  test("reflow and new overflow reported; the overflow reached; Revert restores the lines", async () => {
    covers("panel:paged.text-wrap");
    const h = (await mountPanel(TextWrapPanel, {
      id: "paged.text-wrap",
      scene: wrapScene,
    })) as W;
    const original = await lineStarts(h);
    await h.select([h.scene.rect]);
    // Wait for the baseline: the panel reads it when the selection lands.
    for (let i = 0; i < 10; i++) await h.settle();
    // Jump object: the lines go below the rectangle (the bottom offset
    // takes them further, past the frame's end).
    await h.press("frameTextWrapMode", "JumpObjectTextWrap");
    await until(h, () => q(h, "[data-wrap-reflowed]") !== null);
    expect(q(h, "[data-wrap-reflowed]")!.textContent).toContain("Paper 1");
    expect(q(h, "[data-wrap-overset]")).toBe(null);
    await h.typeInto(boundsCell(h, "frameTextWrapOffsets", "B"), "60");
    await until(h, () => q(h, "[data-wrap-overset]") !== null);
    expect(q(h, "[data-wrap-overset]")!.textContent).toContain("Paper 1");
    expect(action(h, "wrap-show-overflow")).not.toBe(null);
    await h.click(action(h, "wrap-revert")!);
    await until(h, () => q(h, "[data-wrap-consequence]") === null);
    expect(q(h, "[data-wrap-consequence]")).toBe(null);
    expect(await h.get(addr(h.scene.rect), "frameTextWrapMode")).toEqual(
      text("None"),
    );
    expect(await lineStarts(h)).toEqual(original);
  });

  test("Show overflow selects the story's last frame", async () => {
    covers("panel:paged.text-wrap");
    const h = (await mountPanel(TextWrapPanel, {
      id: "paged.text-wrap",
      scene: wrapScene,
    })) as W;
    await h.select([h.scene.rect]);
    for (let i = 0; i < 10; i++) await h.settle();
    await h.press("frameTextWrapMode", "JumpObjectTextWrap");
    await h.typeInto(boundsCell(h, "frameTextWrapOffsets", "B"), "60");
    await until(h, () => action(h, "wrap-show-overflow") !== null);
    const from = h.sent().length;
    await h.click(action(h, "wrap-show-overflow")!);
    await until(h, () => h.sent("setElementSelection", from).length > 0);
    const ids = h
      .sent("setElementSelection", from)
      .map((m) => (m.payload as { ids: ElementId[] }).ids)
      .at(-1);
    expect(ids).toEqual([h.scene.frame]);
  });
});

describe("Text Wrap panel: findings", () => {
  // PN-254 (fixed, R1): the engine answered noSuchPath for
  // textWrapInvert on a rectangle (it read it on a text frame only) and
  // the panel showed a single rectangle's Invert as "mixed". A
  // rectangle's wrap inverts as any item's does, so it reads its value.
  test("PN-254: a rectangle's Invert reads its value, not mixed", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(state(h, "textWrapInvert")).not.toBe("mixed");
  });

  // PN-255 (fixed, R1): InDesign wraps text around any page item. The
  // engine wrote an oval's wrap and read none of it (noSuchPath for every
  // frameTextWrap* read), so a selected oval showed the panel as "mixed".
  test("PN-255: an oval can be given a text wrap, as any page item", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.oval]);
    expect(state(h, "frameTextWrapMode")).toBe("value");
    expect(await h.get(addr(h.scene.oval), "frameTextWrapMode")).toEqual(
      text(""),
    );
  });

  // UX audit F-22 (internal identifiers shown to users): the Contour list
  // carried the schema's raw members "BoundingBox" and "UserModifiedPath"
  // as labels.
  test("PN-256 (UX F-22): every Contour option has a human label", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.mutate(
      batch(
        set(addr(h.scene.rect), "frameTextWrapMode", text("Contour")),
        set(
          addr(h.scene.rect),
          "frameTextWrapContourType",
          text("UserModifiedPath"),
        ),
      ) as never,
    );
    await h.select([h.scene.rect]);
    const labels = [
      ...h.field("frameTextWrapContourType").querySelectorAll("option"),
    ].map((o) => o.textContent ?? "");
    expect(labels.filter((l) => /^[A-Z][a-z]+[A-Z]/.test(l))).toEqual([]);
  });
});

/** Direct Layout 18.23's scene, as asked of InDesign 2025: a frame of two
 *  228 pt columns (x 72–300 and 312–540, 10/14 Inter), an empty 200 pt
 *  square at x 206–406, y 200–400 with an 80 pt hole (one compound path)
 *  wrapped by its contour, and a small story overset from the start. */
interface HoledScene {
  storyId: string;
  overset: string;
  square: ElementId;
}

/** Enough text to fill the columns round the square, not inside it. */
const HOLED_TEXT = "Paper wraps round the hole in the square. ".repeat(56);

const holedScene: SceneBuilder<HoledScene> = async ({ client, handle }) => {
  await client.registerFont(
    "Inter",
    new Uint8Array(
      readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
    ),
  );
  const pageId = handle.pageIds[0];
  const insert = async (op: string, bounds: number[]) =>
    (await apply(client, { op, args: { pageId, bounds } } as Mutation))
      .createdId!;
  /** The newest frame's story, filled with `body` in 10/14 Inter. */
  const story = async (body: string) => {
    const storyId = await newestStory(client);
    await apply(client, {
      op: "insertText",
      args: { storyId, offset: 0, text: body },
    } as Mutation);
    const range = {
      kind: "storyRange",
      id: { story_id: storyId, start: 0, end: body.length },
    };
    for (const [path, value] of [
      ["characterFontFamily", { type: "text", value: "Inter" }],
      ["characterFontSize", { type: "length", value: 10 }],
      ["characterLeading", { type: "length", value: 14 }],
    ] as const)
      await apply(client, {
        op: "setElementProperty",
        args: { elementId: range, path, value },
      } as Mutation);
    return storyId;
  };
  const columns = await insert("insertTextFrame", [72, 72, 600, 540]);
  await apply(
    client,
    batch(
      set(addr(columns), "textFrameColumnCount", { type: "length", value: 2 }),
      set(addr(columns), "textFrameColumnGutter", {
        type: "length",
        value: 12,
      }),
    ) as Mutation,
  );
  const storyId = await story(HOLED_TEXT);
  await insert("insertTextFrame", [640, 72, 668, 300]);
  const overset = await story(
    "Already overset before any wrap changed. ".repeat(6),
  );
  const square = await insert("insertFrame", [200, 206, 400, 406]);
  const hole = await insert("insertFrame", [260, 266, 340, 346]);
  await apply(client, {
    op: "pathfinderBoolean",
    args: { kept: square, others: [hole], kind: "subtract" },
  } as Mutation);
  await apply(
    client,
    set(addr(square), "frameTextWrapMode", text("Contour")) as Mutation,
  );
  return { storyId, overset, square };
};

type HoledHarness = PanelHarness<HoledScene>;

const COLUMN_1 = [72, 300] as const;
const COLUMN_2 = [312, 540] as const;

describe("Direct Layout 18.23", () => {
  test("DL-18.23 — an inverted contour with a hole: its inner edge drawn, both columns set inside it, Revert restores the breaks and clears only the new overflow", async () => {
    covers("panel:paged.text-wrap");
    const scope = createEditorScope();
    const h = (await mountPanel(WrapAndContour, {
      id: "paged.text-wrap",
      scene: holedScene,
      scope,
    })) as HoledHarness;
    const evidence = (story: string) => h.client.lineEvidence({ story });
    const breaks = async () =>
      (await evidence(h.scene.storyId)).lines.map(
        (l) => `${l.start}@${l.baseline.toFixed(1)}:${l.left.toFixed(1)}`,
      );
    const original = await breaks();
    expect((await evidence(h.scene.storyId)).overset).toBe(null);
    expect((await evidence(h.scene.overset)).overset).not.toBe(null);

    await h.select([h.scene.square]);
    for (let i = 0; i < 10; i++) await h.settle();
    const item = addr(h.scene.square);
    // The hole is open to text: the contour's inner edge is drawn.
    await until(
      h,
      () =>
        q(h, `[data-wrap-contour="${item}"]`)?.getAttribute(
          "data-wrap-holes",
        ) === "1",
    );
    expect(
      q(h, `[data-wrap-contour="${item}"] path`)!
        .getAttribute("d")!
        .match(/M /g)?.length,
    ).toBe(2);

    // Invert.
    const from = h.mark();
    await h.click(
      h.field("textWrapInvert").querySelector<HTMLElement>('[role="switch"]')!,
    );
    expect(h.mutations(from)).toEqual([
      set(item, "textWrapInvert", bool(true)),
    ] as never);
    expect(q(h, "[data-wrap-invert-note]")).toBe(null);

    // Both columns: a line clear of the square vertically sets the whole
    // column; none stands across its top or bottom edge; within it, a
    // line stays inside the square, and beside the hole only on its bars
    // (x 206–266 and 346–406).
    const lines = (await evidence(h.scene.storyId)).lines;
    const within = [false, false];
    const beside = [false, false];
    for (const l of lines) {
      const col = l.left < 306 ? 0 : 1;
      const [from, to] = [COLUMN_1, COLUMN_2][col]!;
      const [top, bottom] = [l.baseline - 14, l.baseline];
      if (bottom <= 200.5 || top >= 399.5) {
        expect(Math.abs(l.left - from)).toBeLessThan(1);
        expect(Math.abs(l.available - (to - from))).toBeLessThan(1);
        continue;
      }
      expect(top).toBeGreaterThanOrEqual(199.5);
      expect(bottom).toBeLessThanOrEqual(400.5);
      const [innerFrom, innerTo] = [Math.max(from, 206), Math.min(to, 406)];
      expect(l.left).toBeGreaterThanOrEqual(innerFrom - 0.5);
      expect(l.right).toBeLessThanOrEqual(innerTo + 0.5);
      within[col] = true;
      if (bottom > 260 && top < 340) {
        if (col === 0) expect(l.right).toBeLessThanOrEqual(266.5);
        else expect(l.left).toBeGreaterThanOrEqual(345.5);
        beside[col] = true;
      }
    }
    expect(within).toEqual([true, true]);
    expect(beside).toEqual([true, true]);

    // What it did: the story reflowed and is overset now; the story
    // overset before is not named.
    await until(h, () => q(h, "[data-wrap-overset]") !== null);
    expect(q(h, "[data-wrap-reflowed]")!.textContent).toContain("Paper wraps");
    expect(q(h, "[data-wrap-overset]")!.textContent).toContain("Paper wraps");
    expect(q(h, "[data-wrap-overset]")!.textContent).not.toContain(
      "Already overset",
    );

    // Revert: the original line breaks, the new overflow gone, the old
    // one still there.
    await h.click(action(h, "wrap-revert")!);
    await until(h, () => q(h, "[data-wrap-consequence]") === null);
    expect(q(h, "[data-wrap-consequence]")).toBe(null);
    expect(await h.get(item, "textWrapInvert")).toEqual(bool(false));
    expect(await breaks()).toEqual(original);
    expect((await evidence(h.scene.storyId)).overset).toBe(null);
    expect((await evidence(h.scene.overset)).overset).not.toBe(null);
  });
});
