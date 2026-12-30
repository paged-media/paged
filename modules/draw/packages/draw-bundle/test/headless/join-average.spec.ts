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

// Phase 4c conformance — Average over open-path endpoints, and the
// endpoint PLANNERS that are now the pre-v56 FALLBACK lane for Join
// (the real `joinPaths`/`closePath` weld has its own spec —
// conformance/path-weld.spec.ts). Asserts (1) the pure planners'
// shapes, (2) the exact batch wire sequence the pathPointSet commands
// emit, and (3) the moves applied at the REAL engine (handles ride
// along — the apply layer drags both handles with the anchor) with undo
// round-trips, driven through the recorded command handlers. The Join
// command's engine behaviour here is the REAL weld, because the booted
// engine has the ops.

import { describe, expect, it, beforeAll, afterAll } from "bun:test";

import type { CommandContribution, ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { drawBundle, JOIN_COMMAND_ID, AVERAGE_COMMAND_ID } from "../../src";
import { F1_MULTI_SHAPE } from "../fixtures/corpus";
import { liveTable } from "../replay";
import { openHost } from "./host";

const POLY = { kind: "polygon", id: F1_MULTI_SHAPE.ids.polygon! } as ElementId;
const LINE = {
  kind: "graphicLine",
  id: F1_MULTI_SHAPE.ids.graphicLine!,
} as ElementId;
const RECT = {
  kind: "rectangle",
  id: F1_MULTI_SHAPE.ids.rectangle!,
} as ElementId;

function commandFor(h: HeadlessHost, id: string): CommandContribution {
  const rec = h.contributions.find((c) => c.kind === "command" && c.id === id);
  if (!rec) throw new Error(`no command recorded for ${id}`);
  return rec.value as CommandContribution;
}

describe("draw conformance — join/average endpoints (Phase 4c)", () => {
  describe("against the real engine (recorded handlers, undo round-trips)", () => {
    let h: HeadlessHost;
    const polyRef = { kind: "polygon", id: F1_MULTI_SHAPE.ids.polygon! };
    const lineRef = {
      kind: "graphicLine",
      id: F1_MULTI_SHAPE.ids.graphicLine!,
    };

    beforeAll(async () => {
      h = await openHost();
      await h.load(F1_MULTI_SHAPE.bytes());
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());

    it("Average on the open polygon lands both endpoints at the midpoint; undo restores", async () => {
      const before = await liveTable(h.host, polyRef);
      const first = before.anchors[0].anchor;
      const last = before.anchors[before.anchors.length - 1].anchor;
      const mid: [number, number] = [
        (first[0] + last[0]) / 2,
        (first[1] + last[1]) / 2,
      ];
      await h.host.selection.set([POLY]);
      await commandFor(h, AVERAGE_COMMAND_ID).handler(undefined);
      const after = await liveTable(h.host, polyRef);
      expect(after.anchors[0].anchor).toEqual(mid);
      expect(after.anchors[after.anchors.length - 1].anchor).toEqual(mid);
      // One batch = ONE undo step restores both endpoints.
      await h.host.document.undo();
      const restored = await liveTable(h.host, polyRef);
      expect(restored.anchors).toEqual(before.anchors);
    });

    it("Join across polygon + line WELDS them into one element (v56); undo restores both", async () => {
      const beforePoly = await liveTable(h.host, polyRef);
      const beforeLine = await liveTable(h.host, lineRef);
      await h.host.selection.set([POLY, LINE]);
      await commandFor(h, JOIN_COMMAND_ID).handler(undefined);

      // The engine carries `joinPaths` (protocol v56), so this is the
      // REAL weld: the line element is gone and its anchors now live on
      // the polygon (the first-selected survivor).
      expect(await h.host.document.pathAnchors(LINE)).toBeNull();
      const afterPoly = await liveTable(h.host, polyRef);
      expect(afterPoly.anchors.length).toBe(
        beforePoly.anchors.length + beforeLine.anchors.length,
      );

      // ONE undo is the faithful inverse — both elements, both tables.
      await h.host.document.undo();
      expect((await liveTable(h.host, lineRef)).anchors).toEqual(
        beforeLine.anchors,
      );
      expect((await liveTable(h.host, polyRef)).anchors).toEqual(
        beforePoly.anchors,
      );
    });

    it("a selection the engine cannot weld no-ops (rectangle is bounds-based — B-13 finding b)", async () => {
      const before = await liveTable(h.host, polyRef);
      await h.host.selection.set([RECT, POLY]);
      await expect(
        commandFor(h, JOIN_COMMAND_ID).handler(undefined),
      ).resolves.toBeUndefined();
      expect((await liveTable(h.host, polyRef)).anchors).toEqual(
        before.anchors,
      );
    });
  });
});
