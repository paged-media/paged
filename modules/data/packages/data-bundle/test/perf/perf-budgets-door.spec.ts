// PERF BUDGETS — what the Data panel reads. Same rules as
// perf-budgets-commands.spec.ts: counts are pinned as measured, lowered only
// in the commit that earns them, a behaviour assertion beside each.
//
// D1 — the data door at 1 000, 10 000 and 100 000 records (editor ADR 291):
// what the Data panel's grid asks for, over the real store, counted in cells
// that cross from the wasm into JavaScript. A cell is a value the page has to
// hold; the store counts, sorts, filters and groups without handing one out,
// so every budget here is the SAME at the three sizes. Counts, not durations:
// `PERF_SHOW=1` prints the times beside them.

import { describe, expect, it, setDefaultTimeout } from "bun:test";

import { createDataDoor, type DataDoorDeps } from "../../src/data-door";
import { storeHandle, type QueryHandle } from "../../src/query/store";
import {
  BUDGET_TIMEOUT_MS,
  bootCountedEngine,
  productCsv,
  RUN_BUDGETS,
} from "./harness";

setDefaultTimeout(BUDGET_TIMEOUT_MS);

/** The store's handle, counting the cells its record sets hold. */
function countCells(handle: QueryHandle) {
  let cells = 0;
  const counted = (name: "records" | "queryRecords" | "queryWindow") => {
    const read = handle[name]!.bind(handle) as (
      ...args: unknown[]
    ) => Promise<{ columns: readonly (readonly unknown[])[] }>;
    return async (...args: unknown[]) => {
      const rs = await read(...args);
      for (const c of rs.columns) cells += c.length;
      return rs;
    };
  };
  return {
    handle: {
      ...handle,
      records: counted("records"),
      queryRecords: counted("queryRecords"),
      queryWindow: counted("queryWindow"),
    } as unknown as QueryHandle,
    take() {
      const n = cells;
      cells = 0;
      return n;
    },
  };
}

describe.skipIf(!RUN_BUDGETS)(
  "perf budgets — the data door's reads [data.perf.gates]",
  () => {
    it.each([1_000, 10_000, 100_000])(
      "D1 %i records: tables, a count, groups, the first and the last page [data.perf.gates] [editor-shell.data-panel]",
      async (n) => {
        const store = storeHandle((await bootCountedEngine()).raw)!;
        await store.importCsv("products", productCsv(n));
        const cells = countCells(store);
        const { service } = createDataDoor({
          ensureStore: async () => cells.handle,
          sourceNames: () => ["products"],
          transforms: () => [],
          queries: () => [
            {
              id: "q",
              sql: "SELECT sku, name, price * 2 AS twice FROM products ORDER BY sku",
            },
          ],
        } as unknown as DataDoorDeps);
        const times: Record<string, number> = {};
        const measure = async <T>(what: string, run: () => T | Promise<T>) => {
          const start = performance.now();
          const out = await run();
          times[what] = Math.round(performance.now() - start);
          return { out, cells: cells.take() };
        };

        const tables = await measure("tables", () => service.tables());
        expect(tables.out.map((t) => [t.name, t.rowCount])).toEqual([
          ["products", n],
          ["q", n],
        ]);
        // A source's first row (its schema) and its count; a query's schema
        // and count without a row.
        expect(tables.cells).toBe(3 + 1);

        const count = await measure("count", () =>
          service.query!('SELECT count(*) AS n FROM "q"'),
        );
        expect(count.out.columns).toEqual([[n]]);
        expect(count.cells).toBe(1);

        const groups = await measure("groups", () =>
          service.query!(
            'SELECT "twice" > 100 AS g, count(*) AS n FROM "q" GROUP BY g ORDER BY g',
          ),
        );
        expect(groups.out.columns[1]).toEqual([41, n - 41]);
        expect(groups.cells).toBe(4);

        const numbered =
          'SELECT * FROM (SELECT row_number() OVER () - 1 AS "__record", * FROM "q")';
        for (const [what, offset] of [
          ["first page", 0],
          ["last page", n - 200],
        ] as const) {
          const page = await measure(what, () =>
            service.query!(`${numbered} LIMIT 200 OFFSET ${offset}`),
          );
          expect(page.out.columns[0]![0]).toBe(offset);
          expect(page.out.rowCount).toBe(200);
          expect(page.cells).toBe(200 * 4);
        }

        const window = await measure("window", () =>
          service.records("q", { offset: n - 2, limit: 5 }),
        );
        expect(window.out.rowCount).toBe(2);
        expect(window.out.columns[0]![1]).toBe(
          `SKU-${String(n - 1).padStart(6, "0")}`,
        );
        expect(window.cells).toBe(2 * 3);

        if (process.env.PERF_SHOW)
          // eslint-disable-next-line no-console
          console.table([{ records: n, ...times }]);
      },
    );
  },
);
