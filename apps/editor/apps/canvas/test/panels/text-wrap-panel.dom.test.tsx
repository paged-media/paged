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
// the wrap mode, the offsets (linked or each its own) and the switches of
// the selected frames; the contour drawn on the canvas; "Wrap to" read from
// the document; the contour types the engine draws; and what a change did
// to the text around it, with Revert. Not claimed: the engine keeps text
// outside every contour (Invert and Include inside edges are kept, not
// drawn) and draws every contour from the frame's own path.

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

  test("Wrap to: the side the document sets, read, not a seam", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.press("frameTextWrapMode", "BoundingBoxTextWrap");
    await until(h, () => q(h, "[data-wrap-side]") !== null);
    expect(q(h, "[data-wrap-side]")!.getAttribute("data-wrap-side")).toBe(
      "BothSides",
    );
    expect(q(h, "[data-wrap-side]")!.textContent).toContain("Both sides");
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

  test("Contour: only the frame's path is offered, and choosing it writes it", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(h.hasField("frameTextWrapContourType")).toBe(false);
    await h.press("frameTextWrapMode", "Contour");
    const options = [
      ...h.field("frameTextWrapContourType").querySelectorAll("option"),
    ].map((o) => o.value);
    expect(options).toEqual(["GraphicFrame"]);
    const from = h.mark();
    await h.choose("frameTextWrapContourType", "GraphicFrame");
    expect(h.mutations(from)).toEqual([
      set(addr(h.scene.rect), "frameTextWrapContourType", text("GraphicFrame")),
    ] as never);
  });

  test("Contour: a type read from InDesign is kept and named, not offered", async () => {
    covers("panel:paged.text-wrap");
    const h = await mount();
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
    expect(q(h, "[data-wrap-contour-kept]")!.textContent).toContain(
      "Detect edges is kept with the document",
    );
    await h.choose("frameTextWrapContourType", "GraphicFrame");
    expect(await h.get(addr(h.scene.rect), "frameTextWrapContourType")).toEqual(
      text("GraphicFrame"),
    );
    await until(h, () => q(h, "[data-wrap-contour-kept]") === null);
    expect(q(h, "[data-wrap-contour-kept]")).toBe(null);
  });

  test("Invert: the switch flips it, and the panel says it is kept", async () => {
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
    await until(h, () => q(h, "[data-wrap-invert-note]") !== null);
    expect(q(h, "[data-wrap-invert-note]")!.textContent).toContain(
      "Kept with the document for InDesign",
    );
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
