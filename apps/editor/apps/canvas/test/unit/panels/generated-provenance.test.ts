/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The reading of a data merge's frame labels behind Generated pages
// (Direct Layout 23.02; `generated-provenance.ts`): what a label names, a
// page's records and the pages each is on, and a label's key typed as the
// query keys its records. The panel against the real engine is
// test/panels/generated-pages.dom.test.tsx.

import { describe, expect, test } from "bun:test";

import type { ElementId } from "@paged-media/client";

import {
  pageProvenance,
  pageRun,
  readMergeLabel,
  recordKeyOf,
  type GeneratedItem,
} from "../../../src/panels/data/generated-provenance";

const label = (data: Record<string, unknown>) => JSON.stringify({ v: 1, data });

describe("a merge label", () => {
  test("names the merge, the query, the key and the revision", () => {
    expect(
      readMergeLabel(
        label({
          kind: "merge",
          merge: "m",
          query: "q",
          record: 0,
          key: "B",
          revision: 3,
          frame: 0,
          createdPage: true,
        }),
      ),
    ).toEqual({ merge: "m", query: "q", key: "B", revision: 3, record: 0 });
  });

  test("written before keys, it names no record: only a row", () => {
    expect(
      readMergeLabel(label({ kind: "merge", merge: "m", record: 4, frame: 0 })),
    ).toEqual({
      merge: "m",
      query: null,
      key: null,
      revision: null,
      record: 4,
    });
  });

  test("a binding label or a value that is no envelope is not a merge label", () => {
    expect(readMergeLabel(label({ oid: "pd-1", bind: [] }))).toBeNull();
    expect(readMergeLabel("not json")).toBeNull();
    expect(readMergeLabel(null)).toBeNull();
  });
});

describe("a page's provenance", () => {
  const id = (n: number) => ({ kind: "rectangle", id: `u${n}` }) as ElementId;
  const item = (
    n: number,
    key: string | null,
    query: string | null = "q",
  ): GeneratedItem => ({
    id: id(n),
    label: { merge: "m", query, key, revision: 2, record: n },
  });

  test("its records by key, each with every page it is on; keyless objects count but name none", () => {
    const placed = [
      { item: item(1, "F06"), page: 5 },
      { item: item(2, "F06"), page: 6 },
      { item: item(3, null), page: 6 },
      { item: item(4, "F07"), page: 6 },
      { item: item(5, "F07"), page: 9 },
    ];
    expect(pageProvenance(placed, 6)).toEqual({
      items: [id(2), id(3), id(4)],
      query: "q",
      records: [
        { query: "q", key: "F06", revision: 2, pages: [5, 6] },
        { query: "q", key: "F07", revision: 2, pages: [6, 9] },
      ],
    });
    expect(pageProvenance(placed, 0)).toEqual({
      items: [],
      query: null,
      records: [],
    });
    expect(pageProvenance(placed, -1).items).toEqual([]);
  });

  test("pages as a run or each", () => {
    const name = (i: number) => String(i + 1);
    expect(pageRun([6], name)).toBe("7");
    expect(pageRun([5, 6], name)).toBe("6–7");
    expect(pageRun([1, 4], name)).toBe("2, 5");
    expect(pageRun([], name)).toBe("");
  });
});

describe("a label's key, as the query keys its records", () => {
  const schema = {
    fields: [
      { name: "sku", ty: "text" },
      { name: "n", ty: "int" },
      { name: "on", ty: "bool" },
    ],
  };

  test("one key field takes the text, typed as the field", () => {
    expect(recordKeyOf("021", { key: ["sku"], schema })).toEqual({
      sku: "021",
    });
    expect(recordKeyOf("21", { key: ["n"], schema })).toEqual({ n: 21 });
  });

  test("several take a JSON array of texts, one per field", () => {
    expect(
      recordKeyOf(JSON.stringify(["A-1", "7", "true"]), {
        key: ["sku", "n", "on"],
        schema,
      }),
    ).toEqual({ sku: "A-1", n: 7, on: true });
    expect(
      recordKeyOf(JSON.stringify(["A-1"]), { key: ["sku", "n"], schema }),
    ).toBeNull();
    expect(recordKeyOf("A-1", { key: ["sku", "n"], schema })).toBeNull();
  });

  test("a query without key fields names no record", () => {
    expect(recordKeyOf("F06", { schema })).toBeNull();
    expect(recordKeyOf("F06", { key: [], schema })).toBeNull();
  });
});
