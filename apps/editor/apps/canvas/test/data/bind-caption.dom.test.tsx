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

// Bind a property (Direct Layout 11.23), its whole acceptance over the real
// engines: the document's (canvas-wasm, through the plugin SDK's headless
// host) and the data module's (paged.data and its data-js wasm), with the
// editor's bind popover over the data service paged.data serves. A caption
// text frame and Papers, three records. Stepped to SKU 0042, the popover's
// preview stays there through Field → Rules → Field; the caption's text is
// bound to the price as a currency; the record step to 0083 (the Data
// panel's, which writes every binding at that record) makes the caption
// read €5.00, and the imported rows are what they were: nothing wrote them.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";

import type {
  BundleHost,
  DataService,
  PagedBundle,
} from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  silentConsole,
  type HeadlessHost,
} from "@paged-media/plugin-sdk";
import { dataBundle, sessionFor } from "@paged-media/data";
import { BindPopover, boundWords, probeBinding } from "@paged-media/shell";
import { t as tr } from "@paged-media/strings";

import { buildRectAndPolygonIdml } from "../../tests/e2e/harness/build-min-idml";

const ROOT = new URL("../../../../../../", import.meta.url);
const DATA_WASM = fileURLToPath(
  new URL("modules/data/packages/data-bundle/bin/data_js_bg.wasm", ROOT),
);
// The editor tests build the module wasm; locally a checkout without it
// skips.
const built = existsSync(DATA_WASM) || process.env.CI === "true";
/** The canvas app: its node_modules hold the engine (canvas-wasm). */
const ENGINE_FROM = fileURLToPath(new URL("../../", import.meta.url));
/** The editor's default face: without one the engine lays nothing out, and
 *  a frame shows no text. */
const DEFAULT_FONT = readFileSync(
  fileURLToPath(new URL("../../public/fonts/Inter.ttf", import.meta.url)),
);

const CSV = "sku,price\n0017,3.2\n0042,4.5\n0083,5\n";
const SOURCE = "paper_stock";
const QUERY = "papers";
const EXPR = 'CURRENCY(price, 2, "€")';

afterEach(() => cleanup());

// Under happy-dom the data engine takes its browser boot, which fetches its
// wasm by URL: answer that fetch from the disk.
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      input instanceof URL
        ? input.href
        : typeof input === "string"
          ? input
          : input.url;
    if (url.endsWith(".wasm")) {
      const path = url.startsWith("file:") ? fileURLToPath(url) : url;
      return new Response(readFileSync(path));
    }
    return realFetch(input, init);
  }) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

const settle = (ms = 0) =>
  act(async () => await new Promise((r) => setTimeout(r, ms)));
const q = (sel: string) => document.querySelector<HTMLElement>(sel);

/** Wait, settling React, until `check` holds. */
async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await settle(10);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** The document with a caption frame, and paged.data on it with Papers. */
async function open(): Promise<{
  h: HeadlessHost;
  host: BundleHost;
  caption: string;
  session: NonNullable<ReturnType<typeof sessionFor>>;
}> {
  const h = await createHeadlessHost({
    console: silentConsole,
    resolveFrom: ENGINE_FROM,
    defaultFont: DEFAULT_FONT,
  } as Parameters<typeof createHeadlessHost>[0]);
  await h.load(buildRectAndPolygonIdml());
  const before = new Set(await h.host.objects.query("textFrame"));
  await h.host.document.mutate({
    op: "insertTextFrame",
    args: { pageId: "usp", bounds: [72, 72, 108, 288] },
  } as never);
  const caption = (await h.host.objects.query("textFrame")).find(
    (a) => !before.has(a),
  )!;
  expect(caption).toBeDefined();
  await h.host.objects.set(caption, "frameText", "Price");

  let host: BundleHost | null = null;
  h.loadBundle({
    ...dataBundle,
    activate: (bh: BundleHost) => {
      host = bh;
      return dataBundle.activate(bh);
    },
  } as PagedBundle);
  const session = sessionFor(host!)!;
  await session.whenRestored();
  await session.registerCsvSource(SOURCE, CSV);
  session.addQuery(
    QUERY,
    `SELECT * FROM ${SOURCE} ORDER BY sku`,
    "recordStream",
  );
  await session.refreshData();
  return { h, host: host!, caption, session };
}

/** The service, with every write it is asked for recorded. */
function watched(service: DataService): {
  service: DataService;
  writes: string[];
} {
  const writes: string[] = [];
  return {
    writes,
    service: new Proxy(service, {
      get(target, key, receiver) {
        if (key === "write")
          return async (table: string, ...rest: unknown[]) => {
            writes.push(table);
            return (target.write as (...a: unknown[]) => unknown).call(
              target,
              table,
              ...rest,
            );
          };
        const v = Reflect.get(target, key, receiver) as unknown;
        return typeof v === "function" ? v.bind(target) : v;
      },
    }),
  };
}

