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

// DIRECT LAYOUT 09.42 — region editing on the Live Paint bar: the action
// a click takes (fill, select, merge with the Shape Builder), the region
// stepped to and outlined before it is filled, the paint, and one region
// filled in one undo step without touching its neighbours.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  LIVE_PAINT_DEFAULT_FILL,
  LIVE_PAINT_PART,
  applyMakeLivePaintGroup,
  drawBundle,
  fillLivePaintFaces,
  livePaintArrangement,
  livePaintLinks,
  serializeLivePaintLibrary,
  setLivePaintFill,
} from "../../src";
import { F4_OVERLAP } from "../fixtures/corpus";
import { openHost } from "../headless/host";
import { settle, teardownPanels } from "../panels/harness";
import { mountBar } from "./bar-harness";

const T = "media.paged.draw.tool";
const ctx = (tool: string) => `paged.layout.tool:${T}.${tool}`;
const A = { kind: "polygon", id: "ua" } as ElementId;
const B = { kind: "polygon", id: "ub" } as ElementId;
const VERMILION = "Color/Vermilion";

describe("DL-09.42 — Region editing on the bar", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  async function scene() {
    await h.load(F4_OVERLAP.bytes());
    await h.host.parts.write(
      LIVE_PAINT_PART,
      serializeLivePaintLibrary({ v: 1, groups: [] }),
    );
    setLivePaintFill(LIVE_PAINT_DEFAULT_FILL);
    const swatch = await h.host.document.mutate({
      op: "createSwatch",
      args: {
        spec: {
          selfId: VERMILION,
          name: "Vermilion",
          space: "RGB",
          value: [233, 67, 47],
        },
      },
    } as never);
    expect(swatch.applied).toBe(true);
    await h.host.selection.set([A, B]);
    const group = (await applyMakeLivePaintGroup(h.host, { name: "Fold" }))!;
    await h.host.selection.set([A]);
    return group;
  }

  /** Every painted region: its face, fill element and paint. */
  async function regions(groupId: string) {
    const links = await livePaintLinks(h.host, groupId);
    const out: Record<string, { id: string; paint: unknown }> = {};
    for (const f of links.fills) {
      const table = (await h.host.document.elementProperties(f.id)) as {
        entries: { path: string; value: { value?: unknown } }[];
      };
      const paint = table.entries.find((e) => e.path === "frameFillColor");
      out[f.ref.face] = {
        id: String(f.id.id),
        paint: paint?.value.value ?? null,
      };
    }
    return out;
  }

  it("DL-09.42 — the action follows the tool: fill, select, and merge with the Shape Builder", async () => {
    await scene();
    const bucket = await mountBar(h, ctx("livePaintBucket"));
    expect(bucket.get('[data-bar-readout="region.action"]').textContent).toBe(
      "Fill face",
    );
    bucket.unmount();
    const select = await mountBar(h, ctx("livePaintSelect"));
    expect(select.get('[data-bar-readout="region.action"]').textContent).toBe(
      "Select face",
    );
    select.unmount();
    const builder = await mountBar(h, ctx("shapeBuilder"));
    expect(builder.get('[data-bar-readout="region.action"]').textContent).toBe(
      "Merge regions",
    );
  });

  it("DL-09.42 — select the third face, apply vermilion and undo once: no neighbour changes, the group stays editable", async () => {
    const group = await scene();
    const arrangement = (await livePaintArrangement(h.host, group, "spec"))!;
    expect(arrangement.faces.length).toBe(3);
    const [f1, f2, f3] = arrangement.faces.map((f) => f.id);
    // The neighbours carry paint already.
    await fillLivePaintFaces(h.host, group, [f1!, f2!], "Color/Black", "spec");
    const neighbours = await regions(group.id);
    expect(Object.keys(neighbours).sort()).toEqual([f1!, f2!].sort());

    const bar = await mountBar(h, ctx("livePaintBucket"));
    await settle();
    expect(bar.get('[data-bar-readout="region"]').textContent).toBe("– of 3");
    // Nothing is filled before a region is stepped to.
    expect(
      bar.get('[data-bar-action="region.fill"]').getAttribute("aria-disabled"),
    ).toBe("true");
    for (let i = 0; i < 3; i++) await bar.click('[data-bar-step="next"]');
    expect(bar.get('[data-bar-readout="region"]').textContent).toBe("3 of 3");
    // The region is outlined on the page before it is filled: the third
    // face's own outline.
    await settle();
    const outline = h
      .overlayLayers()
      .flatMap((l) => l.shapes)
      .find((sh) => "anchors" in sh && sh.close === true) as
      { anchors: { anchor: [number, number] }[] } | undefined;
    expect(outline?.anchors.map((a) => a.anchor)).toEqual(
      arrangement.faces[2]!.anchors.map((a) => [a.anchor[0], a.anchor[1]]),
    );

    bar.change('[data-draw-bar-field="region.paint"]', VERMILION);
    await bar.click('[data-bar-action="region.fill"]');
    await settle();
    const filled = await regions(group.id);
    expect(filled[f3!]?.paint).toBe(VERMILION);
    expect(filled[f1!]).toEqual(neighbours[f1!]!);
    expect(filled[f2!]).toEqual(neighbours[f2!]!);

    // One undo: the third region loses its fill, the neighbours keep theirs.
    await h.host.document.undo();
    await settle();
    const undone = await regions(group.id);
    expect(undone[f3!]).toBeUndefined();
    expect(undone[f1!]).toEqual(neighbours[f1!]!);
    expect(undone[f2!]).toEqual(neighbours[f2!]!);

    // The group is still editable: the bar still steps its regions and
    // fills one.
    expect(bar.get('[data-bar-readout="region"]').textContent).toMatch(/of 3$/);
    for (let i = 0; i < 3; i++) await bar.click('[data-bar-step="next"]');
    await bar.click('[data-bar-action="region.fill"]');
    await settle();
    expect((await regions(group.id))[f3!]?.paint).toBe(VERMILION);
  });

  it("DL-09.42 — selecting a region selects its fill and leaves the paint intact", async () => {
    const group = await scene();
    const arrangement = (await livePaintArrangement(h.host, group, "spec"))!;
    await fillLivePaintFaces(
      h.host,
      group,
      [arrangement.faces[0]!.id],
      "Color/Black",
      "spec",
    );
    const before = await regions(group.id);
    await h.host.selection.set([A]);
    const bar = await mountBar(h, ctx("livePaintSelect"));
    await settle();
    await bar.click('[data-bar-step="next"]');
    await bar.click('[data-bar-action="region.select"]');
    await settle();
    const fill = before[arrangement.faces[0]!.id]!;
    expect(h.host.selection.get().map((i) => String(i.id))).toEqual([fill.id]);
    expect(await regions(group.id)).toEqual(before);
  });
});
