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

// Anchored Object (paged.anchored; Properties → Anchor, Direct Layout
// 18.02): where the anchored frame's marker stands and Go to anchor; the
// position with only the controls its mode uses; Anchor in story… for a
// frame on a page, through `anchorFrame`; Release, through
// `releaseAnchoredFrame`. Each control: the exact `set` it sends, the
// model reading it back, the panel showing it. The claim (a custom
// position relative to the spine, reflowed onto a left page) is at the
// end.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId, Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { AnchoredPanel } from "../../src/panels/geometry/anchored-panel";
import {
  apply,
  richScene,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { anchoredScene, type AnchoredScene } from "./support/options";

afterEach(unmountAll);

type H = PanelHarness<AnchoredScene>;

const mount = () =>
  mountPanel(AnchoredPanel, { id: "paged.anchored", scene: anchoredScene });

const addr = (id: { kind: string; id: unknown }) => `${id.kind}:${id.id}`;

const status = (h: PanelHarness<unknown>) =>
  h.root.querySelector("[data-anchored-status]")!;
const select = (h: H, id: string) =>
  h.root.querySelector<HTMLSelectElement>(`[data-anchored-select="${id}"]`);
const toggle = (h: H, id: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-anchored-toggle="${id}"]`);
const offset = (h: H, id: string) =>
  h.root.querySelector<HTMLInputElement>(`[data-anchored-num="${id}"] input`);
const action = (h: PanelHarness<unknown>, id: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-cockpit-action="${id}"]`);

async function anchored(): Promise<H> {
  const h = await mount();
  await h.select([h.scene.anchored]);
  await until(h, () => marker(h) === "found");
  return h;
}

const marker = (h: PanelHarness<unknown>) =>
  h.root
    .querySelector("[data-anchor-marker]")
    ?.getAttribute("data-anchor-marker") ?? null;

/** Settle until `ok` holds (the marker and the place read in turns). */
async function until(h: PanelHarness<unknown>, ok: () => boolean) {
  for (let i = 0; i < 40 && !ok(); i++) await h.settle();
}

const set = (h: H, path: string, value: unknown) => ({
  op: "set",
  args: { address: addr(h.scene.anchored), path, value },
});

/** The text story, and a rectangle on its page. */
type FlowScene = TextScene & { rect: ElementId };
const flowScene: SceneBuilder<FlowScene> = async (ctx) => {
  const text = await textScene(ctx);
  const payload = await apply(ctx.client, {
    op: "insertFrame",
    args: { pageId: text.pageId, bounds: [300, 100, 400, 250] },
  } as Mutation);
  return { ...text, rect: payload.createdId! };
};

describe("Anchored Object: states", () => {
  test("nothing selected: asks for a single object", async () => {
    covers("panel:paged.anchored");
    const h = await mount();
    expect(status(h).getAttribute("data-anchored-status")).toBe("none");
    expect(status(h).textContent).toBe("Select a single object.");
    expect(
      h.root.querySelector("[data-anchored-empty]")!.textContent,
    ).toContain("Select an object anchored in text");
    expect(h.root.querySelector("[data-status-pill]")).toBe(null);
  });

  test("two objects: still asks for a single one", async () => {
    covers("panel:paged.anchored");
    const h = await mountPanel(AnchoredPanel, {
      id: "paged.anchored",
      scene: richScene,
    });
    await h.select([h.scene.rect, h.scene.oval]);
    expect(status(h).getAttribute("data-anchored-status")).toBe("none");
  });

  test("a frame on the page: not anchored, offers Anchor in story…", async () => {
    covers("panel:paged.anchored");
    const h = await mountPanel(AnchoredPanel, {
      id: "paged.anchored",
      scene: flowScene,
    });
    await h.select([h.scene.rect]);
    expect(status(h).getAttribute("data-anchored-status")).toBe("not-anchored");
    expect(status(h).textContent).toBe("Rectangle is not anchored");
    expect(h.root.querySelector("[data-anchored-select]")).toBe(null);
    expect(action(h, "anchored-anchor-in-story")).not.toBe(null);
  });

  test("an oval cannot be anchored: says so, offers nothing", async () => {
    covers("panel:paged.anchored");
    const h = await mountPanel(AnchoredPanel, {
      id: "paged.anchored",
      scene: richScene,
    });
    await h.select([h.scene.oval]);
    expect(action(h, "anchored-anchor-in-story")).toBe(null);
    expect(
      h.root.querySelector("[data-anchored-empty]")!.textContent,
    ).toContain("Only a text frame or a graphic frame");
  });
});

