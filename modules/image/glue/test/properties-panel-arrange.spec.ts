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

// Direct Layout 25.02, the bundle's half of the Image properties panel: the
// schema says what to arrange (a header, changed-first sections, a Changed
// and an All properties view, a search) and the bundle PUBLISHES what the
// arrangement reads, off a real scene in the SDK's headless host: an
// adjustment layer "Red balance" (its reds range moved, a mask attached)
// and a smart object. The editor's renderer draws it (its own tests).

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { BundleHost, PagedBundle } from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  silentConsole as silent,
  type HeadlessHost,
} from "@paged-media/plugin-sdk";

import { bootEngine, type ImageEngine } from "../src/engine";
import { imageBundle } from "../src/index";
import {
  ADJUSTMENT_SECTIONS,
  BIND,
  SECTION_BIND,
  adjustmentSections,
  imagePropertiesPanel,
} from "../src/panels/properties-panel";
import { minimalIdml } from "./fixtures/minimal-idml";

const ENGINE_ANCHOR = fileURLToPath(new URL(".", import.meta.url));
const HERE = dirname(fileURLToPath(import.meta.url));
const built = existsSync(join(HERE, "..", "wasm", "image_js_bg.wasm"));
const lane = built ? describe : describe.skip;

const P = "plugin:media.paged.image";
const FRAME = "urect";
const value = (v: unknown) => ({ kind: "value", value: v });

let engine: ImageEngine;
beforeAll(async () => {
  if (built) engine = await bootEngine();
});
let live: HeadlessHost | null = null;
afterEach(() => {
  live?.dispose();
  live = null;
});

/** Settle the publishers (their reads are engine round trips). */
const settle = async (ms = 50) => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, ms));
};

/** The scene: a grey image in `urect`; a smart object (layer 1, the
 *  background converted) and the adjustment layer "Red balance" (layer 2:
 *  reds hue +8, saturation +0.12, lightness −0.04, a mask). */
async function scene() {
  const h = (live = await createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: silent,
  }));
  await h.load(minimalIdml());
  let host: BundleHost | null = null;
  h.loadBundle({
    ...imageBundle,
    activate: (bh: BundleHost) => {
      host = bh;
      return imageBundle.activate(bh);
    },
  } as PagedBundle);
  const px = new Uint8Array(4 * 4 * 4).fill(128);
  await h.host.document.mutate({
    op: "replaceImageBytes",
    args: {
      elementId: FRAME,
      bytes: Array.from(engine.encode(px, 4, 4, "png")),
    },
  } as never);
  const image = `${P}/image/${FRAME}`;
  const smart = `${P}/layer/${FRAME}/1`;
  await h.objects.invoke("media.paged.image.command.convertLayerToSmart", {
    layer: smart,
  });
  await h.objects.batch([
    {
      op: "create",
      kind: `${P}/adjustment`,
      within: image,
      props: {
        "hueSaturation.ranges[0][0]": 8,
        "hueSaturation.ranges[0][1]": 0.12,
        "hueSaturation.ranges[0][2]": -0.04,
      },
    },
  ]);
  const red = `${P}/layer/${FRAME}/2`;
  await h.objects.set(red, "name", "Red balance");
  await h.objects.invoke("media.paged.image.command.addLayerMaskHideAll", {
    layer: red,
  });
  await h.host.selection.set([{ kind: "rectangle", id: FRAME } as never]);
  await settle();
  return { h, host: host! as BundleHost, red, smart };
}

