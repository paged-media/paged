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
// frame on a page, through `anchorFrame`. Each control: the exact `set` it
// sends, the model reading it back, the panel showing it. Not claimed:
// the engine places a custom position by the same offsets on a left page
// (no spine mirror) and has no op that releases an anchored frame.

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
    // The switch is kept for InDesign; the panel says this build does not
    // mirror the position on a left page.
    expect(
      h.root.querySelector("[data-anchored-spine-note]")!.textContent,
    ).toContain("same offsets on a left page");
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
