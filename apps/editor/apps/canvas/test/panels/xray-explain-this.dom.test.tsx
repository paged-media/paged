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

// Explain this (the brief's 22.21) in X-Ray, over the real engine: a local
// value names the style value it overrides and offers it back on this
// occurrence alone ("Use 112 pt", one `clearProperty`, one undo step);
// Show style visits the style that sets it, and Back returns to the same
// text range and view.

import { afterEach, describe, expect, test } from "bun:test";
import type { Camera, Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { XRayPanel } from "../../src/panels/review/xray-panel";
import { STYLES_PANELS } from "../../src/panels/styles/contributions";
import {
  apply,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const STYLE = "ParagraphStyle/Feature title";

/** "Hello world" and "Second paragraph", both in Feature title (leading
 *  112 pt), each with its own local leading of 106 pt. */
const scene: SceneBuilder<TextScene> = async (ctx) => {
  const text = await textScene(ctx);
  const m = (mutation: unknown) => apply(ctx.client, mutation as Mutation);
  await m({
    op: "createParagraphStyle",
    args: { selfId: STYLE, name: "Feature title" },
  });
  await m({
    op: "set",
    args: {
      address: `style:paragraph/${STYLE}`,
      path: "characterLeading",
      value: { type: "length", value: 112 },
    },
  });
  for (const at of [0, 12])
    await m({
      op: "applyStyle",
      args: {
        storyId: text.storyId,
        start: at,
        end: at,
        style: STYLE,
        scope: "paragraph",
      },
    });
  for (const [start, end] of [
    [0, 11],
    [12, 28],
  ])
    await m({
      op: "set",
      args: {
        address: `storyRange:${text.storyId}@${start}..${end}`,
        path: "characterLeading",
        value: { type: "length", value: 106 },
      },
    });
  return text;
};

type H = PanelHarness<TextScene>;

const leadingRow = (h: H) =>
  h.root.querySelector<HTMLElement>('[data-xray-property="leading"]');
const leadingOf = async (h: H, start: number, end: number) =>
  h.get(`storyRange:${h.scene.storyId}@${start}..${end}`, "characterLeading");

describe("X-Ray: Explain this", () => {
  test("DL-22.21 — Inspect the local leading, visit Feature title and return. Restore 112 pt and verify only this occurrence changes. One undo restores 106 pt", async () => {
    covers("panel:paged.xray");
    const h = await mountPanel(XRayPanel, { id: "paged.xray", scene });
    h.registerPanel(STYLES_PANELS.styleOptions);
    await h.selectText(h.scene.storyId, 0, 11);
    await h.settle();

    // The local leading, its source first, and what it overrides.
    const row = leadingRow(h)!;
    expect(row.getAttribute("data-xray-value")).toBe("106 pt");
    expect(row.getAttribute("data-xray-source")).not.toMatch(/^style:/);
    expect(row.textContent).toContain("Feature title");
    const use = row.querySelector<HTMLElement>("[data-xray-use]")!;
    expect(use.textContent).toBe("Use 112 pt");

    // Visit Feature title: its options open on it, and where the jump
    // left is kept.
    const from = h.mark();
    const view: Camera = { ...h.paged.camera.peekCamera(), scale: 4 };
    await h.act(() => h.paged.camera.setCamera(view));
    await h.click(row.querySelector('[data-xray-show-style="Feature title"]')!);
    expect(h.dock().active).toBe(STYLES_PANELS.styleOptions.id);
    expect(h.root.querySelector("[data-xray-visited]")?.textContent).toBe(
      "Showing Feature title",
    );

    // Elsewhere meanwhile: another range, another view.
    await h.selectText(h.scene.storyId, 14, 20);
    await h.act(() =>
      h.paged.camera.setCamera({ ...view, scale: 1, tx: 40, ty: 90 }),
    );

    // Back: the same range and the same view; nothing was written.
    await h.click(h.root.querySelector("[data-xray-back]")!);
    expect(h.paged.contentSelection.contentSelection).toMatchObject({
      storyId: h.scene.storyId,
      start: 0,
      end: 11,
    });
    const camera = h.paged.camera.peekCamera();
    expect([camera.scale, camera.tx, camera.ty]).toEqual([
      view.scale,
      view.tx,
      view.ty,
    ]);
    expect(h.root.querySelector("[data-xray-back]")).toBeNull();
    expect(h.mutations(from)).toEqual([]);

    // Use 112 pt: one write, on this occurrence only.
    const before = h.mark();
    await h.click(leadingRow(h)!.querySelector("[data-xray-use]")!);
    expect(h.mutations(before)).toEqual([
      {
        op: "clearProperty",
        args: {
          address: `storyRange:${h.scene.storyId}@0..11`,
          path: "characterLeading",
        },
      } as Mutation,
    ]);
    expect(await leadingOf(h, 0, 11)).toEqual({ type: "length", value: 112 });
    expect(await leadingOf(h, 12, 28)).toEqual({ type: "length", value: 106 });
    expect(leadingRow(h)!.getAttribute("data-xray-source")).toBe(
      "style:Feature title",
    );

    // One undo: 106 pt again.
    await h.act(() => h.client.undo());
    expect(await leadingOf(h, 0, 11)).toEqual({ type: "length", value: 106 });
    expect(await leadingOf(h, 12, 28)).toEqual({ type: "length", value: 106 });
  });
});
