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

// The WP6.7 commands with no engine (`unit-kit.ts`'s fake): the liquify
// stroke and the puppet warp as data, the Puppet Warp tool switch, and
// the perspective grid's View / Object verbs — what each SENDS (one batch
// where it changes artwork; nothing where it changes only the grid, which
// is a view setting kept in its container part), and that one that does
// nothing says why. The real engine's answer is
// test/headless/distortion-tools.spec.ts. [plugin-draw.distortion-tools]

import { describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { gridReply } from "../recipe-records";
import { rectEl, unitRig, type UnitRig } from "./unit-kit";

const C = "media.paged.draw.command";
const A = { kind: "polygon", id: "ua" } as ElementId;
const doc = () => [rectEl("polygon", "ua", [100, 100, 300, 300])];

const ops = (r: UnitRig) => r.leaves().map((m) => m.op);

describe("paged.draw commands, no engine — the distortion tools [plugin-draw.distortion-tools]", () => {
  it("liquifyStroke: a pucker stroke over the square is one operation", async () => {
    covers("command:media.paged.draw.command.liquifyStroke");
    const r = unitRig(doc(), { selection: [A] });
    await r.run(`${C}.liquifyStroke`, {
      kind: "pucker",
      page: "page-1",
      path: [
        [300, 200],
        [300, 210],
      ],
      intensity: 100,
    });
    expect(r.sent()).toMatchObject([
      {
        op: "liquifyPaths",
        args: { items: [A], kind: "pucker", settings: { intensity: 100 } },
      },
    ]);
  });

  it("liquifyStroke refuses an unknown kind", async () => {
    const r = unitRig(doc(), { selection: [A] });
    await expect(
      r.run(`${C}.liquifyStroke`, { kind: "melt", path: [[0, 0]] }),
    ).rejects.toThrow(/kind is one of/);
    expect(r.sent()).toEqual([]);
  });

  it("puppetWarp: two holding pins and a dragged one are one operation", async () => {
    covers("command:media.paged.draw.command.puppetWarp");
    const r = unitRig(doc(), { selection: [A] });
    await r.run(`${C}.puppetWarp`, {
      holds: [
        [110, 110],
        [110, 290],
      ],
      from: [290, 200],
      to: [330, 150],
      autoPins: 0,
    });
    expect(ops(r)).toEqual(["puppetWarp"]);
  });

  it("puppetWarp refuses an empty selection", async () => {
    const r = unitRig(doc(), { selection: [] });
    await expect(
      r.run(`${C}.puppetWarp`, { from: [1, 1], to: [2, 2] }),
    ).rejects.toThrow(/select the paths/);
  });

  it("puppetWarpTool: with no tool door on the host it says how to reach the tool, and changes nothing", async () => {
    covers("command:media.paged.draw.command.puppetWarpTool");
    const r = unitRig(doc(), { selection: [A] });
    await r.run(`${C}.puppetWarpTool`);
    expect(r.sent()).toEqual([]);
    expect(r.logs.some((l) => l.includes("Free Transform flyout"))).toBe(true);
  });

  it("puppetWarpTool: on a host whose command registry can run, it switches to the tool", async () => {
    const r = unitRig(doc(), { selection: [A] });
    const ran: string[] = [];
    const commands = r.fake.editor.registries.commands as unknown as Record<
      string,
      unknown
    >;
    commands.invoke = async (id: string) => void ran.push(id);
    await r.run(`${C}.puppetWarpTool`);
    expect(ran).toEqual([
      "paged.tool.activate.media.paged.draw.tool.puppetWarp",
    ]);
  });

  it("the grid commands change the grid of the page named, and answer what they set", async () => {
    const page = "page-1";
    covers(
      "command:media.paged.draw.command.perspectiveShowGrid",
      "command:media.paged.draw.command.perspectiveHideGrid",
      "command:media.paged.draw.command.perspectiveLockGrid",
      "command:media.paged.draw.command.perspectiveUnlockGrid",
      "command:media.paged.draw.command.perspectiveOnePoint",
      "command:media.paged.draw.command.perspectiveTwoPoint",
      "command:media.paged.draw.command.perspectiveThreePoint",
    );
    const rows = [
      ["perspectiveShowGrid", { visible: true }],
      ["perspectiveHideGrid", { visible: false }],
      ["perspectiveLockGrid", { locked: true }],
      ["perspectiveUnlockGrid", { locked: false }],
      ["perspectiveOnePoint", { kind: 1 }],
      ["perspectiveTwoPoint", { kind: 2 }],
      ["perspectiveThreePoint", { kind: 3 }],
    ] as const;
    for (const [id, change] of rows) {
      const r = unitRig(doc(), { reply: gridReply() });
      expect(await r.run(`${C}.${id}`, { page })).toEqual({ page, ...change });
      const args = { page, ...change };
      expect(r.sent()).toEqual([{ op: "setPerspectiveGrid", args }]);
    }
  });

  it("perspectiveSetPlane picks the active plane and refuses a non-plane", async () => {
    covers("command:media.paged.draw.command.perspectiveSetPlane");
    const r = unitRig(doc(), { reply: gridReply() });
    const page = "page-1";
    await r.run(`${C}.perspectiveSetPlane`, { page, plane: "floor" });
    const args = { page, activePlane: "floor" };
    expect(r.sent()).toEqual([{ op: "setPerspectiveGrid", args }]);
    await expect(
      r.run(`${C}.perspectiveSetPlane`, { page, plane: "ceiling" }),
    ).rejects.toThrow(/plane is/);
  });

  it("attach, move and release are about the selection; without one they send nothing", async () => {
    const along = { from: [200, 200], to: [190, 210] };
    covers(
      "command:media.paged.draw.command.attachToPerspective",
      "command:media.paged.draw.command.moveOnPerspective",
      "command:media.paged.draw.command.releaseFromPerspective",
    );
    const rows = [
      ["attachToPerspective", {}, "putOnPerspective", {}],
      ["moveOnPerspective", along, "moveOnPerspective", along],
      ["releaseFromPerspective", {}, "releaseFromPerspective", {}],
    ] as const;
    for (const [id, payload, op, more] of rows) {
      const on = { perspective: { plane: "left", page: "page-1" } };
      const r = unitRig(doc(), { selection: [A] });
      await r.host.document.setMetadata(A, { v: 1, data: on });
      r.reset();
      await r.run(`${C}.${id}`, payload);
      expect(r.sent()).toEqual([{ op, args: { items: [A], ...more } }]);
      const none = unitRig(doc(), { selection: [] });
      await none.run(`${C}.${id}`);
      expect(none.sent()).toEqual([]);
    }
  });

  it("drawOnPerspective draws the shape named between two points", async () => {
    covers("command:media.paged.draw.command.drawOnPerspective");
    const r = unitRig(doc(), { reply: gridReply() });
    const args = {
      page: "page-1",
      shape: "rectangle",
      from: [280, 540],
      to: [200, 480],
    };
    await r.run(`${C}.drawOnPerspective`, args);
    expect(r.sent()).toEqual([{ op: "drawOnPerspective", args }]);
    await expect(
      r.run(`${C}.drawOnPerspective`, { ...args, shape: "star" }),
    ).rejects.toThrow(/rectangle or ellipse/);
  });
});
