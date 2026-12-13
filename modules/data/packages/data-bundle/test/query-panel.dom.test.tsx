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

// The Data query panel and the Sources panel as mounted components over a
// stub session (happy-dom, `bun run test:dom`): the builders write SQL from
// the source's columns, Preview shows the grid, a refused query shows the
// store's class and position, a saved query loads back; a file source lists
// its format, worksheets and refresh policies. Driven and read back through
// the DOM.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup } from "@testing-library/react";

import type { BundleHost } from "@paged-media/plugin-api";
import { silentConsole as silent } from "@paged-media/plugin-sdk";

import { makeQueryPanel, PREVIEW_ROWS } from "../src/panels/query-panel";
import { makeSourcesPanel } from "../src/panels/sources-panel";
import type { QueryPreview } from "../src/session";

import { change, click, mount, stubSession } from "./panel-stub";

afterEach(() => cleanup());

const host = {
  log: silent,
  supports: () => true,
  selection: { get: () => [], onDidChange: () => ({ dispose() {} }) },
  shell: { pickFile: async () => [] },
} as unknown as BundleHost;

describe("data query panel [data.query.seam]", () => {
  it("builders write SQL from the source's columns; preview shows the grid [data.query.seam] [data.query.panel]", async () => {
    const previews: [string, number | undefined][] = [];
    const preview: QueryPreview = {
      columns: [
        { name: "sku", type: "VARCHAR" },
        { name: "price", type: "DOUBLE" },
      ],
      rows: [
        ["A-1", "9.99"],
        ["B-2", null],
      ],
      total: 7,
      diagnostic: null,
    };
    const session = stubSession(
      {
        describeSource: async () => [
          { name: "sku", type: "VARCHAR" },
          { name: "price", type: "DOUBLE" },
        ],
        previewQuery: async (sql: string, limit?: number) => {
          previews.push([sql, limit]);
          return preview;
        },
      },
      { sources: ["products"] },
    );
    const p = await mount(makeQueryPanel(host, session));
    await click(p.need("data-data-query-columns"));
    await click(p.need("data-data-query-add-filter"));
    // filter: price > 5
    const inFilter = (css: string) =>
      p.all(`[data-data-query-filter="0"] > ${css}`);
    await change(inFilter("select")[0], "price");
    await change(inFilter("select")[1], ">");
    await change(inFilter("input")[0], "5");
    await click(p.need("data-data-query-add-sort"));
    await click(p.need("data-data-query-build"));
    const sql = () => p.need("data-data-query-sql") as HTMLTextAreaElement;
    expect(sql().value).toBe(
      'SELECT *\nFROM "products"\nWHERE "price" > 5\nORDER BY "sku" ASC',
    );

    await click(p.need("data-data-query-preview"));
    expect(previews).toEqual([
      [
        'SELECT *\nFROM "products"\nWHERE "price" > 5\nORDER BY "sku" ASC',
        PREVIEW_ROWS,
      ],
    ]);
    expect(p.need("data-data-query-grid").textContent).toContain(
      "2 of 7 row(s)",
    );
    expect(p.all("td").map((e) => e.textContent)).toEqual([
      "A-1",
      "9.99",
      "B-2",
      "NULL",
    ]);
    expect(
      p.all("th").map((e) => [e.textContent, e.getAttribute("title")]),
    ).toEqual([
      ["sku", "VARCHAR"],
      ["price", "DOUBLE"],
    ]);
  });

  it("a refused or failing query shows the store's class and position; a good one saves under its id [data.query.seam] [data.query.panel]", async () => {
    const saves: [string, string][] = [];
    let verdict: unknown = {
      kind: "Binder",
      message: 'column "nope" not found',
      line: 2,
      column: 3,
    };
    const session = stubSession(
      {
        saveQuery: async (id: string, sql: string) => {
          saves.push([id, sql]);
          return verdict as never;
        },
        listQueries: () => [{ id: "cheap", sql: "SELECT 1" }],
      },
      { sources: ["products"], queries: ["cheap"] },
    );
    const p = await mount(makeQueryPanel(host, session));
    const sql = () => p.need("data-data-query-sql") as HTMLTextAreaElement;
    const id = () => p.need("data-data-query-id") as HTMLInputElement;
    await change(sql(), "SELECT sku,\n  nope FROM products");
    await click(p.need("data-data-query-save"));
    expect(p.need("data-data-query-diagnostic").textContent).toBe(
      'Binder (line 2, column 3): column "nope" not found',
    );
    verdict = null;
    await change(id(), "mine");
    await click(p.need("data-data-query-save"));
    expect(saves.map(([saved]) => saved)).toEqual(["q", "mine"]);
    expect(p.need("data-data-query-saved").textContent).toBe("Saved as mine.");
    // A saved query loads back into the field.
    await click(p.need("data-data-query-load", "cheap"));
    expect(sql().value).toBe("SELECT 1");
    expect(id().value).toBe("cheap");
  });
});

