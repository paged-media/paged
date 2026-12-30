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

// Wave 2 conformance — the parametric insert-shape commands: what a payload
// means, and each command drawing its default shape THROUGH THE REAL ENGINE
// (leaf counts + spot geometry read back via pathAnchors), one undo returning
// the whole grid.

import { describe, expect, it, beforeAll, afterAll } from "bun:test";

import type { CommandContribution } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import {
  drawBundle,
  arcParamsFrom,
  spiralParamsFrom,
  rectGridParamsFrom,
  polarGridParamsFrom,
  ARC_PARAM_DEFAULTS,
  INSERT_SHAPE_LIMITS,
  INSERT_ARC_COMMAND_ID,
  INSERT_SPIRAL_COMMAND_ID,
  INSERT_RECT_GRID_COMMAND_ID,
  INSERT_POLAR_GRID_COMMAND_ID,
} from "../../src";
import { F1_MULTI_SHAPE } from "../fixtures/corpus";
import { openHost } from "./host";

function commandFor(h: HeadlessHost, id: string): CommandContribution {
  const rec = h.contributions.find((c) => c.kind === "command" && c.id === id);
  if (!rec) throw new Error(`no command recorded for ${id}`);
  return rec.value as CommandContribution;
}

async function leafIds(h: HeadlessHost): Promise<string[]> {
  const roots = await h.host.document.tree();
  const out: string[] = [];
  const walk = (
    nodes: { id?: { id?: unknown } | null; children?: unknown[] }[],
  ) => {
    for (const node of nodes) {
      const raw = node.id?.id;
      if (
        typeof raw === "string" &&
        (!node.children || node.children.length === 0)
      ) {
        out.push(raw);
      }
      if (node.children) walk(node.children as never);
    }
  };
  walk(roots as never);
  return out;
}

describe("draw conformance — insert-shape commands (wave 2)", () => {
  it("the payload: each key overrides one parameter, garbage falls back, counts are clamped", () => {
    expect(arcParamsFrom({ rx: 7, sweepDeg: "lots", closed: 1 })).toEqual({
      ...ARC_PARAM_DEFAULTS,
      rx: 7,
    });
    expect(rectGridParamsFrom({ rows: 2.9, cols: 1e6 })).toMatchObject({
      rows: 2,
      cols: INSERT_SHAPE_LIMITS.maxCount,
    });
    expect(polarGridParamsFrom({ rings: -3, radials: 0 })).toMatchObject({
      rings: 0,
      radials: 0,
    });
    expect(spiralParamsFrom({ segmentsPerTurn: 1, turns: 999 })).toMatchObject({
      segmentsPerTurn: 2,
      turns: INSERT_SHAPE_LIMITS.maxTurns,
    });
  });

  describe("against the real engine (F1)", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      await h.load(F1_MULTI_SHAPE.bytes());
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());

    const runCommand = async (id: string) => {
      const command = commandFor(h, id);
      await command.handler(undefined, undefined);
    };

    it("insertArc lands one open path with the arc's anchors", async () => {
      const before = await leafIds(h);
      await runCommand(INSERT_ARC_COMMAND_ID);
      const after = await leafIds(h);
      expect(after.length).toBe(before.length + 1);
      const createdId = after.find((id) => !before.includes(id))!;
      const table = await h.host.document.pathAnchors({
        kind: "polygon",
        id: createdId,
      } as never);
      expect(table).not.toBeNull();
      expect(table!.anchors).toHaveLength(4);
      expect(table!.subpathOpen?.[0]).toBe(true);
      // The arc starts on the ellipse: (cx+rx, cy) = (300, 200).
      expect(table!.anchors[0].anchor[0]).toBeCloseTo(300);
      expect(table!.anchors[0].anchor[1]).toBeCloseTo(200);
    });

    it("insertSpiral lands one open 25-anchor path", async () => {
      const before = await leafIds(h);
      await runCommand(INSERT_SPIRAL_COMMAND_ID);
      const after = await leafIds(h);
      expect(after.length).toBe(before.length + 1);
      const createdId = after.find((id) => !before.includes(id))!;
      const table = await h.host.document.pathAnchors({
        kind: "polygon",
        id: createdId,
      } as never);
      expect(table!.anchors).toHaveLength(25);
      expect(table!.subpathOpen?.[0]).toBe(true);
    });

    it("insertRectGrid lands 10 line paths in ONE undo step", async () => {
      const before = await leafIds(h);
      await runCommand(INSERT_RECT_GRID_COMMAND_ID);
      const after = await leafIds(h);
      expect(after.length).toBe(before.length + 10);
      // One batch = one undo returns the WHOLE grid.
      await h.host.document.undo();
      expect((await leafIds(h)).length).toBe(before.length);
    });

    it("insertPolarGrid lands 3 closed rings + 6 open spokes", async () => {
      const before = await leafIds(h);
      await runCommand(INSERT_POLAR_GRID_COMMAND_ID);
      const after = await leafIds(h);
      expect(after.length).toBe(before.length + 9);
      const created = after.filter((id) => !before.includes(id));
      let closed = 0;
      let open = 0;
      for (const id of created) {
        const table = await h.host.document.pathAnchors({
          kind: "polygon",
          id,
        } as never);
        if (table?.subpathOpen?.[0]) open++;
        else closed++;
      }
      expect(closed).toBe(3);
      expect(open).toBe(6);
    });
  });
});
