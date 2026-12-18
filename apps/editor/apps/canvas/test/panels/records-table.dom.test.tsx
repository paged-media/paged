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

// The Records table (paged.data; Direct Layout 22.06, editor ADR 291): over
// a query that names its records by a key, the selected record is held by
// its key through a filter and a refresh of the source in another order;
// the output set is the query's records whatever the filter shows; the key
// column stays in view; and a selected record the data no longer has is
// said to be gone.

import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import type {
  DataService,
  DataTableInfo,
  ProviderRecordSet,
} from "@paged-media/plugin-api";
import { createDataRegistry } from "@paged-media/plugin-sdk";
import { createEditorScope, setDataDoorSource } from "@paged-media/shell";

import { DataPanel } from "../../src/panels/data/data-panel";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

type Row = Record<string, string | number>;
const FIELDS = [
  { name: "stock", ty: "text" },
  { name: "id", ty: "text" },
  { name: "gsm", ty: "int" },
  { name: "in_stock", ty: "text" },
];
const STOCKS = ["Cotton", "Linen", "Vellum", "Kraft", "Bond", "Laid"];

/** 24 paper stocks, 001 to 024; six are out of stock (every fourth). */
function stocks(): Row[] {
  return Array.from({ length: 24 }, (_, i) => ({
    stock: `${STOCKS[i % STOCKS.length]!} ${i + 1}`,
    id: String(i + 1).padStart(3, "0"),
    gsm: 80 + i * 5,
    in_stock: i % 4 === 3 ? "no" : "yes",
  }));
}

const TABLE: DataTableInfo = {
  name: "stocks",
  kind: "query",
  schema: { fields: FIELDS },
  rowCount: 24,
  revision: "1",
  writable: false,
  key: ["id"],
};

/** The rows of `rows` that meet `where`: `"f" = 'v'` conditions joined by
 *  AND. */
function where(rows: readonly Row[], sql: string | undefined): Row[] {
  if (!sql) return [...rows];
  const conds = sql.split(" AND ").map((c) => {
    const x = /^"(\w+)" = '(.*)'$/.exec(c);
    if (!x) throw new Error(`the test service does not read: ${c}`);
    return (r: Row) => String(r[x[1]!]) === x[2];
  });
  return rows.filter((r) => conds.every((c) => c(r)));
}

/** `rows` in an ORDER BY's order. */
function order(rows: Row[], sql: string | undefined): Row[] {
  if (!sql) return rows;
  const keys = sql.split(", ").map((k) => {
    const x = /^"(\w+)"( DESC)?$/.exec(k)!;
    return { f: x[1]!, d: !!x[2] };
  });
  return rows.sort((a, b) => {
    for (const k of keys) {
      const c = a[k.f]! < b[k.f]! ? -1 : a[k.f]! > b[k.f]! ? 1 : 0;
      if (c) return k.d ? -c : c;
    }
    return 0;
  });
}

/** Runs the SQL the Records table writes over `rows`: `SELECT *` or
 *  `count(*) AS n` FROM "stocks", an optional WHERE, an ORDER BY, a LIMIT
 *  window; or where a record stands in a filtered, sorted view (the
 *  position query, numbered by `row_number()`). */
function run(rows: readonly Row[], sql: string): ProviderRecordSet {
  const at =
    /^SELECT "__at" FROM \(SELECT row_number\(\) OVER \((?:ORDER BY (.*?))?\) - 1 AS "__at", \* FROM "stocks"(?: WHERE (.*?))?\) WHERE (.*)$/s.exec(
      sql,
    );
  if (at) {
    const view = order(where(rows, at[2]), at[1]);
    const hit = where(view, at[3])[0];
    return {
      schema: { fields: [{ name: "__at", ty: "int" }] },
      columns: [hit ? [view.indexOf(hit)] : []],
      rowCount: hit ? 1 : 0,
    };
  }
  const m =
    /^SELECT (count\(\*\) AS n|\*) FROM "stocks"(?: WHERE (.*?))?(?: ORDER BY (.*?))?(?: LIMIT (\d+) OFFSET (\d+))?$/s.exec(
      sql,
    );
  if (!m) throw new Error(`the test service does not read: ${sql}`);
  let out = order(where(rows, m[2]), m[3]);
  if (m[4]) out = out.slice(Number(m[5]), Number(m[5]) + Number(m[4]));
  if (m[1] === "count(*) AS n")
    return {
      schema: { fields: [{ name: "n", ty: "int" }] },
      columns: [[out.length]],
      rowCount: 1,
    };
  return {
    schema: { fields: FIELDS },
    columns: FIELDS.map((f) => out.map((r) => r[f.name]!)),
    rowCount: out.length,
  };
}