describe("data query panel — the source's rows before any SQL is typed [data.query.seam]", () => {
  it("after Read columns, Preview runs the query the field shows (SELECT * FROM the source) [data.query.panel]", async () => {
    const previews: string[] = [];
    const session = stubSession(
      {
        describeSource: async () => [{ name: "name", type: "VARCHAR" }],
        previewQuery: async (sql: string) => {
          previews.push(sql);
          return {
            columns: [{ name: "name", type: "VARCHAR" }],
            rows: [["Linen notebook"]],
            total: 24,
            diagnostic: null,
          };
        },
      },
      { sources: ["catalogue"] },
    );
    const p = await mount(makeQueryPanel(host, session));
    await click(p.need("data-data-query-columns"));
    expect(
      p.all("span").find((e) => e.textContent?.includes("column(s)"))
        ?.textContent,
    ).toContain("1 column(s): name VARCHAR");
    // The field is empty; what it shows (its placeholder) is what runs.
    const field = p.need("data-data-query-sql") as HTMLTextAreaElement;
    expect(field.value).toBe("");
    expect(field.placeholder).toBe('SELECT *\nFROM "catalogue"');
    const preview = p.need("data-data-query-preview") as HTMLButtonElement;
    expect(preview.disabled).toBe(false);
    await click(preview);
    expect(previews).toEqual(['SELECT *\nFROM "catalogue"']);
    expect(p.need("data-data-query-grid").textContent).toContain(
      "1 of 24 row(s)",
    );
    expect((p.need("data-data-query-save") as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("with no source there is nothing to preview", async () => {
    const p = await mount(
      makeQueryPanel(host, stubSession({}, { sources: [] })),
    );
    expect(
      (p.need("data-data-query-preview") as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe("sources panel — files, worksheets, refresh policy [data.source.adapters]", () => {
  it("lists each file with its format; a workbook offers its worksheets; policies are set and refusals shown [data.source.adapters]", async () => {
    const sheets: [string, string][] = [];
    const policies: [string, unknown][] = [];
    const session = stubSession(
      {
        selectSheet: async (s: string, sh: string) => {
          sheets.push([s, sh]);
          return { source: s, format: "xlsx" };
        },
        setRefreshPolicy: (s: string, policy: unknown) => {
          policies.push([s, policy]);
          return "a local file cannot be watched from the browser";
        },
      },
      {
        sources: ["book", "items"],
        files: [
          {
            source: "book",
            format: "xlsx",
            fileName: "book.xlsx",
            sheet: "Products",
            sheets: ["Products", "Prices"],
          },
          { source: "items", format: "json", fileName: "items.json" },
        ],
      },
    );
    const p = await mount(makeSourcesPanel(host, session));
    expect(p.need("data-data-source", "items").textContent).toContain(
      "json · items.json",
    );
    await change(p.need("data-data-sheet", "book"), "Prices");
    expect(sheets).toEqual([["book", "Prices"]]);
    const sel = p
      .need("data-data-refresh-policy", "items")
      .querySelector("select")!;
    // A local file offers no interval.
    expect([...sel.options].map((o) => o.value)).toEqual([
      "manual",
      "onOpen",
      "never",
    ]);
    await change(sel, "onOpen");
    expect(policies).toEqual([["items", { policy: "onOpen" }]]);
    expect(p.need("data-data-policy-note").textContent).toMatch(
      /cannot be watched/,
    );
    expect(p.find("data-data-import-file")).not.toBeNull();
  });
});

describe("data query panel — records named by a key [data.bind.record-status]", () => {
  it("proposes the session's suggested key, declares it once confirmed, and forgets it [data.bind.record-status]", async () => {
    const declared: [string, string[]][] = [];
    const keys: Record<string, string[]> = {};
    const session = stubSession(
      {
        suggestKey: () => ["sku"],
        setQueryKey: (query: string, fields: readonly string[]) => {
          declared.push([query, [...fields]]);
          if (fields.length > 0) keys[query] = [...fields];
          else delete keys[query];
          return null;
        },
      },
      { sources: ["products"], queries: ["lighting"], keys },
    );
    const p = await mount(makeQueryPanel(host, session));
    const key = () => p.need("data-data-query-key", "lighting").textContent;
    expect(key()).toContain("records by position");
    // Nothing is declared until the user confirms the proposal.
    await click(p.need("data-data-query-key-propose"));
    expect(declared).toEqual([]);
    expect(p.need("data-data-query-key-confirm").textContent).toBe(
      "Name by sku",
    );
    await click(p.need("data-data-query-key-confirm"));
    expect(declared).toEqual([["lighting", ["sku"]]]);
    expect(key()).toContain("records named by sku");
    await click(p.need("data-data-query-key-forget"));
    expect(declared.at(-1)).toEqual(["lighting", []]);
    expect(key()).toContain("records by position");
  });

  it("says when no field names one record, and shows why a key is refused [data.bind.record-status]", async () => {
    let suggestion: string[] = [];
    const session = stubSession(
      {
        suggestKey: () => suggestion,
        setQueryKey: () => 'query lighting has no field "sku"',
      },
      { sources: ["products"], queries: ["lighting"], keys: {} },
    );
    const p = await mount(makeQueryPanel(host, session));
    await click(p.need("data-data-query-key-propose"));
    expect(p.need("data-data-query-key", "lighting").textContent).toContain(
      "no field names one record",
    );
    expect(p.all("[data-data-query-key-confirm]")).toEqual([]);
    suggestion = ["sku"];
    await click(p.button("Cancel"));
    await click(p.need("data-data-query-key-propose"));
    await click(p.need("data-data-query-key-confirm"));
    expect(p.need("data-data-query-key", "lighting").textContent).toContain(
      'query lighting has no field "sku"',
    );
  });
});
