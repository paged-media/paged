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

// DIRECT LAYOUT 10.11 — the Repeat tool shows the target it works on
// before it does anything: with a selection that holds no repeat, the bar
// says what to select and where a repeat is made, and a drag writes
// nothing. On an existing repeat, a handle drag is ONE undo step: one
// undo brings back the instances the drag dropped and the spacing it
// changed, the recipe's parameters with the artwork.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  applyMakeRepeat,
  createRepeatHandler,
  drawBundle,
  repeatLinks,
} from "../../src";
import { packageWithSpread } from "../fixtures/build-idml";
import { openHost } from "../headless/host";
import { settle, teardownPanels } from "../panels/harness";
import { PAGE_ID, squareItem } from "../panels/panel-document";
import { pointerAt } from "../perf/pointer-stream";
import { mountBar } from "./bar-harness";

const CTX = "paged.layout.tool:media.paged.draw.tool.repeat";
const FLAT = { kind: "rectangle", id: "uflat" } as ElementId;
const SOURCE = { kind: "polygon", id: "usrc" } as ElementId;
const ADDRESS = "plugin:media.paged.draw/repeat/rep-1";

// A plain rectangle low on the page, and a 60 pt square at (100, 100)
// for the grid (a US Letter page, 612 × 792).
const DOC = () =>
  packageWithSpread(
    `<Rectangle Self="uflat" GeometricBounds="600 100 660 300" ItemTransform="1 0 0 1 0 0" FillColor="Color/Black"/>` +
      squareItem("usrc", 100, 100, 60),
  );

/** Wait until `probe` holds (the engine answers in tasks). */
async function until(probe: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 400; i++) {
    if (await probe()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe("DL-10.11 — Draw · Repeat and space: the target before the tool, one undo for a handle drag", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    await h.load(DOC());
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  /** Every document change from now on. */
  const changes = () => {
    const seen: string[] = [];
    const sub = h.host.document.onDidChange((e) => seen.push(e.kind));
    return { seen, stop: () => sub.dispose() };
  };

  /** One drag of the Repeat tool from `from` to `to`, released. */
  async function drag(from: [number, number], to: [number, number]) {
    const tool = createRepeatHandler(h.host);
    tool.onActivate(undefined as never);
    tool.onPointerDown(pointerAt(PAGE_ID, from));
    await settle();
    for (let i = 1; i <= 8; i++)
      tool.onPointerMove(
        pointerAt(PAGE_ID, [
          from[0] + ((to[0] - from[0]) * i) / 8,
          from[1] + ((to[1] - from[1]) * i) / 8,
        ]),
      );
    tool.onPointerUp({ ...pointerAt(PAGE_ID, to), maxDelta: 40 });
    await settle();
    tool.onDeactivate("switch");
  }

  it("DL-10.11 — with a flat rectangle selected, the Repeat tool's bar says what to select and where a repeat is made, and a drag on the page writes nothing", async () => {
    // Nothing selected: what the tool works on.
    const bar = await mountBar(h, CTX);
    await settle();
    expect(bar.text()).toContain("Select a repeat");

    // A flat rectangle: not a repeat, and the bar says what is.
    await h.host.selection.set([FLAT]);
    await settle();
    expect(bar.text()).toContain(
      "Not a repeat. Select a repeat's source or one of its copies, or make one from Draw ▸ Repeat",
    );
    // The numbers stay an existing repeat's: none to edit.
    expect(
      (
        bar.get(
          '[data-draw-bar-field="repeat.columns"] input',
        ) as HTMLInputElement
      ).disabled,
    ).toBe(true);

    // The tool does not make one out of the rectangle.
    const log = changes();
    await drag([200, 630], [320, 700]);
    log.stop();
    expect(log.seen).toEqual([]);
    expect(await repeatLinks(h.host, "rep-1")).toMatchObject({
      sources: [],
      instances: [],
    });
  });

  it("DL-10.11 — on an existing grid repeat a handle drag that pushes a column off the page is one undo step: one undo brings back the eight copies and the 12 pt spacing", async () => {
    await h.host.selection.set([SOURCE]);
    const made = await applyMakeRepeat(h.host, "grid", {
      columns: 3,
      rows: 3,
      spacing: [12, 12],
      fitToArtboard: true,
    });
    expect(made).toHaveLength(8);
    const count = async () =>
      (await repeatLinks(h.host, "rep-1")).instances.length;
    const spacing = async () =>
      ((await h.objects.get(ADDRESS, "spacing")) as { value: unknown }).value;
    expect(await spacing()).toEqual([12, 12]);

    // The bar shows the repeat, not the guidance.
    await h.host.selection.set([SOURCE]);
    const bar = await mountBar(h, CTX);
    await settle();
    expect(bar.text()).not.toContain("Not a repeat");
    expect(bar.value('[data-draw-bar-field="repeat.columns"]')).toBe("3");

    // The drag places the next cell 200 pt off on both axes: the third
    // column would leave the page, so it is dropped.
    const log = changes();
    await drag([200, 200], [390, 390]);
    await until(async () => (await count()) === 5, "the steered grid");
    log.stop();
    const [x, y] = (await spacing()) as [number, number];
    expect(x).toBeCloseTo(200, 6);
    expect(y).toBeCloseTo(200, 6);

    // ONE undo: the copies and the spacing are both back.
    await h.host.document.undo();
    await until(async () => (await count()) === 8, "the undone grid");
    expect(await spacing()).toEqual([12, 12]);
    expect(await count()).toBe(8);
    await settle();
    expect(bar.value('[data-draw-bar-field="repeat.columns"]')).toBe("3");
  });
});
