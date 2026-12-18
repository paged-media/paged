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

// sheet.plugin.workbook.part (.paged container) — the workbook bytes + name
// round-trip through `host.parts` (the portable home that travels WITH the
// document, vs the per-browser `host.blob`). Pure module test: no engine, no
// session — an in-memory parts store stands in for the container writer.

import { describe, expect, it } from "bun:test";

import {
  readFilterViewsPart,
  readWorkbookPart,
  writeFilterViewsPart,
  writeWorkbookPart,
} from "../src/workbook-part";

import { fakeBundleHost } from "./fake-host";
/** A host exposing just the `parts` door, backed by an in-memory
 *  store (the host normally prepends the plugin namespace; this fake keeps the
 *  relative paths verbatim, which is all the module speaks). */
function partsHost() {
  const store = new Map<string, Uint8Array>();
  const host = fakeBundleHost({
    parts: {
      write: async (p: string, b: Uint8Array) => void store.set(p, b),
      read: async (p: string) => store.get(p) ?? null,
      list: async (prefix?: string) =>
        [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)),
    },
  });
  return { host, store };
}

describe("sheet_plugin_workbook_part", () => {
  it("writes then reads back the workbook bytes + name", async () => {
    const { host, store } = partsHost();
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]); // "PK␃␄" (a zip magic)
    await writeWorkbookPart(host, bytes, "budget.xlsx");

    // Two parts under the namespace-relative paths the module owns.
    expect([...store.keys()].sort()).toEqual([
      "workbook.name",
      "workbook.xlsx",
    ]);

    const back = await readWorkbookPart(host);
    expect(back).not.toBeNull();
    expect(Array.from(back!.bytes)).toEqual(Array.from(bytes));
    expect(back!.name).toBe("budget.xlsx");
  });

  it("returns null when no workbook part is present", async () => {
    const { host } = partsHost();
    expect(await readWorkbookPart(host)).toBeNull();
  });

  it("falls back to a default name when only the bytes part exists", async () => {
    const { host, store } = partsHost();
    // Simulate a part written by a producer that omitted the name part.
    store.set("workbook.xlsx", new Uint8Array([9]));
    const back = await readWorkbookPart(host);
    expect(back!.name).toBe("workbook.xlsx");
  });
});

describe("sheet filter views part", () => {
  it("round-trips the named filter views", async () => {
    const { host } = partsHost();
    expect(await readFilterViewsPart(host)).toEqual([]);
    const views = [{ sheet: 0, name: "east", range: "A1:C6", columns: [] }];
    await writeFilterViewsPart(host, views);
    expect(await readFilterViewsPart(host)).toEqual(views);
  });
});

describe("sheet dataset link part (sheet ADR 535)", () => {
  const link = {
    providerId: "inventory-dataset",
    revision: "8",
    live: false,
    extent: { rows: 4, cols: 2 },
    base: { records: { row_count: 3 }, seeded: [[{ t: "number", v: 4.5 }]] },
  };

  it("round-trips the source relationship with the bytes it was written with", async () => {
    const { host, store } = partsHost();
    const bytes = new Uint8Array([1, 2, 3]);
    await writeWorkbookPart(host, bytes, "inventory-dataset", null, link);
    expect(store.has("dataset.json")).toBe(true);
    expect((await readWorkbookPart(host))!.link).toEqual(link);
  });

  it("a workbook written later without a source reads none", async () => {
    const { host } = partsHost();
    await writeWorkbookPart(host, new Uint8Array([1, 2, 3]), "a", null, link);
    await writeWorkbookPart(host, new Uint8Array([4, 5]), "b.xlsx");
    expect((await readWorkbookPart(host))!.link).toBeNull();
  });

  it("an unreadable or incomplete part is no link", async () => {
    const { host, store } = partsHost();
    const bytes = new Uint8Array([7]);
    await writeWorkbookPart(host, bytes, "a", null, link);
    store.set("dataset.json", new TextEncoder().encode("{not json"));
    expect((await readWorkbookPart(host))!.link).toBeNull();
    await writeWorkbookPart(host, bytes, "a", null, {
      ...link,
      providerId: 7 as never,
    });
    expect((await readWorkbookPart(host))!.link).toBeNull();
  });
});
