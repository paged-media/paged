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

// The Styles browser's object face (the brief's 16.04), headless over the
// real engine: a style applies to the eligible objects of the selection in
// one batch, a locked object is left out by name and can be found from
// its row, and each object's local values stay over the style's.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { ElementId, Mutation } from "@paged-media/client";

import { ObjectStylesPanel } from "../../src/panels/styles/object-styles-panel";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr, batch, bounds, len, set, text } from "./support/frames";

afterEach(() => unmountAll());

interface Scene {
  images: [ElementId, ElementId];
  locked: ElementId;
  fullBleed: string;
}

async function frame(
  client: Parameters<SceneBuilder<Scene>>[0]["client"],
  pageId: string,
  box: [number, number, number, number],
  name: string,
): Promise<ElementId> {
  const made = await apply(client, {
    op: "insertFrame",
    args: { pageId, bounds: box },
  } as Mutation);
  const id = made.createdId!;
  await apply(client, {
    op: "placeImage",
    args: { elementId: String(id.id), uri: "file:///fixtures/photo.png" },
  } as Mutation);
  await apply(client, {
    op: "set",
    args: { address: addr(id), path: "itemName", value: text(name) },
  } as Mutation);
  return id;
}

/** Two images, each cropped and stroked by hand, a locked logo, and a
 *  "Full bleed image" style with no stroke. */
const scene: SceneBuilder<Scene> = async ({ client, handle }) => {
  const pageId = handle.pageIds[0];
  const a = await frame(client, pageId, [72, 72, 200, 250], "Harbour");
  const b = await frame(client, pageId, [220, 72, 350, 250], "Quay");
  const locked = await frame(client, pageId, [400, 72, 450, 150], "Logo");
  for (const [id, crop] of [
    [a, 12],
    [b, 20],
  ] as const) {
    await apply(client, {
      op: "set",
      args: {
        address: addr(id),
        path: "frameFittingCrops",
        value: bounds([0, 0, 0, crop]),
      },
    } as Mutation);
    await apply(client, {
      op: "set",
      args: { address: addr(id), path: "frameStrokeWeight", value: len(3) },
    } as Mutation);
  }
  await apply(client, {
    op: "setElementProperty",
    args: {
      elementId: locked,
      path: "elementLocked",
      value: { type: "bool", value: true },
    },
  } as Mutation);
  await apply(client, {
    op: "createObjectStyle",
    args: { name: "Full bleed image" },
  } as Mutation);
  const styles = (await client.collection("objectStyles")) as Array<{
    selfId: string;
    name: string;
  }>;
  const fullBleed = styles.find((s) => s.name === "Full bleed image")!.selfId;
  await apply(client, {
    op: "set",
    args: {
      address: `style:object/${fullBleed}`,
      path: "frameStrokeWeight",
      value: len(0),
    },
  } as Mutation);
  return { images: [a, b], locked, fullBleed };
};

type H = PanelHarness<Scene>;

const PATHS = [
  "appliedObjectStyle",
  "frameFittingCrops",
  "frameStrokeWeight",
] as const;

async function read(h: H, id: ElementId) {
  const out: Record<string, unknown> = {};
  for (const p of PATHS) out[p] = await h.get(addr(id), p);
  return out;
}

describe("Styles browser: object styles", () => {
  test("DL-16.04 — two editable images and a locked frame: Full bleed image goes on the two in one batch, their crop and stroke overrides survive, the locked frame stays unchanged, and one undo restores both", async () => {
    covers("panel:paged.object-styles");
    const h = await mountPanel(ObjectStylesPanel, {
      id: "paged.object-styles",
      scene,
    });
    const { images, locked, fullBleed } = h.scene;
    const before = await Promise.all(images.map((id) => read(h, id)));
    const lockedBefore = await read(h, locked);
    await h.select([...images, locked]);
    await h.settle();

    // The eligible selection and the excluded row, by name.
    expect(
      h.root
        .querySelector("[data-object-style-targets]")
        ?.getAttribute("data-object-style-targets"),
    ).toBe("2");
    const excluded = h.root.querySelector<HTMLElement>(
      `[data-excluded-object="${addr(locked)}"]`,
    )!;
    expect(excluded.textContent).toContain("Logo");

    const mark = h.mark();
    await h.click(
      h.root.querySelector(`[data-apply-item="${CSS.escape(fullBleed)}"]`)!,
    );
    await h.settle();
    expect(h.mutations(mark)).toEqual([
      batch(
        ...images.map((id) =>
          set(addr(id), "appliedObjectStyle", text(fullBleed)),
        ),
      ),
    ] as never);
    for (const [i, id] of images.entries()) {
      const now = await read(h, id);
      expect(now.appliedObjectStyle).toEqual(text(fullBleed));
      // The overrides survive the style.
      expect(now.frameFittingCrops).toEqual(before[i]!.frameFittingCrops);
      expect(now.frameStrokeWeight).toEqual(len(3));
    }
    expect(await read(h, locked)).toEqual(lockedBefore);

    // One undo restores both editable frames.
    await h.act(() => h.client.undo());
    for (const [i, id] of images.entries())
      expect(await read(h, id)).toEqual(before[i]!);
    expect(await read(h, locked)).toEqual(lockedBefore);

    // The excluded row finds the locked frame.
    await h.click(
      h.root.querySelector(`[data-locate-object="${addr(locked)}"]`)!,
    );
    await h.settle();
    expect(h.paged.selection.elementSelection.map((id) => addr(id))).toEqual([
      addr(locked),
    ]);
  });
});
