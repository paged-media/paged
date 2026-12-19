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

// DIRECT LAYOUT 09.46 — the Symbolism tools' bar: the symbol in use and
// its instance count stay in view across the family, and a stroke of a
// modifier changes instances, never the definition or the count.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import type { Vec2 } from "@paged-media/vector-geometry";

import {
  applyDefineSymbol,
  applyPlaceSymbolInstance,
  chooseSymbol,
  createSymbolismHandler,
  drawBundle,
  readEngineSymbols,
  readInstanceStates,
} from "../../src";
import { packageWithSpread } from "../fixtures/build-idml";
import { teardownPanels } from "../panels/harness";
import { poly, squareItem, PAGE_ID } from "../panels/panel-document";
import { pointerAt, settle } from "../perf/pointer-stream";
import { openHost } from "../headless/host";
import { mountBar } from "./bar-harness";

const ctx = (tool: string) => `paged.layout.tool:media.paged.draw.tool.${tool}`;

/** One drag with a fresh handler, resolved by its commit. */
async function drag(
  h: HeadlessHost,
  kind: "sprayer" | "spinner",
  pts: Vec2[],
): Promise<boolean> {
  let said: (a: boolean) => void = () => {};
  const done = new Promise<boolean>((r) => (said = r));
  const handler = createSymbolismHandler(h.host, kind, {
    onCommit: (a) => said(a),
    dwellMs: 0,
  });
  handler.onActivate?.(undefined as never);
  handler.onPointerDown?.(
    pointerAt(PAGE_ID, pts[0] as [number, number]) as never,
  );
  await settle();
  for (const p of pts.slice(1, -1)) {
    handler.onPointerMove?.(pointerAt(PAGE_ID, p as [number, number]) as never);
    await settle();
  }
  handler.onPointerUp?.({
    ...pointerAt(PAGE_ID, pts[pts.length - 1] as [number, number]),
    maxDelta: 40,
  } as never);
  return done;
}

describe("DL-09.46 — Symbol brush: one symbol and its count across the family", () => {
  let h: HeadlessHost;
  let square: string;
  let first: ElementId;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
    await h.load(
      packageWithSpread(
        squareItem("a", 50, 50, 40) + squareItem("b", 400, 50, 20),
      ),
    );
    await h.host.selection.set([poly("b")]);
    await applyDefineSymbol(h.host, { name: "Other" });
    await h.host.selection.set([poly("a")]);
    square = (await applyDefineSymbol(h.host, { name: "Fold tick" }))!.id;
    [first] = await applyPlaceSymbolInstance(h.host, square, {
      x: 200,
      y: 300,
    });
    chooseSymbol(h.host, square);
    await h.host.selection.set([]);
  });
  afterAll(() => h?.dispose());
  afterEach(() => teardownPanels(h));

  const symbolNow = async () =>
    (await readEngineSymbols(h.host)).find((s) => s.id === square)!;

  it("DL-09.46 — spray a group, switch to Spinner and rotate one instance: the definition and the count are unchanged", async () => {
    const sprayer = await mountBar(h, ctx("symbolSprayer"));
    await settle();
    expect(sprayer.value('[data-draw-bar-field="symbol.symbol"]')).toBe(square);
    expect(sprayer.text()).toContain("Fold tick");
    expect(
      sprayer.get('[data-bar-readout="symbol.instances"]').textContent,
    ).toBe("1");

    // Spray a group.
    expect(
      await drag(h, "sprayer", [
        [100, 500],
        [150, 500],
        [200, 500],
      ]),
    ).toBe(true);
    await settle();
    const sprayed = await symbolNow();
    expect(sprayed.instances.length).toBeGreaterThan(1);
    expect(
      sprayer.get('[data-bar-readout="symbol.instances"]').textContent,
    ).toBe(String(sprayed.instances.length));
    sprayer.unmount();

    // The Spinner shows the same symbol and count.
    const spinner = await mountBar(h, ctx("symbolSpinner"));
    await settle();
    expect(spinner.value('[data-draw-bar-field="symbol.symbol"]')).toBe(square);
    expect(
      spinner.get('[data-bar-readout="symbol.instances"]').textContent,
    ).toBe(String(sprayed.instances.length));

    // Rotate the first instance alone (it stands apart from the spray).
    const was = (await readInstanceStates(h.host, [first!]))[0]!.matrix;
    expect(
      await drag(h, "spinner", [
        [205, 300],
        [215, 310],
        [225, 320],
      ]),
    ).toBe(true);
    await settle();
    const now = (await readInstanceStates(h.host, [first!]))[0]!.matrix;
    expect(now).not.toEqual(was);
    const after = await symbolNow();
    expect(after.revision).toBe(sprayed.revision);
    expect(after.bounds).toEqual(sprayed.bounds);
    expect(after.itemCount).toBe(sprayed.itemCount);
    expect(after.instances).toEqual(sprayed.instances);
    expect(
      spinner.get('[data-bar-readout="symbol.instances"]').textContent,
    ).toBe(String(sprayed.instances.length));
    expect(spinner.value('[data-draw-bar-field="symbol.symbol"]')).toBe(square);
  });

  it("DL-09.46 — changing the definition is its own action, apart from the tools", async () => {
    const bar = await mountBar(h, ctx("symbolStainer"));
    await settle();
    const edit = bar.get('[data-bar-action="symbol.editDefinition"]');
    expect(edit.textContent).toBe("Edit definition…");
    // The Symbol control chooses which definition the tools use; choosing
    // writes nothing.
    const other = (await readEngineSymbols(h.host)).find(
      (s) => s.id !== square,
    )!;
    const revisions = JSON.stringify(
      (await readEngineSymbols(h.host)).map((s) => s.revision),
    );
    bar.change('[data-draw-bar-field="symbol.symbol"]', other.id);
    await settle();
    expect(bar.text()).toContain("Other");
    expect(bar.get('[data-bar-readout="symbol.instances"]').textContent).toBe(
      String(other.instances.length),
    );
    expect(
      JSON.stringify((await readEngineSymbols(h.host)).map((s) => s.revision)),
    ).toBe(revisions);
    chooseSymbol(h.host, square);
  });
});
