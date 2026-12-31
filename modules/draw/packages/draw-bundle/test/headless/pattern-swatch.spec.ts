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

// Save swatch (engine ADR 1041) through the engine wasm: one undo step that
// lists the swatch and lets any frame take it as a fill; a second save changes
// the same swatch; Done removes the copies and keeps the sources. How a field
// becomes a tile is the engine's (`paged-canvas/tests/it/recipes.rs`).

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  applyMakePattern,
  applySavePatternSwatch,
  SAVE_PATTERN_SWATCH_COMMAND_ID,
  recipeFor,
} from "../../src";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { openHost, resetLibrary } from "./host";

const poly = (id: string): ElementId => ({ kind: "polygon", id }) as ElementId;
/** The 100 pt inner ring: its copies land on the page. */
const INNER = poly(F6_RING_PAIR.innerId);

describe("[plugin-draw.pattern-bake] WP6.9 — Save swatch through the real engine", () => {
  let h: HeadlessHost;

  beforeAll(async () => {
    h = await openHost();
    await h.load(F6_RING_PAIR.bytes());
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());

  beforeEach(async () => {
    await h.host.selection.set([]);
    await resetLibrary(h.host, "pattern.json", {
      v: 1,
      fields: [],
    });
  });

  const swatchIds = async () =>
    (
      (await h.host.document.collection("swatches")) as {
        selfId: string;
        kind: string;
      }[]
    )
      .filter((s) => s.kind === "pattern")
      .map((s) => s.selfId);

  it("saves the field as one swatch in one undo step, updates it in place, and a frame takes it", async () => {
    await h.host.selection.set([INNER]);
    const tiles = await applyMakePattern(h.host, {
      name: "Rings",
      columns: 2,
      rows: 1,
    });
    expect(tiles.length).toBeGreaterThan(0);
    const before = await swatchIds();
    const field = (await recipeFor(h.host, "pattern"))!.id;

    const id = await applySavePatternSwatch(h.host, { patternId: field });
    expect(id).toBe("Pattern/rings");
    expect(await swatchIds()).toEqual([...before, "Pattern/rings"]);
    const saved = (await recipeFor(h.host, "pattern"))!;
    expect(saved.swatch).toBe("Pattern/rings");

    // A frame takes it as its fill, by the same colorRef a colour uses.
    const out = await h.host.document.mutate({
      op: "setElementProperty",
      args: {
        elementId: INNER,
        path: "frameFillColor",
        value: { type: "colorRef", value: "Pattern/rings" },
      },
    });
    expect(out.applied).toBe(true);
    await h.host.document.undo();

    // A second save with other options updates the same swatch.
    const again = await applySavePatternSwatch(h.host, {
      patternId: field,
      layout: "brick",
    });
    expect(again).toBe("Pattern/rings");
    expect(await swatchIds()).toEqual([...before, "Pattern/rings"]);

    // One undo step per save: two undos remove the edit, then the swatch.
    await h.host.document.undo();
    await h.host.document.undo();
    expect(await swatchIds()).toEqual(before);
  });

  it("Done saves the swatch and removes the preview copies, keeping the sources", async () => {
    await h.host.selection.set([INNER]);
    await applyMakePattern(h.host, { name: "Done", columns: 3, rows: 1 });
    const field = (await recipeFor(h.host, "pattern"))!.id;
    expect((await recipeFor(h.host, "pattern", field))!.made).not.toEqual([]);
    const id = await applySavePatternSwatch(h.host, {
      patternId: field,
      exit: true,
    });
    expect(id).toBe("Pattern/done");
    expect(await swatchIds()).toContain("Pattern/done");
    expect(await recipeFor(h.host, "pattern", field)).toBeNull();
    const props = await h.host.document.elementProperties(INNER);
    expect(props).not.toBeNull();
  });

  it("the command is registered and refuses without a field", async () => {
    const cmd = h.contributions.find(
      (c) => c.kind === "command" && c.id === SAVE_PATTERN_SWATCH_COMMAND_ID,
    );
    expect(cmd).toBeDefined();
    expect(await applySavePatternSwatch(h.host, {})).toBeNull();
  });
});
