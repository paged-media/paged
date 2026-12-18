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

// Direct Layout 11.22, the inspector's part: a picture's source facts
// (its size in pixels, its resolution, its colour space) are readouts, not
// fields, and a locked frame says whose lock it is. The study's acceptance
// (a master's item in a restricted embed, the route to the master) needs
// a master's items on a page to be selectable, which they are not yet.

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { PropertiesPanel } from "../../src/panels/inspector/properties-panel";
import { lockWords } from "../../src/panels/inspector/source-facts-section";
import {
  apply,
  richScene,
  type RichScene,
  type SceneBuilder,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

// A 24 × 36 px RGB picture, embedded in the document as a data URI.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAkCAIAAAAcrW15AAAAJklEQVR42mM4oaFBFcQwatCoQaMGjRo0atCoQaMGjRo0atBIMQgAxJ+xLn2WyvAAAAAASUVORK5CYII=";

const pictureScene: SceneBuilder<RichScene> = async (ctx) => {
  const scene = await richScene(ctx);
  await apply(ctx.client, {
    op: "placeImage",
    args: { elementId: String(scene.rect.id), uri: PNG },
  } as Mutation);
  return scene;
};

type H = PanelHarness<RichScene>;

const mount = () =>
  mountPanel(PropertiesPanel, {
    id: "paged.properties",
    scene: pictureScene,
  }) as Promise<H>;

const facts = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-source-facts]");
const fact = (h: H, id: string) =>
  facts(h)?.querySelector(`[data-source-fact="${id}"] dd`)?.textContent ?? null;

const set = (address: string, path: string, value: unknown) =>
  ({ op: "set", args: { address, path, value } }) as unknown as Mutation;

describe("Source facts (Direct Layout 11.22)", () => {
  test("a placed picture's size in pixels, resolution and colour space are readouts, not fields", async () => {
    covers("panel:paged.properties");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.settle();
    expect(facts(h)).not.toBeNull();
    expect(fact(h, "size")).toBe("24 × 36 px");
    expect(fact(h, "effective")).toMatch(/^\d+ ppi$|^Unavailable$/);
    expect(fact(h, "colorSpace")).not.toBeNull();
    // Nothing to type into: the facts are what the source is.
    expect(facts(h)!.querySelectorAll("input, select, textarea")).toHaveLength(
      0,
    );
  });

  test("a locked frame says whose lock it is: its own, then its layer's", async () => {
    covers("panel:paged.properties");
    const h = await mount();
    const rect = `rectangle:${String(h.scene.rect.id)}`;
    await h.mutate(set(rect, "elementLocked", { type: "bool", value: true }));
    await h.select([h.scene.rect]);
    await h.settle();
    const lock = () =>
      facts(h)?.querySelector("[data-source-lock]")?.textContent ?? null;
    expect(lock()).toBe("Frame position locked · Locked");
    await h.mutate(set(rect, "elementLocked", { type: "bool", value: false }));
    await h.mutate(
      set(rect, "itemLayer", { type: "text", value: h.scene.layer }),
    );
    await h.mutate(
      set(`layer:${h.scene.layer}`, "layerLocked", {
        type: "bool",
        value: true,
      }),
    );
    await h.settle();
    expect(lock()).toBe("Frame position locked · On the locked layer Artwork");
    // No route to a master: this frame is not a master's.
    expect(h.root.querySelector("[data-show-master]")).toBeNull();
  });

  test("a master's item reads as inherited from its master", () => {
    const t = (k: string, p?: Record<string, string | number>) =>
      k.endsWith("byMaster") ? `Inherited from ${String(p?.master)}` : k;
    expect(
      lockWords({ kind: "master", id: "um", name: "A-Master" } as never, t),
    ).toBe("Inherited from A-Master");
  });
});