describe("DL-25.02 — Image properties: changed first, the layer named, a layer change ends the previous layer's rows", () => {
  it("DL-25.02 — the schema carries the header, the Changed / All properties views, the search and one hue/saturation section", () => {
    const schema = imagePropertiesPanel();
    expect(schema.header).toEqual({
      title: { bind: BIND.headerTitle },
      detail: { bind: BIND.headerDetail },
      visible: { bind: BIND.hasLayer },
    });
    expect(schema.arrange).toEqual({
      changedFirst: true,
      views: { changed: "Changed", all: "All properties" },
      search: { placeholder: "Find a layer property" },
    });
    const adjustments = schema.sections.filter((s) =>
      s.id?.startsWith("adjustment."),
    );
    expect(adjustments.map((s) => s.id)).toEqual(
      ADJUSTMENT_SECTIONS.map((s) => `adjustment.${s.id}`),
    );
    // The master settings and the six hue ranges: one section.
    const hue = adjustments.find((s) => s.id === "adjustment.hueSaturation")!;
    expect(hue.title).toBe("Hue/saturation");
    const paths = hue.rows.map((r) => (r as { path?: string }).path);
    expect(paths).toContain("hueSaturation.master[0]");
    expect(paths).toContain("hueSaturation.ranges[0][1]");
    expect(hue).toMatchObject({
      changed: { bind: SECTION_BIND.changed("hueSaturation") },
      active: { bind: SECTION_BIND.active("hueSaturation") },
      detail: { bind: SECTION_BIND.detail("hueSaturation") },
    });
    // The layer list, the mask and the smart object keep their place.
    expect(
      schema.sections
        .filter((s) => !s.id)
        .every((s) => s.changed === undefined && s.active === undefined),
    ).toBe(true);
  });

  it("DL-25.02 — a section is changed when one of its values is off its default; the kind's own section is the active one", () => {
    const v = (x: unknown) => ({ kind: "value", value: x });
    const moved = adjustmentSections(
      { "hueSaturation.ranges[0][1]": v(0.12), "exposure.ev": v(0) },
      "hueSaturation",
    );
    expect([...moved.changed]).toEqual(["hueSaturation"]);
    expect(moved.active).toBe("hueSaturation");
    // A stored chain names no kind: the first changed section leads.
    const chain = adjustmentSections(
      { "exposure.ev": v(0.5), "curves.composite": v([0, 255]) },
      "chain",
    );
    expect([...chain.changed]).toEqual(["tone", "curves"]);
    expect(chain.active).toBe("tone");
    // …unless the one active before is still changed.
    expect(
      adjustmentSections(
        { "exposure.ev": v(0.5), "curves.composite": v([0, 255]) },
        "chain",
        "curves",
      ).active,
    ).toBe("curves");
    expect(adjustmentSections({}, null)).toEqual({
      changed: new Set(),
      active: null,
    });
  });

  lane("on a real scene", () => {
    it("DL-25.02 — switch from Red balance to the smart object and back: each shows its own settings, Red balance keeps its values", async () => {
      const { h, host, red, smart } = await scene();
      const get = (name: string) => host.bindings.get(name);
      const rows = get(BIND.layers) as Array<{ selfId: string; name: string }>;
      expect(rows.map((r) => r.name)).toContain("Red balance");

      host.bindings.publish(BIND.layer, red);
      await settle();
      const A = `${P}/adjustment/${FRAME}/2`;
      expect(get(BIND.headerTitle)).toBe("Red balance");
      expect(get(BIND.headerDetail)).toBe("Adjustment layer · mask attached");
      expect(get(BIND.adjustment)).toBe(A);
      expect(get(BIND.mask)).toBe(`${P}/mask/${FRAME}/2`);
      expect(get(BIND.isSmart)).toBe(false);
      expect(get(SECTION_BIND.changed("hueSaturation"))).toBe(true);
      expect(get(SECTION_BIND.active("hueSaturation"))).toBe(true);
      expect(get(SECTION_BIND.detail("hueSaturation"))).toBe("Red balance");
      expect(get(SECTION_BIND.changed("tone"))).toBe(false);
      expect(get(SECTION_BIND.active("tone"))).toBe(false);
      expect(get(SECTION_BIND.detail("tone"))).toBeUndefined();

      // The pick moves: at that moment nothing addresses Red balance's
      // adjustment or mask any more (the previous layer's rows end).
      host.bindings.publish(BIND.layer, smart);
      expect(get(BIND.adjustment)).toBeUndefined();
      expect(get(BIND.mask)).toBeUndefined();
      expect(get(BIND.isAdjustment)).toBe(false);
      expect(get(SECTION_BIND.active("hueSaturation"))).toBe(false);
      await settle();
      expect(get(BIND.headerDetail)).toBe("Smart object");
      expect(get(BIND.smartObject)).toBe(`${P}/smartObject/${FRAME}/1`);
      expect(get(BIND.isSmart)).toBe(true);
      expect(get(BIND.adjustment)).toBeUndefined();
      expect(get(SECTION_BIND.changed("hueSaturation"))).toBe(false);
      expect(await h.objects.get(smart, "kind")).toEqual(value("smart"));

      host.bindings.publish(BIND.layer, red);
      await settle();
      expect(get(BIND.adjustment)).toBe(A);
      expect(get(SECTION_BIND.active("hueSaturation"))).toBe(true);
      expect(await h.objects.get(A, "hueSaturation.ranges[0][0]")).toEqual(
        value(8),
      );
      const sat = (await h.objects.get(A, "hueSaturation.ranges[0][1]")) as {
        value: number;
      };
      expect(sat.value).toBeCloseTo(0.12, 5);
    });

    it("DL-25.02 — an edit that moves Tone off its defaults makes Tone a changed section, and the header follows a rename", async () => {
      const { host, red } = await scene();
      host.bindings.publish(BIND.layer, red);
      await settle();
      const A = host.bindings.get(BIND.adjustment) as string;
      expect(await host.objects.set(A, "exposure.ev", 0.5)).toMatchObject({
        applied: true,
      });
      await host.objects.set(red, "name", "Red and tone");
      await settle();
      expect(host.bindings.get(SECTION_BIND.changed("tone"))).toBe(true);
      expect(host.bindings.get(SECTION_BIND.active("hueSaturation"))).toBe(
        true,
      );
      expect(host.bindings.get(BIND.headerTitle)).toBe("Red and tone");
      expect(host.bindings.get(SECTION_BIND.detail("hueSaturation"))).toBe(
        "Red and tone",
      );
    });
  });
});
