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

// The panels as COMPONENTS over a stub session (happy-dom, `bun run
// test:dom`): each panel is mounted with @testing-library/react, driven
// through the DOM (a change event on a field, a click on a button) and read
// back from the DOM. The session is a stub that records what the panel asked
// of it, so what is asserted is the panel's half: what it renders for a
// state, and what it calls for an interaction. (./panels.dom.test.tsx mounts
// the same panels over the real session and engine.)

import { afterEach, describe, expect, it } from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement, useState, type ComponentType } from "react";

import type { BundleHost } from "@paged-media/plugin-api";
import {
  FALLBACK_WIDGETS,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";

import { BindingInspector } from "../src/panels/binding-inspector";
import { CONTRACT_PANEL_ID, OutputCheck } from "../src/panels/output-check";
import { ReviewList, type ReviewPosition } from "../src/panels/review-list";
import { makeBindingsPanel, queryOptions } from "../src/panels/bindings-panel";
import { makeDatasetPanel } from "../src/panels/dataset-panel";
import { makeSourcesPanel } from "../src/panels/sources-panel";
import type {
  DataProviderPublication,
  DataSourceSession,
  SessionState,
} from "../src/session";

afterEach(() => cleanup());

function stubSession(
  over: Partial<DataSourceSession>,
  state?: Partial<SessionState>,
): DataSourceSession {
  const base: SessionState = {
    status: "ready",
    message: "",
    sources: ["people"],
    queries: [],
    bindings: [],
    remote: [],
    diagnostics: [],
    persistence: { status: "saved", hash: null },
    files: [],
    refresh: {},
    polling: [],
    ...state,
  };
  const defaults: Record<string, unknown> = {
    getState: () => base,
    onDidChange: () => ({ dispose() {} }),
    // What the panels ask on mount, in an effect.
    templateFieldTargets: async () => [],
    locales: async () => [],
  };
  return new Proxy(over as DataSourceSession, {
    get(target, key) {
      if (key in target)
        return (target as unknown as Record<string | symbol, unknown>)[key];
      if (typeof key === "string" && key in defaults) return defaults[key];
      return () => undefined;
    },
  });
}

const host = {
  log: silent,
  supports: () => true,
  selection: { get: () => [], onDidChange: () => ({ dispose() {} }) },
  // The contract's widget catalog (the host's NumericField, editor ADR 1216).
  widgets: FALLBACK_WIDGETS,
} as unknown as BundleHost;

/** Mount a panel and let what its effects started on mount finish; `find`
 *  is the one element carrying an attribute. */
async function mount(Panel: ComponentType) {
  const view = render(createElement(Panel));
  await act(() => new Promise<void>((r) => setTimeout(r, 0)));
  const c = view.container;
  return {
    ...view,
    c,
    find: (attr: string) => c.querySelector<HTMLElement>(`[${attr}]`),
    need(attr: string): HTMLElement {
      const el = c.querySelector<HTMLElement>(`[${attr}]`);
      if (!el) throw new Error(`no [${attr}] in the panel`);
      return el;
    },
    buttons: () => [...c.querySelectorAll<HTMLButtonElement>("button")],
    button(label: RegExp): HTMLButtonElement {
      const b = [...c.querySelectorAll<HTMLButtonElement>("button")].find((e) =>
        label.test(e.textContent ?? ""),
      );
      if (!b) throw new Error(`no button ${label}`);
      return b;
    },
  };
}

/** Type into a field or pick an option. */
const change = (el: Element, value: string) =>
  act(() => void fireEvent.change(el, { target: { value } }));

/** Click, and let the handler's promises and the re-render settle. */
async function click(el: Element): Promise<void> {
  await act(async () => {
    fireEvent.click(el);
    await new Promise((r) => setTimeout(r, 0));
  });
}

const diagnosticsShown = (c: HTMLElement) =>
  [...c.querySelectorAll("li[data-source]")].map((e) => e.textContent);

describe("bindings panel [data.bind.authoring]", () => {
  it("a variable binding gets the chosen field as its expression, not an empty one [data.bind.authoring]", async () => {
    const calls: unknown[][] = [];
    const session = stubSession({
      addQuery: () => {},
      addVariableBinding: (...a: unknown[]) => void calls.push(a),
    });
    const p = await mount(makeBindingsPanel(host, session));
    change(p.need("data-data-bind-field"), "unit_price");
    await click(p.need("data-data-bind-add"));

    expect(calls).toHaveLength(1);
    const [, , query, expr] = calls[0];
    expect(query).toBe("q_all");
    expect(expr).toBe("unit_price");
  });

  it('"Bind to data…" completes the editor\'s draft into a property binding [data.bind.property]', async () => {
    const calls: unknown[][] = [];
    let draft: unknown = {
      selector: "rectangle:u9",
      path: "frameFillColor",
      schema: '{"path":"frameFillColor","type":{"kind":"color"}}',
    };
    const session = stubSession(
      {
        getPropertyDraft: () => draft as never,
        setPropertyDraft: (d: unknown) => void (draft = d),
        addPropertyBinding: async (...a: unknown[]) => (
          calls.push(a),
          { ok: true }
        ),
        applyProperties: async () => ({
          applied: 1,
          undoSteps: 1,
          skipped: {},
          written: {},
          calls: 2,
        }),
      } as never,
      { queries: ["q"] },
    );
    const p = await mount(makeBindingsPanel(host, session));
    expect(p.need("data-data-bind-property").textContent).toContain(
      "frameFillColor",
    );
    change(p.need("data-data-bind-property-expr"), "tint");
    await click(p.need("data-data-bind-property-define"));
    expect(calls).toHaveLength(1);
    expect(calls[0]![1]).toEqual({
      target: "rectangle:u9",
      path: "frameFillColor",
      query: "q",
      expr: "tint",
      schema: '{"path":"frameFillColor","type":{"kind":"color"}}',
    });
    expect(draft).toBeNull();
  });

  it("shows the session's refresh/binding diagnostics [data.plugin.bundle]", async () => {
    const session = stubSession(
      {},
      {
        diagnostics: [
          { level: "error", source: "import", message: "bad csv" },
          {
            level: "warn",
            source: "refresh",
            binding: "v_price",
            message: "did not resolve",
          },
        ],
      },
    );
    const p = await mount(makeBindingsPanel(host, session));
    expect(diagnosticsShown(p.c)).toEqual([
      "refresh · v_price: did not resolve",
    ]);
  });
});

describe("sources panel [data.plugin.bundle]", () => {
  it("shows a failed import [data.plugin.bundle]", async () => {
    const session = stubSession(
      {},
      {
        status: "error",
        diagnostics: [
          {
            level: "error",
            source: "import",
            message: 'Import of "x" failed: bad csv',
          },
        ],
      },
    );
    const p = await mount(makeSourcesPanel(host, session));
    expect(diagnosticsShown(p.c)).toEqual([
      'import: Import of "x" failed: bad csv',
    ]);
  });
});

describe("dataset panel provider note [data.provider.contract]", async () => {
  const pub: DataProviderPublication = {
    id: "q_all-dataset",
    category: "dataset",
    revision: "r1",
    schema: { fields: [] },
    rowCount: 0,
    records: null,
  };

  for (const registered of [true, false]) {
    it(`says "can't share" only when registration did not happen (registered=${registered}) [data.provider.contract]`, async () => {
      const session = stubSession(
        {
          publishProvider: async () => pub,
          isProviderRegistered: () => registered,
          listBindings: () => [],
        },
        { queries: ["q_all"] },
      );
      const p = await mount(makeDatasetPanel(host, session));
      await click(p.button(/publish/i));
      const all = p.c.textContent ?? "";
      expect(/can't share/.test(all)).toBe(!registered);
      expect(all).toContain('Provider "q_all-dataset"');
    });
  }
});

describe("bindings panel — every binding kind is reachable [data.bind.authoring]", () => {
  type Mounted = Awaited<ReturnType<typeof mount>>;
  async function author(
    kind: string,
    field: string,
    over: Partial<DataSourceSession>,
    hostOver: Record<string, unknown> = {},
    extra: (p: Mounted) => void = () => {},
  ): Promise<string | undefined> {
    const session = stubSession({ addQuery: () => {}, ...over });
    const p = await mount(
      makeBindingsPanel(
        { ...host, ...hostOver } as unknown as BundleHost,
        session,
      ),
    );
    change(p.need("data-data-bind-kind"), kind);
    change(p.need("data-data-bind-field"), field);
    extra(p);
    await click(p.need("data-data-bind-add"));
    return p.find("data-data-bind-msg")?.textContent ?? undefined;
  }

  it("a table binding takes its columns from the comma-separated fields [data.bind.authoring]", async () => {
    const calls: unknown[][] = [];
    await author("table", "sku, price", {
      addTableBinding: (...a: unknown[]) => void calls.push(a),
    });
    expect(calls).toHaveLength(1);
    expect(calls[0][3]).toEqual([
      { header: "sku", expr: "sku" },
      { header: "price", expr: "price" },
    ]);
  });

  it("a show/hide binding binds the selected element, with its kind and invert [data.bind.authoring]", async () => {
    const calls: unknown[][] = [];
    const msg = await author(
      "visibility",
      "discontinued",
      { addVisibilityBinding: (...a: unknown[]) => void calls.push(a) },
      {
        selection: {
          get: () => [{ kind: "oval", id: "u9" }],
          onDidChange: () => ({ dispose() {} }),
        },
      },
      (p) => act(() => void fireEvent.click(p.need("data-data-bind-invert"))),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(1)).toEqual([
      "u9",
      "q_all",
      "discontinued",
      { invert: true, kind: "oval" },
    ]);
    expect(msg).toMatch(/hidden when true/);
  });

  it("a show/hide binding with nothing selected says what is missing [data.bind.authoring]", async () => {
    const calls: unknown[][] = [];
    const msg = await author("visibility", "x", {
      addVisibilityBinding: (...a: unknown[]) => void calls.push(a),
    });
    expect(calls).toHaveLength(0);
    expect(msg).toMatch(/Select the frame/);
  });

  it("a style rule over the caret's story applies the named style [data.bind.authoring]", async () => {
    const calls: unknown[][] = [];
    await author(
      "rule",
      "stock < 5",
      { addRuleBinding: (...a: unknown[]) => void calls.push(a) },
      {
        text: { caret: () => ({ storyId: "s1", offset: 2 }) },
        document: {
          storyContent: async () => ({
            selfId: "s1",
            paragraphs: [{ runs: [{ text: "Hello" }, { text: "!" }] }],
          }),
        },
      },
      (p) => change(p.need("data-data-bind-rule-style"), "Low stock"),
    );
    expect(calls).toHaveLength(1);
    const [, , query, when, apply, target] = calls[0];
    expect([query, when, apply, target]).toEqual([
      "q_all",
      "stock < 5",
      { action: "characterStyle", name: "Low stock" },
      { kind: "storyRange", storyId: "s1", start: 0, end: 6 },
    ]);
  });

  it("a cell-style rule on a selected table cell targets its column [data.bind.authoring]", async () => {
    const calls: unknown[][] = [];
    await author(
      "rule",
      "stock < 5",
      { addRuleBinding: (...a: unknown[]) => void calls.push(a) },
      {
        selection: {
          get: () => [
            {
              kind: "tableCell",
              id: { story_id: "s1", table_id: "t1", row: 2, col: 3 },
            },
          ],
          onDidChange: () => ({ dispose() {} }),
        },
      },
      (p) => {
        change(p.need("data-data-bind-rule-style"), "Alert");
        change(p.need("data-data-bind-rule-action"), "tableStyle");
      },
    );
    expect(calls[0][5]).toEqual({
      kind: "tableColumn",
      storyId: "s1",
      tableId: "t1",
      col: 3,
      headerRows: 1,
    });
  });

  it("a record flow is defined with its fields and grouping [data.bind.authoring]", async () => {
    const calls: unknown[][] = [];
    await author(
      "recordFlow",
      "sku, price",
      { defineRecordFlow: (...a: unknown[]) => void calls.push(a) },
      {},
      (p) => change(p.need("data-data-bind-group-by"), "region"),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(1)).toEqual([
      "q_all",
      [{ expr: "sku" }, { expr: "price" }],
      { groupBy: ["region"] },
    ]);
  });

  it("a record flow lists its preview [data.bind.authoring]", async () => {
    const session = stubSession(
      {
        listBindings: () => [{ id: "rf", kind: "recordFlow" }],
        refreshData: async () => {},
        previewRecordFlow: async () => ({
          total: 2,
          blocks: [
            { kind: "header", text: "North" },
            { kind: "record", text: "A-1 · 9.99" },
          ],
        }),
      },
      { bindings: ["rf"] },
    );
    const p = await mount(makeBindingsPanel(host, session));
    await click(p.need("data-data-flow-preview"));
    expect(
      [...p.c.querySelectorAll("[data-flow-block]")].map((e) => e.textContent),
    ).toEqual(["North", "A-1 · 9.99"]);
  });
});

describe("sources panel says whether the session is saved [data.plugin.persistence]", () => {
  it.each([["saved", /saved with the document/]] as const)(
    "%s",
    async (status, re) => {
      const session = stubSession({}, { persistence: { status, hash: null } });
      const p = await mount(makeSourcesPanel(host, session));
      expect(p.need("data-data-persistence").textContent).toMatch(re);
    },
  );
});

describe("bindings panel — the record-preview stepper [data.bind.preview-step]", () => {
  /** A session whose state the test changes, as the real one does. */
  function liveSession(
    state: Partial<SessionState>,
    over: Partial<DataSourceSession> = {},
  ) {
    const live: SessionState = {
      status: "ready",
      message: "",
      sources: ["people"],
      queries: ["q_all"],
      bindings: [],
      remote: [],
      diagnostics: [],
      persistence: { status: "saved", hash: null },
      files: [],
      refresh: {},
      polling: [],
      ...state,
    };
    const session = stubSession({
      getState: () => live,
      listQueries: () => [{ id: "q_all", sql: "SELECT * FROM people" }],
      addQuery: () => {},
      recordCount: async (q: string) => live.records?.[q] ?? 0,
      setPreviewPosition: (q: string, record: number) =>
        void (live.preview = { ...live.preview, [q]: record }),
      ...over,
    } as Partial<DataSourceSession>);
    return { live, session };
  }
  const position = (p: Awaited<ReturnType<typeof mount>>) =>
    p.c.querySelector('[data-testid="preview-position"]')?.textContent;

  it("shows the record count the session holds as soon as it opens, without stepping first", async () => {
    const { session } = liveSession({ records: { q_all: 24 } });
    const p = await mount(makeBindingsPanel(host, session));
    expect(position(p)).toBe("Record 1 of 24");
    expect(p.button(/^Next$/).disabled).toBe(false);
    expect(p.button(/^Previous$/).disabled).toBe(true);
  });

  it("keeps its record when the panel is shown again (another tab, then back)", async () => {
    const { session } = liveSession({ records: { q_all: 24 } });
    const Panel = makeBindingsPanel(host, session);
    let p = await mount(Panel);
    await click(p.button(/^Next$/));
    expect(position(p)).toBe("Record 2 of 24");
    // A remount: the panel's own state is gone, the session's is not.
    p.unmount();
    p = await mount(Panel);
    expect(position(p)).toBe("Record 2 of 24");
    expect(p.button(/^Previous$/).disabled).toBe(false);
  });

  it("before the data ran, next › runs it and shows the first record", async () => {
    let refreshed = 0;
    const { live, session } = liveSession(
      {},
      {
        refreshData: async () => {
          refreshed += 1;
          live.records = { q_all: 3 };
        },
      },
    );
    const p = await mount(makeBindingsPanel(host, session));
    expect(position(p)).toBe("No records yet");
    expect(p.button(/^Next$/).disabled).toBe(false);
    await click(p.button(/^Next$/));
    expect(refreshed).toBe(1);
    expect(position(p)).toBe("Record 1 of 3");
  });
});

describe("bindings panel — empty state and the query picker [data.bind.authoring]", () => {
  it("with no data source it shows one sentence and a way to Connect source, not the authoring controls [data.bind.authoring]", async () => {
    const went: string[] = [];
    const Bindings = makeBindingsPanel(host, stubSession({}, { sources: [] }));
    // In the data workspace (editor ADR 1245) the button goes to a step.
    const p = await mount(() =>
      createElement(Bindings, { go: (step) => void went.push(step) }),
    );
    expect(p.find("data-data-bind-author")).toBeNull();
    expect(p.find("data-data-merge")).toBeNull();
    expect(p.need("data-data-bind-empty").textContent).toMatch(
      /Import a data source/,
    );
    await click(p.need("data-data-bind-open-sources"));
    expect(went).toEqual(["connect"]);
  });

  it("ships no demo-binding buttons [data.bind.authoring]", async () => {
    const p = await mount(makeBindingsPanel(host, stubSession({})));
    const labels = p.buttons().map((b) => b.textContent ?? "");
    expect(labels.length).toBeGreaterThan(0);
    expect(
      labels.filter((l) => /demo|Bind image|Bind barcode/i.test(l)),
    ).toEqual([]);
  });

  it("a binding reads the query picked under Records from, not always the first source [data.bind.authoring]", async () => {
    const calls: unknown[][] = [];
    const added: unknown[][] = [];
    const session = stubSession(
      {
        addQuery: (...a: unknown[]) => void added.push(a),
        addVariableBinding: (...a: unknown[]) => void calls.push(a),
        listQueries: () => [
          { id: "q_all", sql: "SELECT * FROM people" },
          { id: "cheap", sql: "SELECT * FROM people WHERE price < 5" },
        ],
      },
      { sources: ["people", "orders"], queries: ["q_all", "cheap"] },
    );
    const p = await mount(makeBindingsPanel(host, session));
    const pick = p.need("data-data-bind-query-pick");
    const options = [...pick.querySelectorAll("option")].filter((o) =>
      /^[sq]:/.test(o.value),
    );
    expect(options.map((o) => o.textContent)).toEqual([
      "All rows of people",
      "All rows of orders",
      "Query cheap",
    ]);

    // A saved query: bound as is, nothing new defined.
    change(pick, "q:cheap");
    change(p.need("data-data-bind-field"), "name");
    await click(p.need("data-data-bind-add"));
    expect(calls[0][2]).toBe("cheap");
    expect(added).toEqual([]);

    // The second source's rows: a query over it is defined on commit.
    change(p.need("data-data-bind-query-pick"), "s:orders");
    await click(p.need("data-data-bind-add"));
    expect(calls[1][2]).toBe("q_all_orders");
    expect(added).toEqual([
      ["q_all_orders", "SELECT * FROM orders", "recordStream"],
    ]);
  });

  it("queryOptions reuses a query that already selects a source's rows [data.bind.authoring]", async () => {
    const opts = queryOptions(
      ["people"],
      ["mine"],
      new Map([["mine", 'SELECT * FROM "people";']]),
    );
    expect(opts).toEqual([
      {
        value: "s:people",
        label: "All rows of people",
        query: "mine",
        title: 'SELECT * FROM "people";',
      },
    ]);
  });
});

describe("dataset preview — rows and an honest batch [data.plugin.bundle]", async () => {
  it("Preview rows shows the selected query's first rows [data.plugin.bundle]", async () => {
    const session = stubSession(
      {
        refreshData: async () => {},
        governedCatalog: async () =>
          ({ columns: [], diagnostics: [] }) as never,
        listQueries: () => [{ id: "q_all", sql: "SELECT * FROM people" }],
        previewQuery: async () => ({
          columns: [{ name: "name", type: "VARCHAR" }],
          rows: [["Ada"], ["Grace"]],
          total: 7,
          diagnostic: null,
        }),
        listBindings: () => [],
      },
      { queries: ["q_all"] },
    );
    const p = await mount(makeDatasetPanel(host, session));
    await click(p.need("data-data-dataset-preview"));
    expect([...p.c.querySelectorAll("td")].map((e) => e.textContent)).toEqual([
      "Ada",
      "Grace",
    ]);
    expect(p.need("data-data-dataset-rows").textContent).toMatch(
      /First 2 of 7 rows/,
    );
  });

  it("the batch button is a plan, disabled with a reason without a record flow [data.plugin.bundle]", async () => {
    const session = stubSession(
      {
        planBatch: async () =>
          ({
            mode: "oneCatalog",
            units: [{ label: "all", recordIndices: [0] }],
            totalRecords: 1,
          }) as never,
        listBindings: () => [],
      },
      { queries: ["q_all"] },
    );
    const p = await mount(makeDatasetPanel(host, session));
    await click(p.button(/^One catalog$/));
    const run = p.need("data-data-batch-run") as HTMLButtonElement;
    expect(run.textContent).toBe("Plan batch");
    expect(run.disabled).toBe(true);
    expect(run.title).toMatch(/record-flow binding/);
  });

  it("a batch groups by the field the user chooses, and names records by the query's key [data.plugin.bundle]", async () => {
    const modes: unknown[] = [];
    const session = stubSession(
      {
        refreshData: async () => {},
        governedCatalog: async () =>
          ({
            columns: [{ name: "sku" }, { name: "category" }],
            diagnostics: [],
          }) as never,
        listQueries: () => [{ id: "q_all", sql: "SELECT * FROM people" }],
        previewQuery: async () => null as never,
        queryKey: () => ["sku"],
        planBatch: async (_q, mode) => {
          modes.push(mode);
          return {
            mode: mode.mode,
            units: [{ label: "x", recordIndices: [0] }],
            totalRecords: 1,
          } as never;
        },
        listBindings: () => [],
      },
      { queries: ["q_all"] },
    );
    const p = await mount(makeDatasetPanel(host, session));
    const perGroup = p.need("data-data-batch-per-group") as HTMLButtonElement;
    // No field chosen: no column is taken for one.
    expect(perGroup.disabled).toBe(true);
    await click(p.need("data-data-dataset-preview"));
    const select = p.need("data-data-batch-group") as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual([
      "",
      "sku",
      "category",
    ]);
    change(select, "category");
    await click(p.need("data-data-batch-per-group"));
    await click(p.button(/^Per record$/));
    expect(modes).toEqual([
      { mode: "perGroup", by: ["category"] },
      { mode: "perRecord", key: "sku" },
    ]);
  });

  it("Publish lists the output's fields to group by, with no rows previewed first [data.plugin.bundle]", async () => {
    const asked: string[] = [];
    const modes: unknown[] = [];
    const session = stubSession(
      {
        describeSource: async (name) => {
          asked.push(name);
          return [
            { name: "sku", type: "VARCHAR" },
            { name: "region", type: "VARCHAR" },
          ];
        },
        queryKey: () => [],
        planBatch: async (_q, mode) => {
          modes.push(mode);
          return { mode: mode.mode, units: [], totalRecords: 0 } as never;
        },
        listBindings: () => [],
      },
      { queries: ["q_all"] },
    );
    const Dataset = makeDatasetPanel(host, session);
    const p = await mount(() => <Dataset step="publish" />);
    const select = p.need("data-data-batch-group") as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual([
      "",
      "sku",
      "region",
    ]);
    expect(asked).toEqual(["q_all"]);
    change(select, "region");
    await click(p.need("data-data-batch-per-group"));
    expect(modes).toEqual([{ mode: "perGroup", by: ["region"] }]);
  });

  it("with no source the empty state links to Data sources [data.plugin.bundle]", async () => {
    const p = await mount(
      makeDatasetPanel(host, stubSession({}, { sources: [] })),
    );
    expect(p.need("data-data-dataset-empty").textContent).toMatch(
      /No queries yet\. Import a data source first/,
    );
    expect(p.find("data-data-dataset-open-sources")).not.toBeNull();
  });
});

describe("sources panel — a refused remote URL is said in the panel [data.plugin.bundle]", () => {
  it("shows the refusal inline [data.plugin.bundle]", async () => {
    const session = stubSession({
      addRemoteSource: () => "embedded credentials are not allowed",
    } as never);
    const p = await mount(makeSourcesPanel(host, session));
    const add = () => p.need("data-data-remote-add") as HTMLButtonElement;
    expect(add().disabled).toBe(true);
    change(
      p.c.querySelector('input[type="url"]')!,
      "https://u:p@example.com/x.csv",
    );
    expect(add().disabled).toBe(false);
    await click(add());
    expect(p.need("data-data-remote-error").textContent).toMatch(/credentials/);
  });
});

// Editor ADR 1245 — the binding inspector over a host whose selection and
// object model are plain stubs (the unit env's fake object model resolves
// no page item, so the real session cannot place a property binding there).
describe("the data workspace's binding inspector [data.workspace]", () => {
  it("shows the selection's bindings with their value, edits through the object model, removes one", async () => {
    let selected: { kind: string; id: string }[] = [];
    const listeners = new Set<(ids: unknown[]) => void>();
    const props = new Map<string, unknown>([
      ["kind", "property"],
      ["query", "q"],
      ["expr", "MM(weight_mm)"],
      ["missing", "keepLast"],
      ["status", "linked"],
    ]);
    let bound = true;
    const writes: unknown[] = [];
    const objects = {
      async get(address: string, path: string) {
        if (!bound || address !== "plugin:media.paged.data/binding/weight")
          return { kind: "unknown", reason: `no ${address}` };
        return { kind: "value", value: props.get(path) ?? null };
      },
      async set(address: string, path: string, value: unknown) {
        writes.push({ op: "set", address, path, value });
        if (path === "expr" && value === "nope(")
          return {
            applied: false,
            reason: "the expression does not parse",
            undoSteps: 0,
          };
        props.set(path, value);
        emit();
        return { applied: true, undoSteps: 1 };
      },
      async batch(ops: unknown[]) {
        writes.push(...ops);
        bound = false;
        emit();
        return { applied: true, undoSteps: 1 };
      },
      async schema() {
        return [
          { path: "frameStrokeWeight", title: "Stroke weight", type: "number" },
          { path: "geometricBounds", title: "Bounds", access: "derived" },
          { path: "id", title: "Id", access: "readOnly" },
          { path: "itemLayer", title: "Layer", bindable: false },
        ];
      },
    };
    const drafts: unknown[] = [];
    const changes = new Set<() => void>();
    const emit = () => {
      for (const l of changes) l();
    };
    // A fresh state on every read, as the real session's getState gives
    // after a change.
    const state = stubSession(
      {},
      { queries: ["q"], preview: { q: 2 } },
    ).getState();
    const session = stubSession({
      getState: () => ({ ...state }),
      onDidChange: (l: () => void) => {
        changes.add(l);
        return { dispose: () => changes.delete(l) };
      },
      placements: async () =>
        bound ? [{ binding: "weight", address: "textFrame:f1" }] : [],
      setPropertyDraft: (d: unknown) => void drafts.push(d),
      queryMappings: async () => [
        { column: "weight_mm" },
        { column: "category" },
      ],
      evaluateAt: async (_q: string, expr: string, record: number) => ({
        display: `${expr}@${record}`,
        value: null,
      }),
    } as unknown as Partial<DataSourceSession>);
    const inspectorHost = {
      ...host,
      selection: {
        get: () => selected,
        onDidChange: (l: (ids: unknown[]) => void) => {
          listeners.add(l);
          return { dispose: () => listeners.delete(l) };
        },
      },
      objects,
    } as unknown as BundleHost;
    function Inspector() {
      return createElement(BindingInspector, {
        host: inspectorHost,
        session,
      });
    }
    const v = await mount(Inspector);
    expect(v.need("data-data-inspector-empty").textContent).toBe(
      "Select a frame to see what it is bound to.",
    );
    await act(async () => {
      selected = [{ kind: "textFrame", id: "f1" }];
      for (const l of listeners) l(selected);
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    const card = v.need("data-data-inspected");
    expect(card.getAttribute("data-data-inspected")).toBe("weight");
    expect(card.textContent).toContain("property · from q");
    expect(card.textContent).toContain("Synced");
    // The value at the record the navigator shows (0-based 2: record 3).
    expect(v.need("data-data-inspected-value").textContent).toBe(
      "Record 3: MM(weight_mm)@2",
    );
    // An edit the object model refuses says why; one it takes is written.
    const expr = v.need("data-data-inspected-expr") as HTMLInputElement;
    await act(async () => {
      fireEvent.change(expr, { target: { value: "nope(" } });
      fireEvent.click(v.need("data-data-inspected-apply"));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(v.need("data-data-inspector-refusal").textContent).toBe(
      "the expression does not parse",
    );
    await act(async () => {
      fireEvent.change(expr, { target: { value: "MM(weight_mm) * 2" } });
      fireEvent.click(v.need("data-data-inspected-apply"));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(props.get("expr")).toBe("MM(weight_mm) * 2");
    expect(v.find("data-data-inspector-refusal")).toBeNull();
    // Rules, compiled as the shell's bind popover compiles them.
    await act(async () => {
      fireEvent.click(
        v.c.querySelector<HTMLElement>('[data-data-bind-mode="rules"]')!,
      );
    });
    const rule = v.need("data-data-bind-rule");
    const [field, , value, result] = [
      ...rule.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        "select, input",
      ),
    ];
    await act(async () => {
      fireEvent.change(field!, { target: { value: "category" } });
      fireEvent.change(value!, { target: { value: "Lighting" } });
      fireEvent.change(result!, { target: { value: "2" } });
      fireEvent.change(v.need("data-data-bind-otherwise"), {
        target: { value: "1" },
      });
    });
    expect(v.need("data-data-bind-compiled").textContent).toBe(
      'IF(category = "Lighting", 2, 1)',
    );
    await act(async () => {
      fireEvent.click(v.need("data-data-inspected-apply"));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(props.get("expr")).toBe('IF(category = "Lighting", 2, 1)');
    // A property's missing policy.
    await act(async () => {
      fireEvent.change(v.need("data-data-inspected-missing"), {
        target: { value: "clear" },
      });
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(props.get("missing")).toBe("clear");
    // Removal is a delete through the object model; the selection is then
    // unbound.
    await act(async () => {
      fireEvent.click(v.need("data-data-inspected-remove"));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(writes.at(-1)).toEqual({
      op: "delete",
      address: "plugin:media.paged.data/binding/weight",
    });
    expect(v.need("data-data-inspector-unbound")).toBeTruthy();
    // What of the frame a binding can reach: one property to bind, three
    // that cannot be, each with why.
    expect(
      [...v.need("data-data-bind-target").querySelectorAll("option")].map(
        (o) => o.textContent,
      ),
    ).toEqual(["Stroke weight"]);
    expect(v.need("data-data-bind-unreachable").textContent).toContain(
      "3 properties cannot be bound",
    );
    expect(
      [...v.c.querySelectorAll("[data-data-bind-unreachable-row]")].map(
        (li) => li.textContent,
      ),
    ).toEqual([
      "Bounds — computed from other properties",
      "Id — read only",
      "Layer — not open to data",
    ]);
    fireEvent.click(v.need("data-data-bind-target-start"));
    expect(drafts).toEqual([
      {
        selector: "textFrame:f1",
        path: "frameStrokeWeight",
        schema: JSON.stringify({
          path: "frameStrokeWeight",
          title: "Stroke weight",
          type: "number",
        }),
      },
    ]);
  });
});

describe("the binding inspector's format editor [data.workspace]", () => {
  it("shows a variable binding's format and applies a new one through the session", async () => {
    const calls: unknown[] = [];
    const props: Record<string, unknown> = {
      kind: "variable",
      query: "q",
      expr: "price",
      status: "linked",
    };
    const objects = {
      async get(_address: string, path: string) {
        return { kind: "value", value: props[path] ?? null };
      },
      async schema() {
        return [];
      },
    };
    const state = stubSession({}, { queries: ["q"] }).getState();
    const session = stubSession({
      getState: () => ({ ...state }),
      placements: async () => [{ binding: "price", address: "textFrame:f1" }],
      evaluateAt: async () => ({ display: "39.9", value: 39.9 }),
      queryMappings: async () => [{ column: "price" }],
      getLocale: () => "en-IE",
      bindingSync: async () => [
        {
          id: "price",
          kind: "variable",
          status: "linked",
          locale: null,
          format: {
            inner: "price",
            pattern: { kind: "currency", decimals: 2, symbol: "€" },
          },
        },
      ],
      locales: async () => [{ tag: "de-AT", currency: "€", date: "d.M.yyyy" }],
      setBindingFormat: async (id: string, pattern: unknown) =>
        void calls.push(["format", id, pattern]),
      setBindingLocale: async (id: string, locale: unknown) =>
        void calls.push(["locale", id, locale]),
      previewBinding: async () => "39.90",
    } as unknown as Partial<DataSourceSession>);
    const formatHost = {
      ...host,
      selection: {
        get: () => [{ kind: "textFrame", id: "f1" }],
        onDidChange: () => ({ dispose() {} }),
      },
      objects,
    } as unknown as BundleHost;
    function Inspector() {
      return createElement(BindingInspector, { host: formatHost, session });
    }
    const v = await mount(Inspector);
    await act(() => new Promise<void>((r) => setTimeout(r, 0)));
    // A bare field: the form opens on Field.
    expect(
      v.need("data-data-bind-form").getAttribute("data-data-bind-form"),
    ).toBe("field");
    const kind = v.need("data-data-format-kind") as HTMLSelectElement;
    expect(kind.value).toBe("currency");
    expect((v.need("data-data-format-symbol") as HTMLInputElement).value).toBe(
      "€",
    );
    await act(async () => {
      fireEvent.change(kind, { target: { value: "number" } });
    });
    await act(async () => {
      fireEvent.change(v.need("data-data-format-locale"), {
        target: { value: "de-AT" },
      });
    });
    await act(async () => {
      fireEvent.click(v.need("data-data-format-apply"));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(calls).toEqual([
      ["format", "price", { kind: "number", decimals: 2 }],
      ["locale", "price", "de-AT"],
    ]);
    expect(v.need("data-data-format-preview").textContent).toBe("→ 39.90");
  });
});

// Editor ADR 1245 — the review list: a refresh's changes and the issues in
// one list, grouped four ways; Show selects the frame and goes to its page;
// the position outlives the list (the workspace keeps it).
describe("the data workspace's review list [data.workspace]", () => {
  it("groups changes and issues by cause, record, field and page; Show goes to the frame and the list keeps its place", async () => {
    const selected: unknown[] = [];
    const pagesVisited: string[] = [];
    let reads = 0;
    const session = stubSession({
      reviewRefresh: async () => {
        reads += 1;
        return [
          {
            binding: "price",
            record: 1,
            current: "39.90",
            incoming: "44.90",
            status: "stale",
            kept: false,
          },
        ];
      },
      dataDoor: () =>
        ({
          service: {
            issues: async () => [
              {
                kind: "overset",
                severity: "warning",
                message: "The title does not fit its frame at record 2.",
                binding: "title",
                address: "textFrame:t2",
                record: 1,
              },
              {
                kind: "missingAsset",
                severity: "error",
                message: "The picture lamp.jpg is missing.",
                binding: "photo",
                address: "rectangle:r1",
                record: 0,
              },
            ],
          },
        }) as never,
      placements: async () => [
        { binding: "price", address: "textFrame:p2" },
        { binding: "title", address: "textFrame:t2" },
      ],
    } as unknown as Partial<DataSourceSession>);
    const reviewHost = {
      ...host,
      supports: () => true,
      document: {
        tree: async () => [
          {
            kind: "spread",
            label: "Spread 1",
            children: [
              {
                kind: "page",
                label: "1",
                children: [
                  {
                    kind: "rectangle",
                    label: "r1",
                    id: { kind: "rectangle", id: "r1" },
                  },
                ],
              },
              {
                kind: "page",
                label: "2",
                children: [
                  {
                    kind: "textFrame",
                    label: "t2",
                    id: { kind: "textFrame", id: "t2" },
                  },
                  {
                    kind: "textFrame",
                    label: "p2",
                    id: { kind: "textFrame", id: "p2" },
                  },
                ],
              },
            ],
          },
        ],
        elementGeometry: async (ids: { id: string }[]) =>
          ids.map((e) => ({ pageId: e.id === "r1" ? "page-1" : "page-2" })),
      },
      viewport: {
        goToPage: async (id: string) => {
          pagesVisited.push(id);
          return true;
        },
      },
      selection: {
        get: () => selected,
        set: async (ids: unknown[]) => {
          selected.splice(0, selected.length, ...ids);
          return ids;
        },
        onDidChange: () => ({ dispose() {} }),
      },
    } as unknown as BundleHost;
    // The workspace's state, outside the list.
    let position: ReviewPosition = { group: "cause", at: null };
    let rerender: () => void = () => {};
    function Review() {
      const [, bump] = useState(0);
      rerender = () => bump((n) => n + 1);
      return createElement(ReviewList, {
        host: reviewHost,
        session,
        position,
        onPosition: (p: ReviewPosition) => {
          position = p;
          rerender();
        },
      });
    }
    const v = await mount(Review);
    expect(v.need("data-data-review-count").textContent).toBe(
      "3 items to review",
    );
    const sections = () =>
      [...v.c.querySelectorAll("[data-data-review-section]")].map((e) =>
        e.getAttribute("data-data-review-section"),
      );
    // By cause: errors first, the source's changes last.
    expect(sections()).toEqual([
      "Text that does not fit",
      "Missing pictures",
      "Changes from the source",
    ]);
    expect(v.c.textContent).toContain("price: “39.90” → “44.90”");
    const group = v.need("data-data-review-group") as HTMLSelectElement;
    await act(async () => {
      fireEvent.change(group, { target: { value: "record" } });
    });
    expect(sections()).toEqual(["Record 1", "Record 2"]);
    await act(async () => {
      fireEvent.change(group, { target: { value: "page" } });
    });
    expect(sections()).toEqual(["1", "2"]);
    await act(async () => {
      fireEvent.change(group, { target: { value: "field" } });
    });
    expect(sections()).toEqual(["photo", "price", "title"]);
    // Show: the frame's page, then the frame selected; the item is marked.
    const title = v.c.querySelector<HTMLElement>(
      '[data-data-review-section="title"] [data-data-review-show]',
    )!;
    await act(async () => {
      fireEvent.click(title);
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(pagesVisited).toEqual(["page-2"]);
    expect(selected).toEqual([{ kind: "textFrame", id: "t2" }]);
    expect(position).toEqual({
      group: "field",
      at: "overset|title|textFrame:t2|1",
    });
    // Leaving and coming back (the list remounts): the same grouping, the
    // same item marked, read afresh.
    v.unmount();
    const again = await mount(Review);
    expect(
      (again.need("data-data-review-group") as HTMLSelectElement).value,
    ).toBe("field");
    expect(
      again.c
        .querySelector('[aria-current="true"]')
        ?.getAttribute("data-data-review-item"),
    ).toBe("overset");
    expect(reads).toBe(2);
    // Check again reads once more.
    await act(async () => {
      fireEvent.click(again.need("data-data-review-check"));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(reads).toBe(3);
  });

  it("says when there is nothing to review", async () => {
    const session = stubSession({
      reviewRefresh: async () => [],
      dataDoor: () => ({ service: { issues: async () => [] } }) as never,
      placements: async () => [],
    } as unknown as Partial<DataSourceSession>);
    const emptyHost = {
      ...host,
      document: { tree: async () => [] },
    } as unknown as BundleHost;
    function Review() {
      return createElement(ReviewList, {
        host: emptyHost,
        session,
        position: { group: "cause", at: null },
        onPosition: () => {},
      });
    }
    const v = await mount(Review);
    expect(v.need("data-data-review-clear").textContent).toBe(
      "Nothing to review: no change waits and no issue was found.",
    );
  });
});

// Editor ADR 1245 — the output check: the output's records and the
// publication contract as the engine's preflight (profile contract) reports
// it; approving is handed to the contract panel.
describe("the data workspace's output check [data.workspace]", () => {
  async function checkWith(report: unknown, signOff?: () => unknown) {
    const opened: string[] = [];
    const asked: unknown[] = [];
    const went: string[] = [];
    const profiles: unknown[] = [];
    const outputHost = {
      ...host,
      supports: () => true,
      model: {
        activeDocument: async () => ({
          preflight: async (o: unknown) => {
            profiles.push(o);
            return report;
          },
        }),
      },
      shell: { openPanel: (id: string) => opened.push(id) },
      publication: {
        signOff: async (request: unknown) => {
          asked.push(request);
          return signOff?.();
        },
      },
    } as unknown as BundleHost;
    const session = stubSession(
      {
        outputQuery: () => "lighting",
        dataDoor: () => ({ service: { issues: async () => [{}, {}] } }),
      } as unknown as Partial<DataSourceSession>,
      { queries: ["products", "lighting"], output: "lighting" },
    );
    function Output() {
      return createElement(OutputCheck, {
        host: outputHost,
        session,
        go: (s: string) => went.push(s),
      });
    }
    const v = await mount(Output);
    expect(v.need("data-data-output-records").textContent).toBe(
      "Records from lighting",
    );
    await act(async () => {
      fireEvent.click(v.need("data-data-output-check"));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(profiles).toEqual([{ profile: "contract" }]);
    return { v, opened, went, asked };
  }

  it("with no contract: says so, is not blocked, and offers to set one up", async () => {
    const { v, opened } = await checkWith({
      findings: [],
      rules: [{ rule: "contract", state: "unavailable" }],
    });
    expect(
      v
        .need("data-data-output-approval")
        .getAttribute("data-data-output-approval"),
    ).toBe("none");
    expect(v.need("data-data-output-ready").textContent).toBe(
      "Ready to publish.",
    );
    fireEvent.click(v.need("data-data-output-contract"));
    expect(opened).toEqual([CONTRACT_PANEL_ID]);
  });

  const inReview = {
    findings: [
      {
        rule: "contract.approval",
        severity: "info",
        message: "in review",
        detail: { status: "in-review", reviewers: [] },
      },
    ],
    rules: [],
  };
  it.each([
    [
      "released",
      {
        signedOff: true,
        status: "approved",
        by: "Ada Reader",
        release: { name: "spring", commit: "c" },
      },
      "Approved by Ada Reader and released as “spring”.",
    ],
    [
      "waiting for the second person",
      {
        signedOff: true,
        status: "awaitingSecond",
        by: "Ada Reader",
        release: null,
      },
      "Signed by Ada Reader. A second person signs to approve it.",
    ],
    [
      "blocked",
      { signedOff: false, reason: "blocked", reasons: ["no bleed", "RGB"] },
      "Not signed off: no bleed; RGB",
    ],
    ["declined", { signedOff: false, reason: "declined", reasons: [] }, null],
  ])(
    "met and not approved: Sign off asks the host with the data's issues, and says it is %s",
    async (_, answer, says) => {
      const { v, opened, asked } = await checkWith(inReview, () => answer);
      await act(async () => {
        fireEvent.click(v.need("data-data-output-sign"));
        await new Promise<void>((r) => setTimeout(r, 0));
      });
      expect(asked).toEqual([{ dataErrors: 2 }]);
      expect(v.find("data-data-output-signed")?.textContent ?? null).toBe(says);
      expect(v.find("data-data-output-contract")).toBeNull();
      expect(opened).toEqual([]);
    },
  );

  it("not approved, with a problem: names it, blocks, and hands approval to the contract panel", async () => {
    const { v, opened, went } = await checkWith({
      findings: [
        {
          rule: "contract.approval",
          severity: "info",
          message: "in review by A. Reviewer",
          detail: { status: "in-review", reviewers: ["A. Reviewer"] },
        },
        {
          rule: "contract.ppi",
          severity: "error",
          message: "lamp.jpg is 96 ppi, the contract asks for 300",
        },
      ],
      rules: [],
    });
    expect(v.need("data-data-output-approval").textContent).toBe(
      "The publication contract is in review by A. Reviewer.",
    );
    expect(v.need("data-data-output-findings").textContent).toBe(
      "lamp.jpg is 96 ppi, the contract asks for 300",
    );
    expect(v.need("data-data-output-ready").textContent).toBe(
      "1 problem blocks the output.",
    );
    fireEvent.click(v.need("data-data-output-contract"));
    expect(opened).toEqual([CONTRACT_PANEL_ID]);
    fireEvent.click(v.c.querySelector("[data-data-output-records] + button")!);
    expect(went).toEqual(["records"]);
  });

  it("approved with no problem: ready, nothing to hand over", async () => {
    const { v } = await checkWith({
      findings: [
        {
          rule: "contract.fonts",
          severity: "warning",
          message: "Inter is substituted",
        },
      ],
      rules: [{ rule: "contract.approval", state: "checked" }],
    });
    expect(v.need("data-data-output-approval").textContent).toBe(
      "The publication contract is approved.",
    );
    expect(v.need("data-data-output-ready").textContent).toBe(
      "Ready to publish.",
    );
    expect(v.need("data-data-output-findings").textContent).toBe(
      "Inter is substituted",
    );
    expect(v.find("data-data-output-contract")).toBeNull();
  });
});
