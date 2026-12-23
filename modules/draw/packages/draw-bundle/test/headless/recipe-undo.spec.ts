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

// The settings of a recipe go with its artwork through undo, save and reopen,
// and a library this version cannot read is left alone (draw ADR 375).
// Through the real engine.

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
  applyMakeRepeat,
  applyUpdateRepeat,
  drawBundle,
  readRepeatLibrary,
} from "../../src";
import * as blend from "../../src/commands/blend";
import * as graphicStyles from "../../src/commands/graphic-styles";
import * as livePaint from "../../src/commands/live-paint";
import * as onPath from "../../src/commands/objects-on-path";
import * as pattern from "../../src/commands/pattern";
import * as repeat from "../../src/commands/repeat";
import * as symbols from "../../src/commands/symbols";
import { checkRecipes } from "../../src/recipe-health";
import { RECIPE_VERSIONS } from "../../src/recipe-store";
import { F6_RING_PAIR } from "../fixtures/corpus";
import { openHost } from "./host";

const INNER = { kind: "polygon", id: F6_RING_PAIR.innerId } as ElementId;
const PART = "repeat.json";

describe("the settings go with the artwork", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  beforeEach(async () => {
    await h.load(F6_RING_PAIR.bytes());
    await h.host.selection.set([INNER]);
  });
  afterAll(() => h?.dispose());

  const columns = async () =>
    (await readRepeatLibrary(h.host)).repeats[0]?.params.columns;

  it("undo to two columns has two-column settings, also after save and reopen", async () => {
    await applyMakeRepeat(h.host, "grid", { columns: 2, rows: 1 });
    await applyUpdateRepeat(h.host, { repeatId: "rep-1", columns: 3 });
    expect(await columns()).toBe(3);
    const log = await h.host.document.undoLog();
    expect(log.undoLen).toBe(2);
    await h.host.document.undo();
    expect(await columns()).toBe(2);

    const { bytes } = await h.exportDocument("paged");
    await h.load(bytes);
    expect(await columns()).toBe(2);
    // The next edit goes on from there.
    await applyUpdateRepeat(h.host, { repeatId: "rep-1", rows: 2 });
    expect(await columns()).toBe(2);
  });

  it("redo brings the settings back with the artwork", async () => {
    await applyMakeRepeat(h.host, "grid", { columns: 2, rows: 1 });
    await h.host.document.undo();
    expect(await columns()).toBeUndefined();
    await h.host.document.redo();
    expect(await columns()).toBe(2);
  });

  it.each([
    ["a newer version's", '{"v":999,"repeats":[{"id":"future"}]}', /newer/],
    ["a damaged", '{"v":1,"repeats":[', /cannot be read/],
  ])(
    "%s library survives byte for byte, and nothing is drawn",
    async (_, text, why) => {
      const bytes = new TextEncoder().encode(text);
      await h.host.parts.write(PART, bytes);
      const before = JSON.stringify(await h.host.document.tree());
      const steps = (await h.host.document.undoLog()).undoLen;
      expect(
        await applyMakeRepeat(h.host, "grid", { columns: 2, rows: 1 }),
      ).toEqual([]);
      expect(JSON.stringify(await h.host.document.tree())).toBe(before);
      expect((await h.host.document.undoLog()).undoLen).toBe(steps);
      expect(await h.host.parts.read(PART)).toEqual(bytes);
      // And the document says so.
      await checkRecipes(h.host);
      expect(h.host.diagnostics.get("recipes").map((d) => d.message)).toEqual([
        expect.stringMatching(why),
      ]);
      await h.host.parts.delete(PART);
    },
  );

  it("a command another command runs joins its step", async () => {
    const made = await applyMakeRepeat(h.host, "grid", { columns: 2, rows: 1 });
    expect(made.length).toBeGreaterThan(0);
    const { undo } = await h.host.document.undoLog();
    expect(undo).toHaveLength(1);
    // Named after the artwork, not after the library.
    expect(undo[0]!.key).toBe("batch");
  });
});

it("the store knows every library's version", () => {
  expect(RECIPE_VERSIONS).toEqual({
    [graphicStyles.GRAPHIC_STYLES_PART]:
      graphicStyles.GRAPHIC_STYLES_LIBRARY_VERSION_NATIVE,
    [symbols.SYMBOLS_PART]: symbols.SYMBOLS_LIBRARY_VERSION,
    [livePaint.LIVE_PAINT_PART]: livePaint.LIVE_PAINT_LIBRARY_VERSION,
    [pattern.PATTERN_PART]: pattern.PATTERN_LIBRARY_VERSION,
    [repeat.REPEAT_PART]: repeat.REPEAT_LIBRARY_VERSION,
    [blend.BLEND_PART]: blend.BLEND_LIBRARY_VERSION,
    [onPath.OBJECTS_ON_PATH_PART]: onPath.OBJECTS_ON_PATH_LIBRARY_VERSION,
    "perspective-grid.json": 1,
  });
});
