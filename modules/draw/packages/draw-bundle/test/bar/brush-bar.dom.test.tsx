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

// DIRECT LAYOUT 09.40 and 09.41 — the brushes' and the Width tool's bar.
//
//   · 09.40: a Live stroke drawn, then the nib changed on the bar (a
//     preset, the angle): the stroke already drawn stays a live,
//     adjustable stroke and nothing is written to the document; an edited
//     nib reads "(edited)" until Save preset keeps it; the Ink chosen is
//     the next stroke's.
//   · 09.41: the result says what outlining costs; a drag past the 8 pt
//     peak previews and writes 8 pt and no more; one undo takes back the
//     width change alone.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { ElementId, Mutation } from "@paged-media/plugin-api";
import {
  inMemoryToolSettings,
  type HeadlessHost,
} from "@paged-media/plugin-sdk";
import { gestures } from "@paged-media/test-kit";

import { drawBundle } from "../../src";
import { SAVED_BRUSH_PRESETS_KEY } from "../../src/bar/brush-bar";
import { openEl, unitRig } from "../commands/unit-kit";
import { openHost } from "../headless/host";
import {
  drive,
  emptyDocument,
  settle,
  teardownPanels,
} from "../panels/harness";
import { fakeBar, mountBar } from "./bar-harness";

const POLY = { kind: "polygon", id: "upoly" } as ElementId;
const T = "media.paged.draw.tool";
const ctx = (tool: string) => `paged.layout.tool:${T}.${tool}`;

const flat = (ms: readonly Mutation[]): Mutation[] =>
  ms.flatMap((m) =>
    m.op === "batch" ? flat((m.args as { ops: Mutation[] }).ops) : [m],
  );

describe("DL-09.40 — Vector brush: the preset is the tool's, the stroke stays as drawn", () => {
  afterEach(() => teardownPanels(undefined));

  it("DL-09.40 — draw a Live stroke, then change the nib on the bar: the stroke stays live and untouched; an edited preset is local until saved", async () => {
    const settings = inMemoryToolSettings();
    const r = unitRig([], { toolSettings: settings });
    const of = (tool: string) => settings.get(tool);
    const g = gestures(r.fake);
    await g.tool(`${T}.paintbrush`).settle();
    settings.set(`${T}.paintbrush`, "result", "live");
    const bar = await mountBar(fakeBar(r), ctx("paintbrush"));
    // The default nib (6 pt, 45°, 30 %, 2 px) is no preset.
    expect(bar.text()).toContain("Stays adjustable");

    // A live stroke: the centreline, stroked, its widths a profile.
    r.reset();
    await g.drag({ from: [100, 100], to: [300, 160], steps: 8 }).settle();
    const drawn = flat(r.leaves());
    expect(drawn.map((m) => m.op)).toContain("insertPath");
    expect(
      drawn.some(
        (m) =>
          m.op === "setElementProperty" &&
          (m.args as { path?: string }).path === "frameEffectStack",
      ),
    ).toBe(true);
    expect(drawn.map((m) => m.op)).not.toContain("outlineStrokeVariable");
    const steps = r.steps();
    expect(steps).toBe(1);

    // Choose a preset on the bar, then turn the nib's angle: the tool's
    // options change, the document does not.
    r.reset();
    bar.change('[data-draw-bar-field="brush.preset"]', "ink");
    await settle();
    expect(of(`${T}.paintbrush`)).toMatchObject({
      size: 6,
      angle: 25,
      roundness: 45,
      fidelity: 2,
    });
    expect(bar.value('[data-draw-bar-field="brush.preset"]')).toBe("ink");
    await drive(() => settings.set(`${T}.paintbrush`, "angle", 40));
    bar.change('[data-draw-bar-field="brush.ink"]', "");
    await settle();
    expect(r.leaves()).toHaveLength(0);
    expect(r.steps()).toBe(0);
    // The edit is this tool's: the chooser says so, the presets are as
    // they were until it is saved.
    expect(
      bar
        .get('[data-draw-bar-field="brush.preset"]')
        .hasAttribute("data-edited"),
    ).toBe(true);
    expect(bar.text()).toContain("Ink nib (edited)");
    expect(r.host.storage.get(SAVED_BRUSH_PRESETS_KEY)).toBeUndefined();
    await bar.click('[data-bar-action="brush.savePreset"]');
    const saved = r.host.storage.get<
      { name: string; values: { angle: number } }[]
    >(SAVED_BRUSH_PRESETS_KEY);
    expect(saved).toHaveLength(1);
    expect(saved![0]!.values.angle).toBe(40);
    expect(bar.text()).toContain("Brush 1");
    expect(r.leaves()).toHaveLength(0);
  });

  it("DL-09.40 — the Ink chosen on the bar is the next stroke's paint", async () => {
    const settings = inMemoryToolSettings();
    const r = unitRig([], {
      toolSettings: settings,
      collections: {
        swatches: [{ selfId: "Color/Vermilion", name: "Vermilion" }],
      },
    });
    const g = gestures(r.fake);
    await g.tool(`${T}.paintbrush`).settle();
    settings.set(`${T}.paintbrush`, "result", "live");
    const bar = await mountBar(fakeBar(r), ctx("paintbrush"));
    await settle();
    bar.change('[data-draw-bar-field="brush.ink"]', "Color/Vermilion");
    await settle();
    r.reset();
    await g.drag({ from: [100, 100], to: [300, 160], steps: 8 }).settle();
    const defaults = flat(r.leaves()).find(
      (m) => m.op === "setDocumentDefaults",
    ) as { args: { strokeColor?: string } };
    expect(defaults.args.strokeColor).toBe("Color/Vermilion");
  });
});

