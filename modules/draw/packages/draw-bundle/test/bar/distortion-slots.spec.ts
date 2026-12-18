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

// DIRECT LAYOUT 09.45 — the distortion tools' bar: width, height, angle
// and intensity hold the same four slots on all seven tools, the tool's
// own parameter takes slot 5, and switching tools keeps each tool's
// values without touching the document until a gesture starts.

import { beforeAll, describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import { gestures } from "@paged-media/test-kit";

import {
  createToolOptionsReader,
  DISTORTION_OWN_SLOT,
  LIQUIFY_OPTIONS,
} from "../../src";
import { bootWarpKernel } from "../../src/warp-kernel";
import { rectEl, unitRig } from "../commands/unit-kit";

type Value = number | string | boolean;
const A = { kind: "polygon", id: "ua" } as ElementId;
const TOOL = (kind: string) => `media.paged.draw.tool.${kind}`;

/** Each tool's own first parameter (none on Warp, Pucker and Bloat). */
const OWN: Record<keyof typeof LIQUIFY_OPTIONS, string | null> = {
  warp: null,
  twirl: "twirlRate",
  pucker: null,
  bloat: null,
  scallop: "complexity",
  crystallize: "complexity",
  wrinkle: "horizontal",
};

// The Liquify tools run on paged-warp in the draw wasm: boot it before
// the gesture, so the press does not race the first compile.
beforeAll(async () => {
  await bootWarpKernel();
}, 60_000);

describe("DL-09.45 — the distortion tools keep their slots and their values", () => {
  it("DL-09.45 — width, height, angle and intensity lead on all seven; the tool's own parameter is slot 5", () => {
    for (const [kind, def] of Object.entries(LIQUIFY_OPTIONS)) {
      const keys = def.fields.map((f) => f.key);
      expect(keys.slice(0, 4), kind).toEqual([
        "width",
        "height",
        "angle",
        "intensity",
      ]);
      const own = OWN[kind as keyof typeof LIQUIFY_OPTIONS];
      if (own) expect(keys[DISTORTION_OWN_SLOT - 1], kind).toBe(own);
      // The shared settings close every list, in one order.
      expect(keys.slice(-3), kind).toEqual([
        "usePressure",
        "detail",
        "simplify",
      ]);
    }
  });

  it("DL-09.45 — Twirl to Warp and back: the twirl rate is still 12° and no path changed until a gesture started", async () => {
    const r = unitRig([rectEl("polygon", "ua", [100, 100, 300, 300])], {
      selection: [A],
    });
    // The host's tool-settings store, one record per tool (as the editor
    // keeps it): what the bar's fields and the popover write.
    const store = new Map<string, Record<string, Value>>();
    const of = (tool: string) => {
      let s = store.get(tool);
      if (!s) store.set(tool, (s = {}));
      return s;
    };
    Object.assign(r.fake.editor, {
      toolSettings: {
        getValue: (tool: string, key: string) => of(tool)[key],
        set: (tool: string, key: string, value: Value) => {
          of(tool)[key] = value;
        },
      },
    });
    const g = gestures(r.fake);
    await g.tool(TOOL("twirl")).settle();
    // The user sets the rate on the bar.
    of(TOOL("twirl")).twirlRate = 12;
    r.reset();

    await g.tool(TOOL("warp")).settle();
    await g.tool(TOOL("twirl")).settle();
    // Nothing was written by switching.
    expect(r.leaves()).toHaveLength(0);
    expect(r.steps()).toBe(0);
    // The rate came back with the tool.
    expect(of(TOOL("twirl")).twirlRate).toBe(12);
    const reader = createToolOptionsReader(LIQUIFY_OPTIONS.twirl);
    reader.attach(r.fake.editor);
    expect(reader.number("twirlRate")).toBe(12);
    // Warp got its own defaults and never the twirl's.
    expect(of(TOOL("warp")).twirlRate).toBeUndefined();

    // A gesture is what changes the path (a drag of a few moves, so the
    // twirl does not depend on how long the press lasted).
    let q = g.down([300, 200]).settle();
    for (let i = 1; i <= 4; i++) q = q.move([300, 200 + 5 * i]).settle();
    await q.up([300, 220]).settle();
    expect(r.steps()).toBe(1);
  });
});