describe("Anchored Object: the marker", () => {
  test("names the story, the paragraph and the words before the marker", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    expect(h.root.querySelector("[data-anchor-story]")!.textContent).toContain(
      "Hello world",
    );
    expect(h.root.querySelector("[data-anchor-where]")!.textContent).toBe(
      "Paragraph 1 · after “He”",
    );
  });

  test("Go to anchor: the text cursor at the marker, in the text tool", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    const from = h.sent().length;
    await h.click(action(h, "anchored-go-to-anchor")!);
    const sel = h
      .sent("setSelection", from)
      .map((m) => (m.payload as { selection: unknown }).selection)
      .at(-1) as { storyId: string; start: number; end: number };
    expect(sel).toMatchObject({
      storyId: h.scene.storyId,
      start: 2,
      end: 2,
    });
  });

  test("the marker follows an edit before it", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    await h.mutate({
      op: "insertText",
      args: { storyId: h.scene.storyId, offset: 0, text: "Oh " },
    } as Mutation);
    await until(
      h,
      () =>
        h.root.querySelector("[data-anchor-where]")?.textContent ===
        "Paragraph 1 · after “Oh He”",
    );
    expect(h.root.querySelector("[data-anchor-where]")!.textContent).toBe(
      "Paragraph 1 · after “Oh He”",
    );
  });
});

describe("Anchored Object: each mode shows its own controls", () => {
  test("inline: the baseline offset and the lock, nothing custom", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    expect(select(h, "position")!.value).toBe("InlinePosition");
    expect(offset(h, "y-offset")).not.toBe(null);
    expect(toggle(h, "lock-position")).not.toBe(null);
    for (const id of ["anchor-point", "h-reference", "v-reference", "h-align"])
      expect(select(h, id)).toBe(null);
    expect(offset(h, "x-offset")).toBe(null);
    expect(toggle(h, "spine-relative")).toBe(null);
  });

  test("above line: its alignment, no offsets", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    await h.choose(select(h, "position")!, "AboveLine");
    expect(select(h, "h-align")).not.toBe(null);
    expect(offset(h, "y-offset")).toBe(null);
    expect(offset(h, "x-offset")).toBe(null);
    expect(select(h, "anchor-point")).toBe(null);
  });

  test("custom: the reference the offsets are measured from, and the spine", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    const from = h.mark();
    await h.choose(select(h, "position")!, "Anchored");
    expect(h.mutations(from)).toEqual([
      set(h, "anchoredPosition", { type: "text", value: "Anchored" }),
    ] as never);
    for (const id of [
      "anchor-point",
      "h-reference",
      "v-reference",
      "h-align",
      "v-align",
    ])
      expect(select(h, id)).not.toBe(null);
    expect(offset(h, "x-offset")).not.toBe(null);
    expect(h.root.querySelector("[data-anchored-measured]")!.textContent).toBe(
      "Offsets measured from Anchor location (horizontal) and Line baseline (vertical).",
    );
    expect(h.root.querySelector("[data-anchored-spine-note]")).toBe(null);
    await h.click(toggle(h, "spine-relative")!);
    expect(
      await h.get(addr(h.scene.anchored), "anchoredSpineRelative"),
    ).toEqual({ type: "bool", value: true });
    // The panel says what the switch does on a right-hand page.
    expect(
      h.root.querySelector("[data-anchored-spine-note]")!.textContent,
    ).toContain("On a right-hand page the object mirrors");
  });
});