describe("DL-09.41 — Variable width: the peak holds, outlining is said first", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    await h.load(emptyDocument());
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  it("DL-09.41 — the result says whether width points stay adjustable, and warns that outlining ends them", async () => {
    const bar = await mountBar(h, ctx("width"));
    const note = '[data-bar-readout="width.result"]';
    expect(bar.get(note).textContent).toBe("Width points stay adjustable");
    expect(bar.get(note).getAttribute("data-tone")).toBeNull();
    await drive(() => h.toolSettings.set(`${T}.width`, "mode", "outline"));
    expect(bar.get(note).textContent).toBe("Outlining ends live width editing");
    expect(bar.get(note).getAttribute("data-tone")).toBe("warn");
    expect(bar.get(note).getAttribute("title")).toContain(
      "can no longer be edited",
    );
  });

  it("DL-09.41 — a drag beyond the 8 pt peak previews and applies 8 pt; one undo removes the width change only", async () => {
    // A 2 pt stroke: the 8 pt peak is a width factor of 4.
    const settings = inMemoryToolSettings();
    const r = unitRig(
      [
        openEl("upoly", [
          [100, 500],
          [250, 650],
          [400, 500],
        ]),
      ],
      { selection: [POLY], toolSettings: settings },
    );
    settings.set(`${T}.width`, "maxWidth", 8);
    const g = gestures(r.fake);
    await g.tool(`${T}.width`).settle();
    r.reset();
    const before = r.picture();
    await g.down([250, 650]).settle().move([250, 700]).settle();
    await g.move([250, 780]).settle();
    // The preview's band: no point further than 4 pt (half of 8) from the
    // centreline, and the band reaches it.
    const preview = r.fake.currentPreview() as unknown as {
      points: [number, number][];
    };
    const centre = (p: [number, number]) => {
      const seg = (a: number[], b: number[]) => {
        const [ax, ay] = a as [number, number];
        const [bx, by] = b as [number, number];
        const t = Math.max(
          0,
          Math.min(
            1,
            ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) /
              ((bx - ax) ** 2 + (by - ay) ** 2),
          ),
        );
        return Math.hypot(
          p[0] - (ax + t * (bx - ax)),
          p[1] - (ay + t * (by - ay)),
        );
      };
      return Math.min(seg([100, 500], [250, 650]), seg([250, 650], [400, 500]));
    };
    const reach = Math.max(...preview.points.map(centre));
    expect(reach).toBeLessThanOrEqual(4 + 1e-6);
    expect(reach).toBeGreaterThan(3.9);
    await g.up([250, 780]).settle();
    // Applied: the profile peaks at factor 4 (8 pt on the 2 pt stroke).
    const written = r.leaves();
    expect(written).toHaveLength(1);
    const entry = (
      written[0]!.args as {
        path: string;
        value: { value: { entries: { widthPoints: [number, number][] }[] } };
      }
    ).value.value.entries[0]!;
    expect(Math.max(...entry.widthPoints.map((p) => p[1]))).toBeCloseTo(4, 6);
    expect(r.steps()).toBe(1);
    // One undo: the width change goes, the path is as it was.
    await r.undo();
    expect(r.steps()).toBe(0);
    expect(r.picture()).toEqual(before);
  });
});
