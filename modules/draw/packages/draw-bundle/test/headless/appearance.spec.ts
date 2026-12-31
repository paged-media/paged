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

// What an older Draw kept beside an item becomes the item's own when the
// document opens (engine ADR 1559), through the real engine: in one undo step,
// once, and as part of opening. [frames-paths.native-appearance]
// [plugin-draw.appearance]

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ElementId } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { drawBundle, installOlderDrawConversion } from "../../src";
import { F1_MULTI_SHAPE } from "../fixtures/corpus";
import { layersOf, leaveOldStack, type OldStack } from "./layers";
import { openHost } from "./host";

/** A document an older paged.draw saved with a group-baked stack. */
const LEGACY_BAKE = join(
  import.meta.dir,
  "../fixtures/legacy/appearance-bake.idml",
);
const CARRIER = { kind: "rectangle", id: "urect" } as ElementId;
const RECT = {
  kind: "rectangle",
  id: F1_MULTI_SHAPE.ids.rectangle!,
} as ElementId;

const STACK: OldStack = {
  fills: [
    { color: "Color/Black", tint: 40, opacity: 50, blendMode: "Multiply" },
    { color: "Color/Paper", opacity: 80 },
  ],
  strokes: [
    { color: "Color/Black", weight: 8 },
    { color: "Color/Paper", weight: 2 },
  ],
};
const DRAWN = ["fill", "frameFill", "stroke", "frameStroke"];

describe("an older appearance on opening [frames-paths.native-appearance]", () => {
  let h: HeadlessHost;
  beforeAll(async () => {
    h = await openHost();
    h.loadBundle(drawBundle);
  });
  afterAll(() => h?.dispose());
  beforeEach(async () => {
    await h.load(F1_MULTI_SHAPE.bytes());
  });

  const kinds = async (id = RECT) =>
    (await layersOf(h.host, id)).map((l) => l.kind);
  const kept = async (id = RECT) =>
    (await h.host.document.getMetadata(id))?.data as
      Record<string, unknown> | undefined;

  it("a stack in an item's label becomes its fills and strokes, in one undo step, once", async () => {
    await leaveOldStack(h.host, RECT, STACK);
    const before = (await h.host.document.undoLog()).undoLen;
    const m = installOlderDrawConversion(h.host);
    await m.idle();
    m.dispose();
    expect(await kinds()).toEqual(DRAWN);
    expect((await kept())?.appearance).toBeUndefined();
    expect((await h.host.document.undoLog()).undoLen).toBe(before + 1);

    // Nothing is left to convert.
    const again = installOlderDrawConversion(h.host);
    await again.idle();
    again.dispose();
    expect((await h.host.document.undoLog()).undoLen).toBe(before + 1);

    await h.host.document.undo();
    expect((await kept())?.appearance).toEqual(STACK);
    expect(await kinds()).toEqual([]);
  });

  it("a stack drawn as a group of paths is taken back into its item", async () => {
    await h.load(new Uint8Array(readFileSync(LEGACY_BAKE)));
    const baked = async () =>
      (await kept(CARRIER))?.appearanceBake !== undefined;
    const deadline = Date.now() + 10_000;
    while ((await baked()) && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 20));
    expect(await baked()).toBe(false);
    expect(await kinds(CARRIER)).toContain("fill");
    expect(await kinds(CARRIER)).toContain("frameFill");
    expect(JSON.stringify(await h.host.document.tree())).not.toContain(
      '"group"',
    );
    // One undo step gives the older document back as it was.
    await h.host.document.undo();
    expect(await baked()).toBe(true);
    expect(JSON.stringify(await h.host.document.tree())).toContain('"group"');
  });

  it("the migration runs as part of opening the document", async () => {
    await leaveOldStack(h.host, RECT, STACK);
    // Editor ADR 1203, amendment 3: its writes run inside whileOpening, so
    // a document that read as its file still does after it. The flow writes
    // through the host kept on the document on screen (`hostHere`).
    let scopes = 0;
    let writesInside = 0;
    const restore: (() => void)[] = [];
    const spy = (doc: typeof h.host.document) => {
      const own = Object.getOwnPropertyDescriptor(doc, "whileOpening");
      if (own?.value?.spied) return;
      const door = doc.whileOpening!.bind(doc);
      restore.push(() =>
        own
          ? Object.defineProperty(doc, "whileOpening", own)
          : delete (doc as { whileOpening?: unknown }).whileOpening,
      );
      doc.whileOpening = Object.assign(
        async <T>(writes: () => Promise<T>) => {
          scopes += 1;
          try {
            return await door(writes);
          } finally {
            scopes -= 1;
          }
        },
        { spied: true },
      );
    };
    spy(h.host.document);
    const forDocument = h.host.forDocument!;
    restore.push(() => (h.host.forDocument = forDocument));
    h.host.forDocument = (id) => {
      const kept = forDocument.call(h.host, id);
      if (kept) spy(kept.document);
      return kept;
    };
    const off = h.host.document.onDidChange(() => {
      if (scopes > 0) writesInside += 1;
    });
    const m = installOlderDrawConversion(h.host);
    await m.idle();
    m.dispose();
    off.dispose();
    for (const undo of restore.reverse()) undo();
    expect(writesInside).toBeGreaterThan(0);
    expect(await kinds()).toEqual(DRAWN);
  });
});
