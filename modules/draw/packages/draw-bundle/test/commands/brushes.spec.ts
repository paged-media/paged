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

// The brush and width-profile commands (draw ADR 366) with no engine: the
// operation each sends for the selection, where a bare run goes, and that a
// call with nothing to do says why. The engine's half is
// `test/headless/brushes.spec.ts`.

import { describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { openEl, rectEl, unitRig } from "./unit-kit";

const C = "media.paged.draw.command";
const POLY = { kind: "polygon", id: "upoly" } as ElementId;
const RECT = { kind: "rectangle", id: "urect" } as ElementId;
const LINE = { kind: "graphicLine", id: "uline" } as ElementId;

const doc = () => [
  rectEl("rectangle", "urect", [100, 100, 300, 300]),
  openEl("upoly", [
    [100, 400],
    [250, 600],
    [400, 400],
  ]),
];

const rig = (selection: ElementId[], shell = false) =>
  unitRig(doc(), { selection, shell });

describe("paged.draw commands, no engine — brushes and width profiles", () => {
  it("applyBrush: one operation for the items that take a stroke style", async () => {
    covers("command:media.paged.draw.command.applyBrush");
    const r = rig([POLY, LINE, RECT]);
    await r.run(`${C}.applyBrush`, {
      brush: "dots",
      options: { scalePct: 150 },
    });
    expect(r.sent()).toEqual([
      {
        op: "applyBrush",
        args: {
          items: [POLY, RECT],
          brush: "dots",
          settings: { scalePct: 150 },
        },
      },
    ]);
    await expect(r.run(`${C}.applyBrush`, {})).rejects.toThrow("name a brush");
    await expect(
      rig([LINE]).run(`${C}.applyBrush`, { brush: "dots" }),
    ).rejects.toThrow("failed: select a path");
  });

  it("applyWidthProfile: a profile of the library, or points", async () => {
    covers("command:media.paged.draw.command.applyWidthProfile");
    const r = rig([POLY]);
    await r.run(`${C}.applyWidthProfile`, { profile: "taperEnd" });
    await r.run(`${C}.applyWidthProfile`, { points: [[0, 1]] });
    const items = [POLY];
    expect(r.sent()).toEqual([
      { op: "applyWidthProfile", args: { items, profile: "taperEnd" } },
      { op: "applyWidthProfile", args: { items, points: [[0, 1]] } },
    ]);
    await expect(r.run(`${C}.applyWidthProfile`, {})).rejects.toThrow(
      "name a width profile",
    );
  });

  it("brushOptions: the settings go to the brush the strokes have; bare it raises the Brushes panel", async () => {
    covers("command:media.paged.draw.command.brushOptions");
    const r = rig([POLY]);
    await r.run(`${C}.brushOptions`, { scalePct: 50, flipAlong: true });
    const settings = { scalePct: 50, flipAlong: true };
    expect(r.sent()).toEqual([
      { op: "applyBrush", args: { items: [POLY], settings } },
    ]);
    const raising = rig([POLY], true);
    await raising.run(`${C}.brushOptions`);
    expect(raising.opened).toEqual(["media.paged.draw.panel.brushes"]);
    expect(raising.sent()).toEqual([]);
  });

  it("brushes: raises the Brushes panel and sends nothing", async () => {
    covers("command:media.paged.draw.command.brushes");
    const r = rig([], true);
    await r.run(`${C}.brushes`);
    expect(r.opened).toEqual(["media.paged.draw.panel.brushes"]);
    expect(r.sent()).toEqual([]);
  });

  it("removeBrush: one operation; with nothing selected refused with a payload, said without", async () => {
    covers("command:media.paged.draw.command.removeBrush");
    const r = rig([POLY]);
    await r.run(`${C}.removeBrush`);
    expect(r.sent()).toEqual([{ op: "removeBrush", args: { items: [POLY] } }]);
    const none = rig([]);
    await expect(none.run(`${C}.removeBrush`, {})).rejects.toThrow(
      "select a path",
    );
    await none.run(`${C}.removeBrush`);
    expect(none.sent()).toEqual([]);
  });

  it("newBrush: the first item that has an outline is the artwork", async () => {
    covers("command:media.paged.draw.command.newBrush");
    const r = unitRig(doc(), {
      selection: [LINE, POLY, RECT],
      reply: (m) =>
        m.kind === "requestLookup"
          ? ({
              kind: "lookup",
              payload: {
                kind: "brushes",
                answer: { brushes: [], widthProfiles: [] },
              },
            } as never)
          : undefined,
    });
    // The fake document keeps no brushes.
    await expect(
      r.run(`${C}.newBrush`, { type: "scatter", name: "Chevron" }),
    ).rejects.toThrow("the brush was not kept");
    const args = { from: POLY, type: "scatter", name: "Chevron" };
    expect(r.sent()).toEqual([{ op: "saveBrush", args }]);
  });
});