/** The data door, serving the stocks; `reload` is what a refresh of the
 *  source reads next. */
function serve() {
  const backend = createDataRegistry();
  const scope = createEditorScope();
  setDataDoorSource(scope, backend);
  let rows = stocks();
  let next = rows;
  let revision = 1;
  const service: DataService = {
    tables: () => [TABLE],
    records: async () => run(rows, 'SELECT * FROM "stocks"'),
    query: async (sql) => run(rows, sql),
    status: async () => [],
    async refresh() {
      rows = next;
      handle.changed({ table: "stocks", revision: String(++revision) });
    },
  };
  let handle!: ReturnType<typeof backend.serve>;
  act(() => {
    handle = backend.serve("media.paged.data", service);
  });
  return {
    scope,
    reload(rowsNext: Row[]) {
      next = rowsNext;
    },
  };
}

const settle = () =>
  act(async () => await new Promise((r) => setTimeout(r, 20)));

describe("Records table", () => {
  test("DL-22.06 — Select record 021 and filter to 18 in-stock records. Refresh the source in a different order. Record 021 stays selected and output still contains 24 records", async () => {
    covers("panel:paged.data");
    const { scope, reload } = serve();
    const h = await mountPanel(DataPanel, {
      id: "paged.data",
      document: "none",
      scope,
    });
    await settle();
    const q = <E extends Element = HTMLElement>(sel: string) =>
      h.root.querySelector<E>(sel);
    const text = (sel: string) => q(sel)?.textContent ?? "";
    const ids = () =>
      [...h.root.querySelectorAll("[data-data-row]")].map(
        (r) => r.querySelector("[role='gridcell']")?.textContent,
      );
    const rowOf = (id: string) =>
      [...h.root.querySelectorAll<HTMLElement>("[data-data-row]")].find(
        (r) => r.querySelector("[role='gridcell']")?.textContent === id,
      )!;
    const current = () =>
      [...h.root.querySelectorAll("[data-data-row-current]")].map((r) => ({
        id: r.querySelector("[role='gridcell']")?.textContent,
        at: r.getAttribute("data-data-row"),
      }));
    expect(text("[data-data-count]")).toBe("24 records");
    expect(text("[data-data-output-set]")).toBe("Output set: all 24 records");

    // The key column is frozen: first, and kept in view as the table
    // scrolls sideways.
    const header = q("[data-data-header='id']")!;
    expect(header.getAttribute("data-data-frozen")).toBe("0");
    expect(
      [...h.root.querySelectorAll("[data-data-header]")].map((x) =>
        x.getAttribute("data-data-header"),
      ),
    ).toEqual(["id", "stock", "gsm", "in_stock"]);
    expect(header.style.position).toBe("sticky");
    expect(ids().slice(0, 3)).toEqual(["001", "002", "003"]);
    const cell = rowOf("001").querySelector<HTMLElement>("[role='gridcell']")!;
    expect(cell.style.position).toBe("sticky");
    expect(cell.style.left).toBe("0px");
    expect(q<HTMLInputElement>("[data-data-freeze]")!.checked).toBe(true);
    expect(q("[data-data-freeze]")!.closest("label")!.textContent).toBe(
      "Freeze id",
    );

    // Select record 021.
    fireEvent.click(rowOf("021"));
    await settle();
    expect(current()).toEqual([{ id: "021", at: "20" }]);
    expect(text("[data-data-selected]")).toBe("Record 021 selected");

    // Filter to the 18 in stock: the table shows 18, the output set stays
    // all 24 and says the filter does not change it.
    fireEvent.click(q("[data-data-add-filter]")!);
    const filter = q("[data-data-filter='0']")!;
    fireEvent.change(filter.querySelector("select")!, {
      target: { value: "in_stock" },
    });
    fireEvent.change(filter.querySelector("input")!, {
      target: { value: "yes" },
    });
    await settle();
    expect(text("[data-data-count]")).toBe("18 records");
    expect(ids()).toHaveLength(18);
    expect(current()).toEqual([{ id: "021", at: "15" }]);
    expect(text("[data-data-output-set]")).toBe(
      "Output set: all 24 recordsYour filter changes the table only. All 24 records will publish.",
    );

    // Refresh the source in a different order (heaviest first): record 021
    // stays selected, at its new place; the output still holds 24.
    reload(stocks().reverse());
    await act(async () => q("[data-data-update]")!.click());
    await settle();
    await settle();
    expect(ids()[0]).toBe("023");
    expect(text("[data-data-count]")).toBe("18 records");
    expect(current()).toEqual([{ id: "021", at: "2" }]);
    expect(
      q("[data-data-selected]")!.getAttribute("data-data-selected-place"),
    ).toBe("shown");
    expect(text("[data-data-selected]")).toBe("Record 021 selected");
    expect(
      q("[data-data-output-set]")!.getAttribute("data-data-output-set"),
    ).toBe("24");
    // Arrow down moves on from where 021 stands now.
    fireEvent.keyDown(q("[data-data-grid]")!, { key: "ArrowDown" });
    await settle();
    expect(current()).toEqual([{ id: "019", at: "3" }]);
    fireEvent.keyDown(q("[data-data-grid]")!, { key: "ArrowUp" });
    await settle();
    expect(current()).toEqual([{ id: "021", at: "2" }]);
  });

  test("DL-22.06 — a selected record the filter hides, or the data no longer has, is said so; the frozen key column can be let go", async () => {
    covers("panel:paged.data");
    const { scope, reload } = serve();
    const h = await mountPanel(DataPanel, {
      id: "paged.data",
      document: "none",
      scope,
    });
    await settle();
    const q = (sel: string) => h.root.querySelector<HTMLElement>(sel);
    const rowOf = (id: string) =>
      [...h.root.querySelectorAll<HTMLElement>("[data-data-row]")].find(
        (r) => r.querySelector("[role='gridcell']")?.textContent === id,
      )!;
    fireEvent.click(rowOf("021"));
    await settle();

    // A filter that hides it: still selected, and said to be hidden.
    fireEvent.click(q("[data-data-add-filter]")!);
    const filter = q("[data-data-filter='0']")!;
    fireEvent.change(filter.querySelector("select")!, {
      target: { value: "in_stock" },
    });
    fireEvent.change(filter.querySelector("input")!, {
      target: { value: "no" },
    });
    await settle();
    expect(q("[data-data-count]")!.textContent).toBe("6 records");
    expect(h.root.querySelector("[data-data-row-current]")).toBeNull();
    expect(q("[data-data-selected]")!.textContent).toContain(
      "Record 021 is selected, but your filter hides it.",
    );
    fireEvent.click(q("[data-data-filter='0'] button")!);
    await settle();
    expect(q("[data-data-selected]")!.textContent).toBe("Record 021 selected");

    // The source loses record 021: the table says the key is gone.
    reload(stocks().filter((r) => r.id !== "021"));
    await act(async () => q("[data-data-update]")!.click());
    await settle();
    await settle();
    expect(q("[data-data-count]")!.textContent).toBe("23 records");
    expect(
      q("[data-data-selected]")!.getAttribute("data-data-selected-place"),
    ).toBe("gone");
    expect(q("[data-data-selected]")!.textContent).toContain(
      "Record 021 is no longer in the data",
    );
    expect(q("[data-data-selected]")!.getAttribute("role")).toBe("status");
    fireEvent.click(q("[data-data-selected-clear]")!);
    await settle();
    expect(q("[data-data-selected]")).toBeNull();

    // Unfrozen, the key column goes back to its place among the fields.
    fireEvent.click(q("[data-data-freeze]")!);
    await settle();
    expect(
      [...h.root.querySelectorAll("[data-data-header]")].map((x) =>
        x.getAttribute("data-data-header"),
      ),
    ).toEqual(["stock", "id", "gsm", "in_stock"]);
    expect(q("[data-data-header='id']")!.style.position).toBe("");
  });
});
