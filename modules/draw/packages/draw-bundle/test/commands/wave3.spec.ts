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

// The WP6.1 part-2 commands with no engine (`unit-kit.ts`'s fake): the
// Join / Path Eraser / Reshape / Shaper gestures as data and the Star /
// Flare inserts — what each SENDS, that it is ONE batch (one undo step),
// and that one that does nothing throws its reason. The real engine's
// answer is test/headless/wave3-tools.spec.ts.

import { describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { openEl, rectEl, unitRig } from "./unit-kit";

const C = "media.paged.draw.command";
const A = { kind: "polygon", id: "ua" } as ElementId;
const SQ = { kind: "polygon", id: "usq" } as ElementId;

const doc = () => [
  rectEl("polygon", "usq", [100, 100, 200, 200]),
  openEl("ua", [
    [300, 250],
    [400, 250],
  ]),
  openEl("ub", [
    [420, 250],
    [520, 250],
  ]),
];

describe("paged.draw commands, no engine — WP6.1 part 2 [plugin-draw.tool-wave-3]", () => {
  it("joinScrub: asks for the join along the scrub", async () => {
    covers("command:media.paged.draw.command.joinScrub");
    const r = unitRig(doc(), { selection: [] });
    const path = [
      [395, 245],
      [425, 255],
    ];
    await r.run(`${C}.joinScrub`, { page: "page-1", path, tolerance: 8 });
    expect(r.sent()).toMatchObject([
      {
        op: "joinPathsAlong",
        args: { page: "page-1", line: path, tolerance: 8 },
      },
    ]);
  });

  it("pathErase: asks for the selected paths without what the drag covers", async () => {
    covers("command:media.paged.draw.command.pathErase");
    const r = unitRig(doc(), { selection: [A] });
    const path = [
      [350, 240],
      [350, 260],
    ];
    await r.run(`${C}.pathErase`, { page: "page-1", path, width: 10 });
    expect(r.sent()).toEqual([
      {
        op: "erasePathsAlong",
        args: { page: "page-1", line: path, width: 10, items: [A] },
      },
    ] as never);
  });

  it("reshapeAt: asks for the selected path, pulled at the point", async () => {
    covers("command:media.paged.draw.command.reshapeAt");
    const r = unitRig(doc(), { selection: [SQ] });
    const at = { point: [200, 100], to: [220, 80], radius: 40 };
    await r.run(`${C}.reshapeAt`, at);
    expect(r.sent()).toMatchObject([
      { op: "reshapePath", args: { item: SQ, ...at } },
    ]);
  });

  it("shaperStroke: a drawn triangle becomes one closed three-corner path", async () => {
    covers("command:media.paged.draw.command.shaperStroke");
    const r = unitRig([], { selection: [] });
    const tri: [number, number][] = [];
    const corners: [number, number][] = [
      [200, 100],
      [280, 230],
      [120, 230],
      [200, 100],
    ];
    for (let i = 1; i < corners.length; i++)
      for (let k = 0; k < 20; k++) {
        const [a, b] = [corners[i - 1]!, corners[i]!];
        tri.push([
          a[0] + ((b[0] - a[0]) * k) / 20,
          a[1] + ((b[1] - a[1]) * k) / 20,
        ]);
      }
    tri.push([201, 102]);
    await r.run(`${C}.shaperStroke`, { page: "page-1", path: tri });
    expect(r.sent()).toHaveLength(1);
    const insert = r.leaves().find((m) => m.op === "insertPath") as {
      args: { anchors: unknown[]; open: boolean };
    };
    expect(insert.args.anchors).toHaveLength(3);
    expect(insert.args.open).toBe(false);
    await expect(
      r.run(`${C}.shaperStroke`, {
        page: "page-1",
        path: [
          [0, 0],
          [1, 1],
        ],
      }),
    ).rejects.toThrow(/^failed:/);
  });

  it("insertFlare: every part inserted, named and grouped in ONE batch", async () => {
    covers("command:media.paged.draw.command.insertFlare");
    const r = unitRig([], { selection: [] });
    await r.run(`${C}.insertFlare`, { page: "page-1", rays: 4, rings: 2 });
    expect(r.sent()).toHaveLength(1);
    expect(r.steps()).toBe(1);
    const ops = r.leaves().map((m) => m.op);
    expect(ops.filter((o) => o === "insertPath")).toHaveLength(8);
    expect(ops.at(-1)).toBe("createGroup");
  });
});
