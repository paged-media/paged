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

// TRUE JOIN conformance — `joinPaths` and `closePath` through the engine
// wasm the harness boots. Pins:
//   (1) WELD: two open paths + `Path: Join` → one element (leaf count
//       drops by 1, the other element's anchors are merged into the
//       survivor); ONE undo brings both back;
//   (2) CLOSE: an open path + `Path: Close path` → `subpathOpen` false;
//       ONE undo reopens it;
//   (3) what the engine refuses changes nothing.

import { describe, expect, it, beforeAll, afterAll } from "bun:test";

import type {
  CommandContribution,
  ElementId,
  Mutation,
  MutationOutcome,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { drawBundle, JOIN_COMMAND_ID, CLOSE_PATH_COMMAND_ID } from "../../src";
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

describe("draw conformance — true join (protocol v56 closePath / joinPaths)", () => {
  describe("against the real engine", () => {
    let h: HeadlessHost;

    beforeAll(async () => {
      h = await openHost();
      await h.load(F1_MULTI_SHAPE.bytes());
      h.loadBundle(drawBundle);
    });
    afterAll(() => h?.dispose());

    const insertOpenPath = async (
      points: ReadonlyArray<[number, number]>,
    ): Promise<ElementId> => {
      const outcome = await h.host.document.mutate({
        op: "insertPath",
        args: {
          pageId: F1_MULTI_SHAPE.pageId,
          anchors: points.map((p) => ({ anchor: p, left: p, right: p })),
          open: true,
        },
      } as Mutation);
      expect(outcome.applied).toBe(true);
      const created = (outcome as Extract<MutationOutcome, { applied: true }>)
        .createdId;
      expect(created).not.toBeNull();
      return created!;
    };

    it("WELD — two open paths join into ONE element; one undo restores both", async () => {
      const a = await insertOpenPath([
        [100, 100],
        [200, 100],
      ]);
      const b = await insertOpenPath([
        [260, 100],
        [340, 100],
      ]);
      const before = await leafIds(h);
      expect(before).toContain(a.id);
      expect(before).toContain(b.id);

      await h.host.selection.set([a, b]);
      await commandFor(h, JOIN_COMMAND_ID).handler(undefined);

      const after = await leafIds(h);
      // Leaf count drops by one and the OTHER element is the one gone.
      expect(after.length).toBe(before.length - 1);
      expect(after).toContain(a.id);
      expect(after).not.toContain(b.id);

      // The survivor carries both contours' anchors on ONE open path
      // (the endpoints are apart → an implicit straight edge, no merge).
      const welded = await h.host.document.pathAnchors(a);
      expect(welded).not.toBeNull();
      expect(welded!.anchors).toHaveLength(4);
      expect(welded!.subpathStarts).toEqual([0]);
      expect(welded!.subpathOpen?.[0]).toBe(true);
      const xs = welded!.anchors.map((p) => p.anchor[0]).sort((l, r) => l - r);
      expect(xs).toEqual([100, 200, 260, 340]);

      // ONE undo is the faithful inverse: both elements, both tables.
      await h.host.document.undo();
      const restored = await leafIds(h);
      expect(restored.length).toBe(before.length);
      expect(restored).toContain(b.id);
      expect((await h.host.document.pathAnchors(a))!.anchors).toHaveLength(2);
      expect((await h.host.document.pathAnchors(b))!.anchors).toHaveLength(2);
    });

    it("CLOSE — an open path closes; one undo reopens it", async () => {
      const c = await insertOpenPath([
        [400, 400],
        [500, 400],
        [500, 500],
      ]);
      expect((await h.host.document.pathAnchors(c))!.subpathOpen?.[0]).toBe(
        true,
      );

      await h.host.selection.set([c]);
      await commandFor(h, CLOSE_PATH_COMMAND_ID).handler(undefined);

      const closed = await h.host.document.pathAnchors(c);
      expect(closed!.subpathOpen?.[0]).toBe(false);
      // Closing an apart-endpoint contour adds the implicit straight
      // edge — the anchor count is unchanged.
      expect(closed!.anchors).toHaveLength(3);

      await h.host.document.undo();
      expect((await h.host.document.pathAnchors(c))!.subpathOpen?.[0]).toBe(
        true,
      );
    });

    it("a 1-element Join CLOSES the path too (the same v56 op)", async () => {
      const d = await insertOpenPath([
        [300, 600],
        [400, 600],
        [400, 700],
      ]);
      await h.host.selection.set([d]);
      await commandFor(h, JOIN_COMMAND_ID).handler(undefined);
      expect((await h.host.document.pathAnchors(d))!.subpathOpen?.[0]).toBe(
        false,
      );
      await h.host.document.undo();
      expect((await h.host.document.pathAnchors(d))!.subpathOpen?.[0]).toBe(
        true,
      );
    });

    it("an honest engine REFUSAL is a no-op, the document left alone", async () => {
      // A rectangle is bounds-based (no anchor table) — closePath has
      // nothing to close.
      const rect = {
        kind: "rectangle",
        id: F1_MULTI_SHAPE.ids.rectangle!,
      } as ElementId;
      const before = await leafIds(h);
      await h.host.selection.set([rect]);
      await expect(
        commandFor(h, CLOSE_PATH_COMMAND_ID).handler(undefined),
      ).resolves.toBeUndefined();
      expect((await leafIds(h)).length).toBe(before.length);
    });
  });
});
