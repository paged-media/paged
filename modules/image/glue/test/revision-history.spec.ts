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

// Which stored revisions stay (image ADR 491): the ones an item names,
// always; the ones only undo reaches, within a byte budget, oldest first.

import { describe, expect, it } from "bun:test";

import {
  committedFrames,
  createRevisionCollector,
} from "../src/revision-history";
import { checkSessions } from "../src/session-health";
import { blobPath, MARKER_KEY } from "../src/session-store";

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

/** A document of parts and labelled frames. `hidden`: the records an item
 *  off the pages names, which only the engine sees. */
function documentOf(hidden: string[] = []) {
  const store = new Map<string, Uint8Array>();
  const frames = new Map<string, string>();
  const calls = { trees: 0, reads: [] as string[] };
  const found: Record<string, unknown[]> = {};
  const host = {
    log: { debug() {}, warn() {} },
    diagnostics: { set: (k: string, d: unknown[]) => void (found[k] = d) },
    document: {
      activeId: () => null,
      async tree() {
        calls.trees++;
        return [
          {
            id: null,
            children: [...frames].map(([id, record]) => ({
              id: { kind: "rectangle", id },
              pluginMetadata: [
                {
                  key: MARKER_KEY,
                  value: JSON.stringify({ v: 2, data: { rev: 1, record } }),
                },
              ],
            })),
          },
        ];
      },
    },
    parts: {
      list: async (prefix = "") =>
        [...store.keys()].filter((k) => k.startsWith(prefix)),
      read: async (p: string) => {
        calls.reads.push(p);
        return store.get(p) ?? null;
      },
      delete: async (p: string) => {
        if (hidden.includes(p) || [...frames.values()].includes(p))
          return false;
        return store.delete(p);
      },
    },
  };
  /** Revision `rev` of `frame`: `own` bytes of its own, and `shared`. */
  const revision = (
    frame: string,
    rev: number,
    own: number,
    shared: string[] = [],
    sizes = true,
  ) => {
    const sha = `${frame}-${rev}`;
    store.set(blobPath(sha), new Uint8Array(own));
    for (const s of shared)
      if (!store.has(blobPath(s))) store.set(blobPath(s), new Uint8Array(10));
    const path = `f/${frame}/r${rev}-${"0".repeat(15)}${rev % 10}.json`;
    store.set(
      path,
      enc({
        v: 1,
        width: 1,
        height: 1,
        manifest: sha,
        buffers: shared,
        baked: "x",
        ...(sizes ? { sizes: [own, ...shared.map(() => 10)] } : {}),
      }),
    );
    return path;
  };
  return { host: host as never, store, frames, calls, found, revision };
}

const stored = (d: ReturnType<typeof documentOf>) => [...d.store.keys()].sort();

describe("which revisions go", () => {
  it("none while they fit, however many there are, without reading the document", async () => {
    const d = documentOf();
    const collect = createRevisionCollector();
    for (let rev = 1; rev <= 100; rev++) {
      d.frames.set("u1", d.revision("u1", rev, 1, ["shared"]));
      expect(await collect(d.host, 1000)).toEqual({ records: 0, buffers: 0 });
    }
    expect(d.calls.trees).toBe(0);
    expect(d.calls.reads.some((p) => p.startsWith("px/"))).toBe(false);
  });

  it("over the budget the oldest history goes, with the buffers only it named", async () => {
    const d = documentOf();
    const collect = createRevisionCollector();
    const paths: string[] = [];
    for (let rev = 1; rev <= 4; rev++) {
      paths.push(d.revision("u1", rev, 100, ["shared"]));
      d.frames.set("u1", paths.at(-1)!);
      await collect(d.host, 1000);
    }
    // Revision 4 is named; 3 and 2 fit in 200 bytes, 1 does not.
    expect(await collect(d.host, 200)).toEqual({ records: 1, buffers: 1 });
    expect(stored(d)).toEqual(
      [
        ...paths.slice(1),
        blobPath("u1-2"),
        blobPath("u1-3"),
        blobPath("u1-4"),
        blobPath("shared"),
      ].sort(),
    );
  });

  it("the order is that of the commits, across frames", async () => {
    const d = documentOf();
    const collect = createRevisionCollector();
    const a = [1, 2, 3].map((r) => d.revision("a", r, 100));
    await collect(d.host, 1000);
    // Frame b's first revision is newer than a's third.
    const b = d.revision("b", 1, 100);
    expect(await collect(d.host, 100)).toEqual({ records: 3, buffers: 3 });
    expect(stored(d)).toEqual([b, blobPath("b-1")].sort());
    expect(a.some((p) => d.store.has(p))).toBe(false);
  });

  it("a revision a copy names stays, on a page and off it", async () => {
    const seen = documentOf();
    const first = seen.revision("u1", 1, 500, ["layer"]);
    seen.frames.set("copy", first);
    seen.frames.set("u1", seen.revision("u1", 2, 500));
    expect(await createRevisionCollector()(seen.host, 0)).toEqual({
      records: 0,
      buffers: 0,
    });
    expect(seen.store.has(blobPath("layer"))).toBe(true);

    // On a parent page: the tree does not list it, the engine keeps it.
    const probe = documentOf();
    const record = probe.revision("u1", 1, 500, ["layer"]);
    const off = documentOf([record]);
    off.revision("u1", 1, 500, ["layer"]);
    off.frames.set("u1", off.revision("u1", 2, 500));
    expect(await createRevisionCollector()(off.host, 0)).toEqual({
      records: 0,
      buffers: 0,
    });
    expect(off.store.has(blobPath("u1-1"))).toBe(true);
    expect(off.store.has(blobPath("layer"))).toBe(true);
  });

  it("one unreadable record keeps everything", async () => {
    const d = documentOf();
    d.revision("u1", 1, 500);
    d.revision("u1", 2, 500);
    d.store.set("f/u9/r1.json", new TextEncoder().encode("{"));
    const before = stored(d);
    expect(await createRevisionCollector()(d.host, 0)).toEqual({
      records: 0,
      buffers: 0,
    });
    expect(stored(d)).toEqual(before);
    d.store.set("f/u9/r1.json", enc({ v: 999 }));
    await createRevisionCollector()(d.host, 0);
    expect(stored(d)).toEqual(before);
  });

  it("a record without sizes, from an older version, is weighed once", async () => {
    const d = documentOf();
    const collect = createRevisionCollector();
    d.revision("u1", 1, 100, [], false);
    await collect(d.host, 1000);
    await collect(d.host, 1000);
    expect(d.calls.reads.filter((p) => p.startsWith("px/"))).toHaveLength(1);
  });
});

describe("what is wrong with the stored layers", () => {
  it("is said when the document opens, and nothing is changed", async () => {
    const d = documentOf();
    d.frames.set("fine", d.revision("fine", 1, 10));
    d.frames.set("lost", "f/lost/r1.json");
    const holed = d.revision("holed", 1, 10);
    d.store.delete(blobPath("holed-1"));
    d.frames.set("holed", holed);
    d.frames.set("newer", "f/newer/r1.json");
    d.store.set("f/newer/r1.json", enc({ v: 999 }));
    const before = stored(d);
    await checkSessions(d.host);
    expect(d.found["stored-layers"]).toEqual([
      {
        severity: "warning",
        message: expect.stringMatching(/layers of 2 pictures are missing/),
        source: "lost, holed",
      },
      {
        severity: "warning",
        message: expect.stringMatching(/layers of a picture cannot be read/),
        source: "newer",
      },
    ]);
    expect(stored(d)).toEqual(before);
    expect(await committedFrames(d.host)).toHaveLength(4);
  });
});