describe("Anchored Object: every control writes the anchored frame", () => {
  test("lock-position: the switch turns it on", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    const from = h.mark();
    await h.click(toggle(h, "lock-position")!);
    expect(h.mutations(from)).toEqual([
      set(h, "anchoredLockPosition", { type: "bool", value: true }),
    ] as never);
    expect(await h.get(addr(h.scene.anchored), "anchoredLockPosition")).toEqual(
      { type: "bool", value: true },
    );
    expect(toggle(h, "lock-position")!.getAttribute("aria-checked")).toBe(
      "true",
    );
  });

  test("y-offset inline: typing −2 writes it", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    const from = h.mark();
    await h.typeInto(offset(h, "y-offset")!, "-2");
    expect(h.mutations(from)).toEqual([
      set(h, "anchoredYOffset", { type: "length", value: -2 }),
    ] as never);
  });

  for (const [id, path, value] of [
    ["x-offset", "anchoredXOffset", 12],
    ["y-offset", "anchoredYOffset", -6],
  ] as const) {
    test(`${id}: typing ${value} in Custom mode`, async () => {
      covers("panel:paged.anchored");
      const h = await anchored();
      await h.choose(select(h, "position")!, "Anchored");
      const from = h.mark();
      await h.typeInto(offset(h, id)!, String(value));
      expect(h.mutations(from)).toEqual([
        set(h, path, { type: "length", value }),
      ] as never);
      expect(await h.get(addr(h.scene.anchored), path)).toEqual({
        type: "length",
        value,
      });
    });
  }

  for (const [id, path, value] of [
    ["h-reference", "anchoredHorizontalReference", "PageMargin"],
    ["v-reference", "anchoredVerticalReference", "LineBaseline"],
    ["h-align", "anchoredHorizontalAlignment", "RightAlign"],
    ["v-align", "anchoredVerticalAlignment", "BottomAlign"],
  ] as const) {
    test(`${id}: ${value} in Custom mode`, async () => {
      covers("panel:paged.anchored");
      const h = await anchored();
      await h.choose(select(h, "position")!, "Anchored");
      const from = h.mark();
      await h.choose(select(h, id)!, value);
      expect(h.mutations(from)).toEqual([
        set(h, path, { type: "text", value }),
      ] as never);
      expect(await h.get(addr(h.scene.anchored), path)).toEqual({
        type: "text",
        value,
      });
      expect(select(h, id)!.value).toBe(value);
    });
  }

  // Finding PN-212 (fixed in the engine): the anchor point is IDML's
  // AnchorPoint enumeration, TopLeftAnchor … BottomRightAnchor, as InDesign
  // writes it, the renderer reads it and the panel offers it. The engine's
  // schema listed the reference points (TopLeftPoint …) instead and refused
  // every choice as invalidValue.
  test("PN-212: choosing the Center anchor point writes it (IDML's CenterAnchor)", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    await h.choose(select(h, "position")!, "Anchored");
    const center = [...select(h, "anchor-point")!.options].find(
      (o) => o.textContent === "Center",
    )!;
    const from = h.mark();
    await h.choose(select(h, "anchor-point")!, center.value);
    expect(h.mutations(from)).toHaveLength(1);
    expect(await h.get(addr(h.scene.anchored), "anchorPoint")).toEqual({
      type: "text",
      value: "CenterAnchor",
    });
  });
});

