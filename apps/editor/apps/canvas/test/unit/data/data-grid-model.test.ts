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

// Editor ADR 291 — the Data panel's model: the SQL the grid asks the data
// service for, the header-click sort, and grouping.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  countSql,
  gridGroups,
  gridRows,
  gridSql,
  nextSort,
  sqlLiteral,
} from "../../../src/panels/data/data-grid-model";
import type {
  FilterRow,
  SortKey,
} from "../../../src/panels/data/data-grid-model";

// The view cases the engine replays too (data ADR 568): a view saved from the
// grid gives the records the grid showed.
const VIEW_CASES = JSON.parse(
  readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      "../../../../../../../modules/data/conformance/views/cases.json",
    ),
    "utf8",
  ),
) as {
  cases: {
    name: string;
    filter: FilterRow[];
    match: "all" | "any";
    sort: SortKey[];
    clauses: string;
  }[];
};

describe("the grid writes a view's clauses as the engine does [editor-shell.data-panel]", () => {
  test.each(VIEW_CASES.cases.map((c) => [c.name, c] as const))(
    "%s",
    (_name, c) => {
      expect(gridSql("t", c.filter, c.match, c.sort)).toBe(
        `SELECT * FROM "t"${c.clauses}`,
      );
    },
  );
});

describe("the Data panel's queries [editor-shell.data-panel]", () => {
  test("a table, filtered all or any, sorted", () => {
    expect(gridSql("products", [], "all", [])).toBe('SELECT * FROM "products"');
    expect(
      gridSql(
        "products",
        [
          { field: "price", op: ">", value: "10" },
          { field: "name", op: "contains", value: "Pro" },
          { field: "note", op: "blank", value: "" },
        ],
        "any",
        [
          { field: "cat", desc: false },
          { field: "price", desc: true },
        ],
      ),
    ).toBe(
      `SELECT * FROM "products" WHERE "price" > 10 OR instr(lower(CAST("name" AS TEXT)), lower('Pro')) > 0 OR ("note" IS NULL OR "note" = '') ORDER BY "cat", "price" DESC`,
    );
    expect(sqlLiteral("O'Brien")).toBe("'O''Brien'");
    expect(gridSql('we"ird', [], "all", [])).toBe('SELECT * FROM "we""ird"');
  });

  test("a header click sorts; shift-click sorts within", () => {
    let s = nextSort([], "a", false);
    expect(s).toEqual([{ field: "a", desc: false }]);
    s = nextSort(s, "a", false);
    expect(s).toEqual([{ field: "a", desc: true }]);
    s = nextSort(s, "b", true);
    expect(s).toEqual([
      { field: "a", desc: true },
      { field: "b", desc: false },
    ]);
    s = nextSort(s, "b", true);
    expect(s[1]).toEqual({ field: "b", desc: true });
    expect(nextSort(s, "c", false)).toEqual([{ field: "c", desc: false }]);
  });

  test("the count is the store's, of the same records; grouped, one per value", () => {
    const f: FilterRow[] = [{ field: "price", op: ">", value: "10" }];
    expect(countSql("products", [], "all", null)).toBe(
      'SELECT count(*) AS n FROM "products"',
    );
    expect(countSql("products", f, "all", null)).toBe(
      'SELECT count(*) AS n FROM "products" WHERE "price" > 10',
    );
    expect(countSql("products", f, "all", "cat")).toBe(
      'SELECT "cat", count(*) AS n FROM "products" WHERE "price" > 10 GROUP BY "cat" ORDER BY "cat"',
    );
  });

  test("grouped rows: a header per value with its count; a closed group hides its records", () => {
    // No value and an empty text are shown alike: one group.
    const groups = gridGroups([null, "", "A", "B"], [1, 1, 2, 1]);
    expect(groups).toEqual([
      { value: "", count: 2 },
      { value: "A", count: 2 },
      { value: "B", count: 1 },
    ]);
    const all = (closed: string[]) => {
      const rows = gridRows(groups, 5, new Set(closed));
      return Array.from({ length: rows.length }, (_, i) => rows.at(i));
    };
    expect(all([])).toEqual([
      { kind: "group", value: "", count: 2, open: true },
      { kind: "record", index: 0 },
      { kind: "record", index: 1 },
      { kind: "group", value: "A", count: 2, open: true },
      { kind: "record", index: 2 },
      { kind: "record", index: 3 },
      { kind: "group", value: "B", count: 1, open: true },
      { kind: "record", index: 4 },
    ]);
    expect(all(["", "A"])).toEqual([
      { kind: "group", value: "", count: 2, open: false },
      { kind: "group", value: "A", count: 2, open: false },
      { kind: "group", value: "B", count: 1, open: true },
      { kind: "record", index: 4 },
    ]);
    const flat = gridRows(null, 2, new Set());
    expect([flat.length, flat.at(0), flat.at(1), flat.at(2)]).toEqual([
      2,
      { kind: "record", index: 0 },
      { kind: "record", index: 1 },
      undefined,
    ]);
    expect(gridRows([], 0, new Set()).length).toBe(0);
  });
});
