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

// The tool-only cuts as commands (plan G4), with no engine: what each
// sends, and that a cut which does nothing throws its reason rather than
// passing for done. The real arrangement is the headless spec's.

import { describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { openEl, rectEl, unitRig } from "./unit-kit";

const C = "media.paged.draw.command";
const POLY = { kind: "polygon", id: "upoly" } as ElementId;
const RECT = { kind: "rectangle", id: "urect" } as ElementId;

const doc = () => [
  rectEl("rectangle", "urect", [100, 100, 300, 300]),
  openEl("upoly", [
    [100, 400],
    [250, 600],
    [400, 400],
  ]),
];

describe("paged.draw commands, no engine — the cuts", () => {
  it("scissorsAt: asks the engine to cut the selected path at the point", async () => {
    covers("command:media.paged.draw.command.scissorsAt");
    const r = unitRig(doc(), { selection: [POLY] });
    await r.run(`${C}.scissorsAt`, { point: [175, 500], tolerance: 2 });
    expect(r.sent()).toEqual([
      {
        op: "cutPathAt",
        args: { item: POLY, point: [175, 500], tolerance: 2 },
      },
    ] as never);
    const none = unitRig(doc(), { selection: [] });
    await expect(
      none.run(`${C}.scissorsAt`, { point: [175, 500] }),
    ).rejects.toThrow("invalidValue: targets: name one object");
  });

  it("knife: refuses a cut of fewer than two points; with no page named and nothing selected it is on the page in view", async () => {
    covers("command:media.paged.draw.command.knife");
    const r = unitRig(doc(), { selection: [RECT] });
    await expect(r.run(`${C}.knife`, { cut: [[1, 1]] })).rejects.toThrow(
      "invalidValue: cut: at least 2 points",
    );
    expect(r.sent()).toEqual([]);
    const none = unitRig(doc(), { selection: [] });
    const cut = [
      [0, 0],
      [9, 9],
    ];
    await none.run(`${C}.knife`, { page: "", cut });
    expect(none.sent()).toEqual([
      { op: "cutPathsAlong", args: { page: "page-1", line: cut, items: [] } },
    ] as never);
  });

  it("knife: asks for the cut along the line, on the page named", async () => {
    const r = unitRig(doc(), { selection: [RECT] });
    const cut = [
      [50, 200],
      [350, 200],
    ];
    await r.run(`${C}.knife`, { page: "page-1", cut });
    expect(r.sent()).toEqual([
      {
        op: "cutPathsAlong",
        args: { page: "page-1", line: cut, items: [RECT] },
      },
    ] as never);
  });

  it("shapeBuild: asks for the regions along the gesture; refuses with nothing selected, or a one-point gesture", async () => {
    covers("command:media.paged.draw.command.shapeBuild");
    const empty = unitRig(doc(), { selection: [] });
    await expect(
      empty.run(`${C}.shapeBuild`, { path: [], mode: "keep" }),
    ).rejects.toThrow("invalidValue: targets: name the objects");
    const r = unitRig(doc(), { selection: [RECT] });
    await expect(
      r.run(`${C}.shapeBuild`, { path: [[150, 150]], mode: "keep" }),
    ).rejects.toThrow("invalidValue: path: at least 2 points");
    expect(r.sent()).toEqual([]);
    const path = [
      [150, 150],
      [350, 150],
    ];
    await r.run(`${C}.shapeBuild`, { path, mode: "remove" });
    expect(r.sent()).toEqual([
      {
        op: "buildShapes",
        args: { items: [RECT], line: path, regions: [], remove: true },
      },
    ] as never);
  });
});