describe("Anchored Object: Anchor in story…", () => {
  const flow = () =>
    mountPanel(AnchoredPanel, { id: "paged.anchored", scene: flowScene });

  test("waits for a text cursor, names the place, anchors there in one step", async () => {
    covers("panel:paged.anchored");
    const h = await flow();
    await h.select([h.scene.rect]);
    await h.click(action(h, "anchored-anchor-in-story")!);
    expect(h.root.querySelector("[data-anchor-pick]")).not.toBe(null);
    expect(action(h, "anchored-anchor-here")!.disabled).toBe(true);
    // "Hello world\nSecond paragraph": the cursor after "Second " is byte
    // 19 of the selection (one break between the paragraphs) and the
    // anchor's character 18 (no break).
    await h.caret(h.scene.storyId, 19);
    await until(
      h,
      () => h.root.querySelector("[data-anchor-preview]") !== null,
    );
    expect(
      h.root.querySelector("[data-anchor-preview] [data-anchor-where]")!
        .textContent,
    ).toBe("Paragraph 2 · after “Second”");
    const from = h.mark();
    await h.click(action(h, "anchored-anchor-here")!);
    expect(h.mutations(from)).toEqual([
      {
        op: "anchorFrame",
        args: {
          frameId: String(h.scene.rect.id),
          storyId: h.scene.storyId,
          offset: 18,
          paragraph: 1,
          position: "inline",
        },
      },
    ] as never);
    await until(h, () => marker(h) === "found");
    expect(status(h).getAttribute("data-anchored-status")).toBe("anchored");
    expect(h.root.querySelector("[data-anchor-where]")!.textContent).toBe(
      "Paragraph 2 · after “Second”",
    );
    await h.act(() => h.client.undo());
    await until(
      h,
      () => status(h).getAttribute("data-anchored-status") === "not-anchored",
    );
    expect(status(h).getAttribute("data-anchored-status")).toBe("not-anchored");
  });

  test("a text frame into its own story: the engine's refusal, nothing changed", async () => {
    covers("panel:paged.anchored");
    const h = await flow();
    await h.select([h.scene.textFrame]);
    await h.click(action(h, "anchored-anchor-in-story")!);
    await h.caret(h.scene.storyId, 3);
    await until(
      h,
      () => h.root.querySelector("[data-anchor-preview]") !== null,
    );
    await h.click(action(h, "anchored-anchor-here")!);
    await until(
      h,
      () => h.root.querySelector("[data-anchor-refused]") !== null,
    );
    expect(
      h.root.querySelector("[data-anchor-refused]")!.textContent,
    ).toContain("could not be anchored");
    expect(
      h.root
        .querySelector("[data-anchored-panel]")!
        .getAttribute("data-anchored-panel"),
    ).toBe("pending");
  });

  test("Cancel leaves the frame on its page", async () => {
    covers("panel:paged.anchored");
    const h = await flow();
    await h.select([h.scene.rect]);
    await h.click(action(h, "anchored-anchor-in-story")!);
    const from = h.mark();
    await h.click(action(h, "anchored-anchor-cancel")!);
    expect(h.mutations(from)).toEqual([]);
    expect(status(h).getAttribute("data-anchored-status")).toBe("not-anchored");
  });
});

