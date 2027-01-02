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

// paged.draw's tools, driven event by event through the gesture DSL —
// the B-13 residual ("gesture REPLAY") closed: the real bundle is
// activated through the real host adapter over the test kit's recording
// fake editor, each tool is mounted BY ID from the registry the bundle
// filled, and the assertions read what it published (overlay previews)
// and what it sent (mutations).

import { describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import {
  loadBundle,
  mapBacking,
  silentConsole as silent,
  type NotifySink,
} from "@paged-media/plugin-sdk";
import {
  commitsSince,
  createFakeEditor,
  expectNoCommit,
  flattenMutation,
  gestures,
  type FakeEditorOptions,
} from "@paged-media/test-kit";

import { drawBundle } from "../src";
import { isOlderDrawConversion } from "./older-conversion";
import { recipesReply } from "./recipe-records";

const PATH = { kind: "polygon", id: "p1" } as ElementId;
const SQUARE = {
  id: PATH,
  pageId: "page-1",
  anchors: [
    [100, 100],
    [300, 100],
    [300, 300],
    [100, 300],
  ].map((p) => ({ anchor: p, left: p, right: p })),
  subpathStarts: [0],
  subpathOpen: [false],
  itemTransform: null,
};

function drawHarness(options: FakeEditorOptions = {}, notifySink?: NotifySink) {
  const fake = createFakeEditor({
    selection: [PATH],
    hitTest: () => PATH,
    pathAnchors: (id) => (id.id === "p1" ? (SQUARE as never) : null),
    geometry: (id) =>
      id.id === "p1"
        ? {
            id,
            pageId: "page-1",
            bounds: [100, 100, 300, 300],
            itemTransform: null,
          }
        : null,
    reply: recipesReply(),
    ...options,
  });
  loadBundle(() => fake.editor, drawBundle, {
    console: silent,
    storage: mapBacking(),
    ...(notifySink && { notifySink }),
  });
  return { fake, g: gestures(fake) };
}

/** What was sent, without the conversion of older documents on open. */
const sentBy = (fake: ReturnType<typeof createFakeEditor>) => () =>
  fake.mutations().filter((m) => !isOlderDrawConversion(m));

describe("paged.draw tools through the gesture DSL", () => {
  it("Add Anchor: a click on a segment of the path inserts ONE anchor there (one batch) @level:gesture", async () => {
    const { fake, g } = drawHarness();
    const sent = sentBy(fake);
    await g.tool("addAnchor").click([200, 100]).settle();
    expect(sent()).toHaveLength(1);
    const leaf = flattenMutation(sent()[0]!).find(
      (m) => m.op === "pathPointInsert",
    );
    expect(leaf).toMatchObject({
      op: "pathPointInsert",
      args: { elementId: PATH, index: 1 },
    });
  });

  it("Delete Anchor: a click on an anchor removes it; a click far from every anchor sends nothing @level:gesture", async () => {
    const { fake, g } = drawHarness();
    const sent = sentBy(fake);
    await g.tool("deleteAnchor").click([500, 500]).settle();
    expect(sent()).toEqual([]);
    await g.click([300, 301]).settle();
    expect(sent()).toEqual([
      { op: "pathPointRemove", args: { elementId: PATH, index: 2 } },
    ]);
  });

  it("DL-10.07 — before the click Add shows the point it would make, hollow; Delete the one it would take, filled and named; away from the path neither shows one @level:gesture", async () => {
    const { fake, g } = drawHarness();
    const sent = sentBy(fake);
    const shown = () => {
      const p = fake.currentPreview();
      return p === null ? [] : [p].flat();
    };
    await g.tool("addAnchor").move([200, 101]).settle();
    expect(shown()).toEqual([
      {
        kind: "handle",
        pageId: "page-1",
        x: 200,
        y: 100,
        shape: "round",
        sizePx: 10,
      },
    ]);
    await g.move([200, 500]).settle();
    expect(shown()).toEqual([]);
    await g.tool("deleteAnchor").move([301, 301]).settle();
    expect(shown()).toMatchObject([
      { kind: "handle", x: 300, y: 300, active: true },
      { kind: "text", text: "Delete point" },
    ]);
    await g.tool("convertAnchor").settle();
    expect(shown()).toEqual([]);
    expect(sent()).toEqual([]);
  });

  it("the pick radius is screen-constant: 10 pt off an anchor removes it at 25% zoom, not at 100% @level:gesture", async () => {
    for (const [zoom, n] of [
      [0.25, 1],
      [1, 0],
    ] as const) {
      const { fake, g } = drawHarness({ zoom });
      const sent = sentBy(fake);
      await g.tool("deleteAnchor").click([310, 310]).settle();
      expect(sent()).toHaveLength(n);
    }
  });

  it("Curvature: a save takes the path in progress in; one that is refused is drawn on and goes in with the next @level:gesture", async () => {
    let refuses = true;
    const { fake, g } = drawHarness({
      refuse: () => (refuses ? "the layer is locked" : null),
    });
    const curvature = fake
      .tools()
      .find((t) => t.id === "media.paged.draw.tool.curvature")!.gesture!();
    await g
      .tool(() => curvature)
      .click([400, 100])
      .click([450, 200])
      .settle();
    expect(curvature.busy!()).toBe(true);
    await expect(curvature.finish!()).rejects.toThrow();
    expect(curvature.busy!()).toBe(true);
    refuses = false;
    await g.click([500, 100]).settle();
    const mark = fake.mark();
    await curvature.finish!();
    expect(commitsSince(fake, mark).applied).toHaveLength(1);
    expect(curvature.busy!()).toBe(false);
  });

  it("Curvature: another tool finishes the path in progress, as it does the Pen's @level:gesture", async () => {
    const { fake, g } = drawHarness();
    await g.tool("curvature").click([400, 100]).click([450, 200]).settle();
    const mark = fake.mark();
    await g.tool("addAnchor").settle();
    expect(commitsSince(fake, mark).applied).toHaveLength(1);
  });

  it("Curvature: a path that is refused when the tool is put down is said and leaves no preview @level:gesture", async () => {
    const told: { action: string; reason?: string }[] = [];
    const { fake, g } = drawHarness(
      { refuse: () => "the layer is locked" },
      { notify: (_bundle, n) => void told.push(n) },
    );
    await g.tool("curvature").click([400, 100]).click([450, 200]).settle();
    expect(fake.currentPreview()).not.toBeNull();
    await g.tool("addAnchor").settle();
    expect(fake.currentPreview()).toBeNull();
    expect(told).toMatchObject([{ action: "draw the path" }]);
  });

  it("Curvature: a save leaves a first point where it is @level:gesture", async () => {
    const { fake, g } = drawHarness();
    const curvature = fake
      .tools()
      .find((t) => t.id === "media.paged.draw.tool.curvature")!.gesture!();
    await g
      .tool(() => curvature)
      .click([400, 100])
      .settle();
    const mark = fake.mark();
    await curvature.finish!();
    expect(commitsSince(fake, mark).applied).toHaveLength(0);
    await g.click([450, 200]).settle();
    await curvature.finish!();
    expect(commitsSince(fake, mark).applied).toHaveLength(1);
  });

  const warn = console.warn;
  for (const id of [
    "addAnchor",
    "deleteAnchor",
    "convertAnchor",
    "curvature",
    "shapeBuilder",
    "paintbrush",
    "blobBrush",
    "eraserBrush",
    "width",
    "lassoSelect",
    "livePaintBucket",
    "livePaintSelect",
    "typeOnPath",
    "repeat",
    "knife",
  ]) {
    it(`media.paged.draw.tool.${id}: the gesture battery (≤ 1 commit a gesture; Escape commits nothing; no throw) @level:gesture`, async () => {
      const { fake, g } = drawHarness();
      console.warn = () => {};
      try {
        await g.tool(`media.paged.draw.tool.${id}`).settle();
        let mark = fake.mark();
        await g
          .drag({ from: [120, 120], to: [280, 260] })
          .key("Enter")
          .settle();
        const one = commitsSince(fake, mark);
        expect(one.applied.length + one.committed.length).toBeLessThanOrEqual(
          1,
        );
        mark = fake.mark();
        await g
          .drag({ from: [150, 150], to: [250, 250], release: false })
          .settle()
          .cancel()
          .up()
          .settle();
        expectNoCommit(fake, mark, `${id} cancelled`);
        await g
          .click([200, 100])
          .settle()
          .dblclick([200, 300])
          .settle()
          .key("Escape")
          .settle();
      } finally {
        console.warn = warn;
      }
    });
  }
});