describe.skipIf(!built)("Bind a property, real engines (DL-11.23)", () => {
  test("DL-11.23 — on SKU 0042 the preview stays through Field → Rules → Field; bound, record 0083 makes the caption read €5.00 and the source is not edited", async () => {
    const { h, caption, session } = await open();
    try {
      const { service, writes } = watched(session.dataDoor().service);
      const rowsBefore = await service.records(SOURCE);
      let boundId: string | null = null;
      render(
        <BindPopover
          service={service}
          target={{ selector: caption, path: "frameText", label: "Caption" }}
          onClose={() => {}}
          onBound={(id) => (boundId = id)}
        />,
      );
      await until(
        () => q("[data-bind-field='price']") !== null,
        "the query's fields",
      );

      // Field: the price, stepped to the second record, SKU 0042.
      fireEvent.click(q("[data-bind-field='price']")!);
      await settle();
      fireEvent.click(document.querySelector("[aria-label='Next record']")!);
      await until(
        () => q("[data-bind-value]")?.textContent === "4.5",
        "the price at SKU 0042",
      );
      expect(
        await service.evaluate!(QUERY, "sku", 1).then((v) => v.display),
      ).toBe("0042");

      // To Rules and back: the preview is still at 0042.
      fireEvent.click(q("[data-bind-mode='rules']")!);
      await settle();
      expect(q("[data-bind-mode='rules']")?.getAttribute("aria-selected")).toBe(
        "true",
      );
      fireEvent.click(q("[data-bind-mode='field']")!);
      await until(
        () => q("[data-bind-value]")?.textContent === "4.5",
        "the price at SKU 0042 again",
      );

      // The caption's text: the price as a currency, still at 0042.
      fireEvent.click(q("[data-bind-mode='expression']")!);
      await settle();
      fireEvent.change(q("[data-bind-expression]")!, {
        target: { value: EXPR },
      });
      await until(
        () => q("[data-bind-value]")?.textContent === "€4.50",
        "the currency preview at SKU 0042",
      );
      fireEvent.click(q("[data-bind-confirm]")!);
      await until(() => boundId !== null, "the binding");

      // Select record 0083, as the Data panel's record step does: every
      // binding is written at that record.
      const skus = await Promise.all(
        [0, 1, 2].map((r) =>
          service.evaluate!(QUERY, "sku", r).then((v) => v.display),
        ),
      );
      const at = skus.indexOf("0083");
      expect(at).toBe(2);
      for (const id of session.getState().bindings)
        await session.previewRecord(id, at);
      expect(session.getState().bindings).toContain(boundId!);

      const text = await h.host.objects.get(caption, "frameText");
      expect(text).toEqual({ kind: "value", value: "€5.00" });

      // The source is as imported: nothing wrote it.
      expect(writes).toEqual([]);
      expect(await service.records(SOURCE)).toEqual(rowsBefore);
    } finally {
      h.dispose();
    }
  });
});

describe.skipIf(!built)("A bound field, real engines (DL-S-bound)", () => {
  test("DL-S-bound — a bound caption knows its source, record and value; the bind popover shows them, reveals the binding and detaches it, and the caption keeps its text", async () => {
    const { h, caption, session } = await open();
    try {
      const service = session.dataDoor().service;
      const made = await service.bind!({
        target: caption,
        path: "frameText",
        query: QUERY,
        expr: EXPR,
      });
      // The record the caption shows: the first, until the Data panel's
      // record step moves it (the data door names a stepped property
      // binding's record only from the module's own record lane).
      await session.previewRecord(made.id, 0);
      const shown = await h.host.objects.get(caption, "frameText");
      expect(shown).toEqual({ kind: "value", value: "€3.20" });

      // The field's own words: source, record and value.
      const binding = await probeBinding(
        service,
        h.host.objects,
        [caption],
        "frameText",
      );
      expect(binding).toEqual({
        id: made.id,
        query: QUERY,
        expr: EXPR,
        record: 0,
        display: "€3.20",
      });
      const words = boundWords(
        { t: (k, p) => tr(k, p as Record<string, string | number>) },
        binding,
      );
      expect(words).toBe("Bound to papers, record 1 · €3.20");

      // The popover: the binding first, with Show the binding and Detach.
      const revealed: string[] = [];
      render(
        <BindPopover
          service={service}
          target={{ selector: caption, path: "frameText", label: "Caption" }}
          onClose={() => {}}
          onReveal={(b) => revealed.push(b.id)}
        />,
      );
      await until(
        () => q("[data-bind-current-value]") !== null,
        "the current binding",
      );
      expect(q("[data-bind-current]")?.getAttribute("data-bind-current")).toBe(
        made.id,
      );
      expect(q("[data-bind-current-source]")?.textContent).toBe(
        "Bound to papers, record 1",
      );
      expect(q("[data-bind-current-expr]")?.textContent).toBe(
        `Expression ${EXPR}`,
      );
      expect(q("[data-bind-current-value]")?.textContent).toBe("Value €3.20");
      fireEvent.click(q("[data-bind-reveal]")!);
      expect(revealed).toEqual([made.id]);
      // Revealing applies nothing.
      expect((await service.bindings!()).map((b) => b.id)).toContain(made.id);

      // Detach: the binding ends, the caption keeps what it shows.
      fireEvent.click(q("[data-bind-detach]")!);
      await until(
        () => q("[data-bind-current]") === null,
        "the binding detached",
      );
      expect((await service.bindings!()).map((b) => b.id)).not.toContain(
        made.id,
      );
      expect(await h.host.objects.get(caption, "frameText")).toEqual(shown);
      expect(
        await probeBinding(service, h.host.objects, [caption], "frameText"),
      ).toBeNull();
    } finally {
      h.dispose();
    }
  });
});