describe("Anchored Object: Release", () => {
  test("Release puts the object on its page where it stood, one undo step; undo anchors it again", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    const id = h.scene.anchored;
    // A face to set the line in: an in-line object stands where its
    // character's glyph lands.
    await h.client.registerFont(
      "Inter",
      new Uint8Array(
        readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
      ),
    );
    await h.mutate({
      op: "setElementProperty",
      args: {
        elementId: {
          kind: "storyRange",
          id: { story_id: h.scene.storyId, start: 0, end: 30 },
        },
        path: "characterFontFamily",
        value: { type: "text", value: "Inter" },
      },
    } as Mutation);
    const [before] = await h.client.elementGeometry([id]);
    expect(before).toBeDefined();
    const steps = (await h.client.undoLog()).undoLen;
    const from = h.mark();
    await h.click(action(h, "anchored-release")!);
    expect(h.mutations(from)).toEqual([
      { op: "releaseAnchoredFrame", args: { frameId: String(id.id) } },
    ] as never);
    await until(h, () => marker(h) !== "found");
    expect((await h.client.undoLog()).undoLen).toBe(steps + 1);
    const [after] = await h.client.elementGeometry([id]);
    expect(after!.pageId).toBe(before!.pageId);
    // A page item's bounds are its own, placed by its transform.
    const t = after!.itemTransform ?? [1, 0, 0, 1, 0, 0];
    const [top, left, bottom, right] = after!.bounds;
    [top + t[5], left + t[4], bottom + t[5], right + t[4]].forEach((v, i) =>
      expect(Math.abs(v - before!.bounds[i]!)).toBeLessThan(0.05),
    );
    // On its page now: the panel offers Anchor in story….
    expect(status(h).textContent).toContain("not anchored");
    await h.act(() => h.client.undo());
    await h.select([id]);
    await until(h, () => marker(h) === "found");
    expect(marker(h)).toBe("found");
  });

  test("a frame on its page has nothing to release: the engine's refusal", async () => {
    covers("panel:paged.anchored");
    const h = await anchored();
    const reply = await h.client.mutate({
      op: "releaseAnchoredFrame",
      args: { frameId: "nothing" },
    } as Mutation);
    expect(reply.kind).toBe("mutationFailed");
  });
});

/** Direct Layout 18.02's document: three facing pages (page 2 a left-hand
 *  page, page 3 a right-hand one), a story threaded from a frame on page 2
 *  into one on page 3 — a long first paragraph, a short second, and a third
 *  holding a 50 × 30 frame placed relative to the spine: top-left,
 *  left-aligned to the column edge, 4 mm across and −2 mm from its line's
 *  baseline. */
interface FacingScene {
  storyId: string;
  float: ElementId;
  pages: string[];
  frames: ElementId[];
  /** The marker's story offset, the paragraph breaks counted. */
  marker: number;
  cut: number;
}

const LOREM =
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod " +
  "tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim " +
  "veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea " +
  "commodo consequat. ";
const MM4 = 11.338583;
const MM2 = 5.669291;

const facingScene: SceneBuilder<FacingScene> = async ({ client }) => {
  await client.registerFont(
    "Inter",
    new Uint8Array(
      readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
    ),
  );
  for (let i = 0; i < 2; i++)
    await apply(client, {
      op: "insertPage",
      args: { afterPageId: null, masterId: null },
    } as Mutation);
  await apply(client, {
    op: "setFacingPages",
    args: { facing: true },
  } as Mutation);
  const pages = (
    (await client.collection("pages")) as Array<{ selfId: string }>
  ).map((p) => p.selfId);
  const frames: ElementId[] = [];
  for (const pageId of pages.slice(1))
    frames.push(
      (
        await apply(client, {
          op: "insertTextFrame",
          args: { pageId, bounds: [36, 36, 564, 364] },
        } as Mutation)
      ).createdId!,
    );
  await apply(client, {
    op: "linkFrames",
    args: { from: String(frames[0]!.id), to: String(frames[1]!.id) },
  } as Mutation);
  const stories = (await client.collection("stories")) as Array<{
    selfId: string;
  }>;
  const storyId = stories[stories.length - 1]!.selfId;
  const first = LOREM.repeat(10);
  const text = `${first}\nA short one.\nThe third paragraph holds the float.`;
  await apply(client, {
    op: "insertText",
    args: { storyId, offset: 0, text },
  } as Mutation);
  await apply(client, {
    op: "set",
    args: {
      address: `storyRange:${storyId}@0..${text.length}`,
      path: "characterFontFamily",
      value: { type: "text", value: "Inter" },
    },
  } as Mutation);
  const marker = first.length + "\nA short one.\n".length + 4;
  // The anchored insert counts characters without the two paragraph
  // breaks; the marker's story offset counts them.
  const float = (
    await apply(client, {
      op: "insertAnchoredFrame",
      args: {
        storyId,
        offset: marker - 2,
        width: 50,
        height: 30,
        paragraph: 2,
      },
    } as Mutation)
  ).createdId!;
  const at = `${float.kind}:${float.id}`;
  for (const [path, value] of [
    ["anchoredPosition", { type: "text", value: "Anchored" }],
    ["anchorPoint", { type: "text", value: "TopLeftAnchor" }],
    ["anchoredHorizontalReference", { type: "text", value: "ColumnEdge" }],
    ["anchoredHorizontalAlignment", { type: "text", value: "LeftAlign" }],
    ["anchoredVerticalReference", { type: "text", value: "LineBaseline" }],
    ["anchoredSpineRelative", { type: "bool", value: true }],
    ["anchoredXOffset", { type: "length", value: MM4 }],
    ["anchoredYOffset", { type: "length", value: -MM2 }],
  ] as const)
    await apply(client, {
      op: "set",
      args: { address: at, path, value },
    } as Mutation);
  return {
    storyId,
    float,
    pages,
    frames,
    marker,
    cut: LOREM.length * 9,
  };
};

describe("Direct Layout 18.02", () => {
  test("DL-18.02 — paragraph 3 reflowed onto a left page: the 4 mm offset mirrors, the −2 mm baseline offset holds and Go to anchor selects the same marker", async () => {
    covers("panel:paged.anchored");
    const h = (await mountPanel(AnchoredPanel, {
      id: "paged.anchored",
      scene: facingScene,
    })) as PanelHarness<FacingScene>;
    const { float, storyId, pages, cut } = h.scene;
    await h.select([float]);
    await until(h, () => marker(h) === "found");
    const where = async () => {
      const [g] = await h.client.elementGeometry([float]);
      const lines = (await h.client.lineEvidence({ story: storyId })).lines;
      const line = lines.find((l) => l.paragraph === 2)!;
      return { page: g!.pageId, bounds: g!.bounds, baseline: line.baseline };
    };
    // On page 3, a right-hand page: the float stands 4 mm outside the
    // column's right edge (364), its top 2 mm above the baseline.
    let at = await where();
    expect(at.page).toBe(pages[2]!);
    expect(Math.abs(at.bounds[3] - (364 + MM4))).toBeLessThan(0.05);
    expect(Math.abs(at.bounds[0] - (at.baseline - MM2))).toBeLessThan(0.05);

    // Reflow paragraph 3 onto page 2, a left-hand page.
    await h.mutate({
      op: "deleteRange",
      args: { storyId, start: 0, end: cut },
    } as Mutation);
    at = await where();
    expect(at.page).toBe(pages[1]!);
    // Mirrored: 4 mm outside the column's left edge (36).
    expect(Math.abs(at.bounds[1] - (36 - MM4))).toBeLessThan(0.05);
    // The −2 mm baseline offset holds.
    expect(Math.abs(at.bounds[0] - (at.baseline - MM2))).toBeLessThan(0.05);

    // Go to anchor: the text cursor at the same marker, moved back by
    // the text cut before it.
    await until(
      h,
      () =>
        h.root
          .querySelector("[data-anchor-where]")
          ?.textContent?.startsWith("Paragraph 3") ?? false,
    );
    const from = h.sent().length;
    await h.click(action(h, "anchored-go-to-anchor")!);
    const sel = h
      .sent("setSelection", from)
      .map((m) => (m.payload as { selection: unknown }).selection)
      .at(-1) as { storyId: string; start: number; end: number };
    expect(sel).toMatchObject({
      storyId,
      start: h.scene.marker - cut,
      end: h.scene.marker - cut,
    });
    expect(h.root.querySelector("[data-anchor-where]")!.textContent).toBe(
      "Paragraph 3 · after “The”",
    );
  });
});
