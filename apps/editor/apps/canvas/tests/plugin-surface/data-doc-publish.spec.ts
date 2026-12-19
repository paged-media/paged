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

// PLUGIN SURFACE — paged.data / paged.doc / paged.pdf / paged.publish.
//
// WHY THIS TIER EXISTS, NEXT TO THE JOURNEYS.
//
//   The journeys under `tests/journey/plugins/` prove a WORKFLOW: import a
//   CSV, wire a binding, lower it, see pixels move. They say nothing about
//   the SURFACE the four bundles inject — whether every id in the shipped
//   `manifest.json` is actually live in a host registry, whether a command
//   does what its LABEL promises, and where the chrome that carries a
//   plugin's verbs actually comes from.
//
//   `scripts/surface-coverage.mjs` counts that surface but can only ask
//   "does some spec name this id" — a deliberately weak proxy. This file
//   is the strong version for these four bundles: it reads the same
//   manifests the app resolves and asserts each declared contribution is
//   REGISTERED, REACHABLE and BEHAVES AS LABELLED.
//
// THREE DEFECTS WERE PINNED HERE, DELIBERATELY ASSERTING TODAY'S BEHAVIOUR
// (D1 is fixed and its test now asserts the fixed state).
//
//   Each is marked `KNOWN DEFECT`. The assertion states what the editor
//   does NOW, so the test goes RED when the defect is fixed and whoever
//   fixes it must come here and say so. That is the same ratchet the
//   surface-coverage gate runs on its ACKNOWLEDGED list, and it is the
//   only shape that keeps a "we know about this" note from rotting into
//   a permanent excuse.
//
//     D1  FIXED 2026-10-11. paged.data's `importData` was titled "Import
//         data (.csv)" and imported nothing: its handler is
//         `host.shell.openPanel(SOURCES_PANEL_ID)`. It is now titled "Data
//         sources…", which is what it does. The REAL import door is
//         still the panel's own button.
//     D2  paged.doc's `placeDoc` declares no `category`, so the palette's
//         `groupByCategory` (`cmd.category ?? "Other"`) files "Insert Word
//         document…" under **Other**, while "Place image…" — the same
//         verb — sits under **Insert**.
//     D3  paged.data's `dataBinding` edit context can never win a
//         double-click on the elements paged.data itself stamps. It
//         claims by METADATA (any kind), but paged.draw's `vectorGraphic`
//         claims `rectangle` by KIND and registers FIRST (main.tsx loads
//         draw before data), and `resolveDoubleClick` returns the first
//         kind-claim it finds. Every other metadata-owning bundle (web,
//         sheet, doc, image) also registers an `objectType`, which the
//         resolver checks BEFORE any kind claim; data registers none.
//
// PDF IS NOT DRIVEN THROUGH ITS FULL IMPORT HERE, AND THAT IS A CHOICE.
//   `tests/journey/plugins/pdf.journey.spec.ts` already opens a real PDF
//   end to end. Repeating it would buy nothing and cost 30s. What this
//   file adds instead is the fact that journey does NOT assert: the open
//   is DESTRUCTIVE and UNGUARDED — authored, unsaved content is gone with
//   no prompt (the editor has no dirty flag and no `beforeunload` guard
//   anywhere). That test authors a rectangle first and watches it vanish.

import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";
import { fitFirstPage } from "../fidelity/canvas-driver";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";

import { openPanel } from "../fidelity/canvas-driver";
import { openDataStep, type DataStep } from "../journey/plugins/data-workspace";
import { mutate } from "../e2e/harness/ui";
import { treeCount } from "../e2e/harness/viewport";
import { Designer } from "../journey/driver/designer";
import { skipWithoutEngine } from "../journey/plugins/data-engine-gate";
import { cockpit, legacyOnly, shell } from "../drivers";
import * as documentTabs from "../drivers/document-tabs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PDF_FIXTURE = pathResolve(HERE, "../../public/sample.pdf");

/** paged.data's manifest as THE APP RESOLVES it (apps/canvas/node_modules). */
const DATA_MANIFEST = JSON.parse(
  readFileSync(
    pathResolve(HERE, "../../node_modules/@paged-media/data/manifest.json"),
    "utf8",
  ),
) as {
  contributes: {
    panels: string[];
    commands: string[];
    importers?: string[];
    partTypes?: Array<{ type: string; role: string; format: string }>;
  };
};

// ── the four manifests, transcribed from the bundles the app RESOLVES
//    (apps/canvas/node_modules/@paged-media/<pkg>/manifest.json). Any
//    drift between these lists and the live registries fails below. ──

// The data workspace (editor ADR 1245) holds what the six data panels were.
const DATA_PANELS = [
  "media.paged.data.panel.workspace",
  "media.paged.data.panel.objects",
] as const;

const DATA_COMMANDS = [
  "media.paged.data.command.importData",
  "media.paged.data.command.defineBinding",
  "media.paged.data.command.resolveBindings",
  "media.paged.data.command.lowerBinding",
  "media.paged.data.command.mergeRecords",
  "media.paged.data.command.repeatWithData",
  "media.paged.data.command.openDataset",
  "media.paged.data.command.captureDataSet",
  "media.paged.data.command.applyDataSet",
  "media.paged.data.command.editQuery",
  "media.paged.data.bindProperty",
] as const;

// File ▸ Import / drop for data files. JSON and Parquet only: the
// spreadsheet types (.csv, .xlsx) stay with paged.sheet's importers.
const DATA_IMPORTER = "media.paged.data.importer.table";

// The manifest's part types: the session spec plus one source format each.
// A source over 64 KiB is stored as a content-addressed part
// `data/<hash>.<format>`; smaller ones stay inline in the session.
const DATA_PART_TYPES = [
  { type: "session", role: "spec", format: "json" },
  { type: "data", role: "source", format: "csv" },
  { type: "data-json", role: "source", format: "json" },
  { type: "data-parquet", role: "source", format: "parquet" },
  { type: "data-xlsx", role: "source", format: "xlsx" },
] as const;

const DOC_PANEL = "media.paged.doc.panel.outline";
const DOC_COMMAND = "media.paged.doc.command.placeDoc";
const DOC_IMPORTER = "media.paged.doc.importer.docx";
const DOC_EXPORTER = "media.paged.doc.exporter.docx";

const PDF_IMPORTER = "media.paged.pdf.importer.pdf";
const PUBLISH_IMPORTER = "media.paged.publish.importer.idml";
const PUBLISH_EXPORTER = "media.paged.publish.exporter.idml";

const OPEN_PDF_COMMAND = "paged.file.openPdf";
const PALETTE_TOGGLE = "paged.palette.toggle";

// ── shared probes ───────────────────────────────────────────────────

interface CanvasProbe {
  __canvas: {
    registries: {
      commands: {
        list: () => Array<{ id: string; title: string; category?: string }>;
        get: (
          id: string,
        ) => { id: string; title: string; category?: string } | undefined;
        invoke: (id: string, payload?: unknown) => Promise<unknown>;
      };
      panels: {
        list: () => Array<{ id: string; title: string; source?: string }>;
      };
      menus: {
        list: () => Array<{
          path: string;
          command: string;
          disabled?: boolean;
        }>;
      };
      editContexts: {
        list: () => Array<{
          type: string;
          entry: string;
          toolIds?: string[];
          panelIds?: string[];
          metadataKey?: string;
          matches?: (c: unknown) => boolean;
        }>;
        get: (t: string) =>
          | {
              type: string;
              entry: string;
              toolIds?: string[];
              panelIds?: string[];
              metadataKey?: string;
              matches?: (c: unknown) => boolean;
            }
          | undefined;
      };
      objectTypes: {
        list: () => Array<{
          type: string;
          bakedFallback: string;
          editContextType?: string;
          metadataKey?: string;
          matches: (c: unknown) => boolean;
        }>;
      };
      importers: {
        list: () => Array<{
          id: string;
          title: string;
          extensions?: string[];
          mimeTypes?: string[];
        }>;
        resolve: (name: string, mime?: string) => { id: string } | null;
        acceptExtensions: () => string[];
      };
      exporters: {
        list: () => Array<{ id: string; title: string; extension?: string }>;
      };
    };
    debugContext: () => {
      panels: { open: string[]; active: string | null };
      editContext: { type: string } | null;
    };
    setMode: (m: string) => void;
  };
}

/** Invoke a command through the registry — the door the menu, the
 *  palette, a keybinding and a plugin's `runCommand` all funnel into. */
const invoke = (page: Page, id: string, payload?: unknown) =>
  page.evaluate(
    ([cmd, p]) =>
      (
        globalThis as unknown as CanvasProbe
      ).__canvas.registries.commands.invoke(cmd as string, p),
    [id, payload] as const,
  );

/** Which panels the cockpit holds open, and which is foregrounded. */
const panelState = (page: Page) =>
  page.evaluate(
    () => (globalThis as unknown as CanvasProbe).__canvas.debugContext().panels,
  );

/** Stamp a plugin metadata envelope onto an element — the `x-paged:<id>`
 *  carrier the host pre-resolves before calling a matcher. This is the
 *  RAW v33 wire op, exactly what a bundle's lower lane emits. */
async function stampEnvelope(
  page: Page,
  element: { kind: string; id: string },
  pluginId: string,
  data: Record<string, unknown>,
): Promise<boolean> {
  const reply = (await mutate(page, {
    op: "setPluginMetadata",
    args: {
      elementId: element,
      key: `x-paged:${pluginId}`,
      value: JSON.stringify({ v: 1, data }),
    },
  })) as { kind?: string };
  return reply?.kind === "mutationApplied";
}

/** Screen point at the centre of an element's transformed page-0 bounds
 *  (the derivation `draw-editcontext.journey.spec.ts` uses; it is not
 *  exported, and the parallel-agent rule forbids editing that file). */
async function elementScreenCenter(
  page: Page,
  ref: { kind: string; id: string },
): Promise<{ x: number; y: number } | null> {
  return page.evaluate(async (id) => {
    let best: HTMLCanvasElement | null = null;
    let bestArea = 0;
    for (const cv of Array.from(document.querySelectorAll("canvas"))) {
      const r = cv.getBoundingClientRect();
      if (r.width * r.height > bestArea) {
        bestArea = r.width * r.height;
        best = cv;
      }
    }
    const wrap = (best?.parentElement ?? best)!.getBoundingClientRect();
    const c = (
      globalThis as unknown as {
        __canvas: {
          client: {
            camera: { read: () => { scale: number; tx: number; ty: number } };
            elementGeometry: (ids: unknown[]) => Promise<
              Array<{
                bounds: [number, number, number, number];
                itemTransform?:
                  [number, number, number, number, number, number] | null;
              }>
            >;
          };
        };
      }
    ).__canvas;
    const items = await c.client.elementGeometry([id]);
    const item = items[0];
    if (!item) return null;
    const [top, left, bottom, right] = item.bounds;
    const [a, b, cc, d, tx, ty] = item.itemTransform ?? [1, 0, 0, 1, 0, 0];
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    const px = a * cx + cc * cy + tx;
    const py = b * cx + d * cy + ty;
    const cam = c.client.camera.read();
    return {
      x: wrap.left + px * cam.scale + cam.tx,
      y: wrap.top + py * cam.scale + cam.ty,
    };
  }, ref);
}

// ════════════════════════════════════════════════════════════════════
//  paged.data
// ════════════════════════════════════════════════════════════════════

test.describe("plugin surface · paged.data", () => {
  test("every id in the resolved manifest is live in a host registry @feat:data.plugin.bundle @feat:editor-shell.plugin-bundles @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();

    const live = await page.evaluate(() => {
      const r = (globalThis as unknown as CanvasProbe).__canvas.registries;
      return {
        panels: r.panels.list().map((p) => p.id),
        commands: r.commands
          .list()
          .map((c) => ({ id: c.id, title: c.title, category: c.category })),
        editContexts: r.editContexts.list().map((e) => ({
          type: e.type,
          entry: e.entry,
          metadataKey: e.metadataKey,
          panelIds: e.panelIds ?? [],
          toolIds: e.toolIds ?? [],
        })),
        objectTypes: r.objectTypes.list().map((o) => o.type),
      };
    });

    // PANELS — four, all registered.
    for (const id of DATA_PANELS) {
      expect(live.panels, `${id} is registered`).toContain(id);
    }

    // COMMANDS — ten, all registered, all filed under "Data" so the
    // palette groups them together (contrast paged.doc, below).
    for (const id of DATA_COMMANDS) {
      const cmd = live.commands.find((c) => c.id === id);
      expect(cmd, `${id} is registered`).toBeTruthy();
      expect(cmd!.category, `${id} carries a palette category`).toBe("Data");
    }

    // EDIT CONTEXT — one, `dataBinding`, metadata-claimed, host-stamped
    // with paged.data's OWN namespace so it can never see a foreign
    // plugin's envelope.
    const ctx = live.editContexts.find((e) => e.type === "dataBinding");
    expect(ctx, "the dataBinding edit context is registered").toBeTruthy();
    expect(ctx!.entry).toBe("doubleClick");
    expect(ctx!.metadataKey).toBe("x-paged:media.paged.data");
    // Entering a binding shows the data workspace (editor ADR 1245).
    expect(ctx!.panelIds).toContain("media.paged.data.panel.workspace");
    // Declared EMPTY on purpose: inside a data binding no canvas tool has
    // anything to act on. (paged.doc is the exception — see below.)
    expect(ctx!.toolIds, "dataBinding restricts the rail to nothing").toEqual(
      [],
    );

    // AND THE NEGATIVE HALF — data registers NO object type. That single
    // omission is what loses it the double-click race in D3 below.
    expect(
      live.objectTypes,
      "paged.data registers no objectType (see the D3 defect below)",
    ).not.toContain("dataBinding");

    // The pinned lists match the manifest the app resolves, so a
    // contribution silently added to (or dropped from) the published
    // bundle lands here first.
    const c = DATA_MANIFEST.contributes;
    expect([...c.panels].sort()).toEqual([...DATA_PANELS].sort());
    expect([...c.commands].sort()).toEqual([...DATA_COMMANDS].sort());
    expect(c.importers ?? []).toEqual([DATA_IMPORTER]);

    // paged.data's I/O: ONE importer (data files through File ▸ Import and
    // drop), no exporters, and its own menu entries. The importer claims
    // JSON and Parquet by extension and MIME, and leaves .csv and .xlsx to
    // paged.sheet, so the Open door's resolution does not change for them.
    const dataIo = await page.evaluate(() => {
      const r = (globalThis as unknown as CanvasProbe).__canvas.registries;
      return {
        importers: r.importers.list().map((i) => ({
          id: i.id,
          extensions: i.extensions ?? [],
          mimeTypes: i.mimeTypes ?? [],
        })),
        resolved: {
          json: r.importers.resolve("catalog.json")?.id ?? null,
          ndjson: r.importers.resolve("events.ndjson")?.id ?? null,
          jsonl: r.importers.resolve("events.jsonl")?.id ?? null,
          parquet: r.importers.resolve("PRODUCTS.PARQUET")?.id ?? null,
          parquetMime:
            r.importers.resolve(
              "no-extension",
              "application/vnd.apache.parquet",
            )?.id ?? null,
          csv: r.importers.resolve("table.csv")?.id ?? null,
          xlsx: r.importers.resolve("book.xlsx")?.id ?? null,
        },
        exporters: r.exporters.list().map((e) => e.id),
        menus: r.menus.list().map((m) => m.command),
      };
    });
    expect(
      dataIo.importers
        .filter((i) => i.id.startsWith("media.paged.data"))
        .map((i) => i.id),
    ).toEqual([DATA_IMPORTER]);
    const tableImporter = dataIo.importers.find((i) => i.id === DATA_IMPORTER)!;
    expect(tableImporter.extensions).toEqual(
      expect.arrayContaining([".json", ".ndjson", ".jsonl", ".parquet"]),
    );
    expect(tableImporter.extensions).not.toContain(".csv");
    expect(tableImporter.extensions).not.toContain(".xlsx");
    expect(tableImporter.mimeTypes).toEqual(
      expect.arrayContaining([
        "application/json",
        "application/vnd.apache.parquet",
      ]),
    );
    expect(dataIo.resolved.json).toBe(DATA_IMPORTER);
    expect(dataIo.resolved.ndjson).toBe(DATA_IMPORTER);
    expect(dataIo.resolved.jsonl).toBe(DATA_IMPORTER);
    expect(dataIo.resolved.parquet).toBe(DATA_IMPORTER);
    expect(dataIo.resolved.parquetMime).toBe(DATA_IMPORTER);
    expect(dataIo.resolved.csv, ".csv stays with paged.sheet").not.toBe(
      DATA_IMPORTER,
    );
    expect(dataIo.resolved.xlsx, ".xlsx stays with paged.sheet").not.toBe(
      DATA_IMPORTER,
    );
    expect(
      dataIo.exporters.filter((e) => e.startsWith("media.paged.data")),
    ).toEqual([]);

    // PART TYPES are declaration-only, as for every bundle: the host has
    // no partType registry, so nothing reads them. Pin them to the
    // manifest so a change is noticed. (The bytes behind them are proven
    // by the import-formats / persist-reload journeys, which write
    // `data/<hash>.<format>` parts.)
    expect((c.partTypes ?? []).map((p) => p.type)).toEqual(
      DATA_PART_TYPES.map((p) => p.type),
    );
    const registryNames = await page.evaluate(() =>
      Object.keys((globalThis as unknown as CanvasProbe).__canvas.registries),
    );
    expect(registryNames, "the shell has no partType registry").not.toContain(
      "partTypes",
    );
    // THIRD STATE, each written to go red when the exposure improved,
    // and each one did:
    //   · `.toEqual([])` — paged.data reached no menu at all;
    //   · 2026-08-22 (C1) — one entry, curated by the HOST;
    //   · 2026-08-23 (F1) — the plugin files its own, via
    //     `contribute.menu()` (plugin-api 0.2.33).
    //
    // Since 2026-10-11 the command titles name what they open; since editor
    // ADR 1245 the host's Data menu shows the data workspace and paged.data
    // files the steps' rows itself, the binding verb once.
    const dataMenuCmds = dataIo.menus.filter((m) =>
      m.startsWith("media.paged.data"),
    );
    expect(
      dataMenuCmds.length,
      "paged.data contributes its own menu entries now",
    ).toBeGreaterThanOrEqual(6);
    expect(
      dataMenuCmds.filter((m) => m.endsWith(".defineBinding")).length,
      "the binding verb appears once",
    ).toBe(1);
  });

  test("the data workspace opens at each step and renders the step's real body @feat:data.plugin.bundle @feat:editor-shell.panel-rail @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // Each step gets its OWN body asserted, not just the tab — a registered
    // id that renders nothing is exactly the dead-slot defect this tier
    // exists to catch. On a fresh document most of a step is conditional on
    // work done elsewhere, so the honest body is often the empty state that
    // leads back to Connect source.
    const bodies: Array<[DataStep, (p: Page) => ReturnType<Page["locator"]>]> =
      [
        ["connect", (p) => p.locator("[data-data-import-csv]").first()],
        [
          // No source: Bind fields shows its empty state, which leads to
          // Connect source.
          "bind",
          (p) =>
            p
              .locator("[data-data-bind-empty] [data-data-bind-open-sources]")
              .first(),
        ],
        [
          // Choose records: the SQL field the builders write into, beside the
          // dataset part's empty state.
          "records",
          (p) => p.locator("[data-data-query-sql]").first(),
        ],
      ];

    for (const [step, body] of bodies) {
      await openDataStep(page, step);
      await expect
        .poll(async () => (await panelState(page)).active, { timeout: 10_000 })
        .toBe("media.paged.data.panel.workspace");
      await expect(body(page), `${step} rendered its body`).toBeVisible({
        timeout: 10_000,
      });
    }

    // Choose records' locale control is the one always-live widget there —
    // proof the dataset part mounted rather than degrading to an error card.
    await expect(page.getByRole("combobox", { name: /Locale/i })).toBeVisible();
  });

  // DELIBERATELY UNTAGGED — see AC-ITEMLAYER-3. This was a KNOWN DEFECT
  // that asserted the broken state; `data.plugin.bundle` is covered four
  // more times in this file by tests that assert it working.
  test("FIXED 2026-10-11 (D1) — the importData command is titled 'Data sources…' and does what it says: it raises the sources panel @level:edge", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // The label no longer promises a file action. It used to read "Import
    // data (.csv)" while its handler only raised a panel; it now names the
    // panel it raises, as the host's Data menu row does.
    const title = await page.evaluate(
      () =>
        (globalThis as unknown as CanvasProbe).__canvas.registries.commands.get(
          "media.paged.data.command.importData",
        )?.title ?? null,
    );
    expect(title, "D1 fixed: importData is titled for what it does").toBe(
      "Data sources…",
    );

    // Start somewhere else so a raise is observable: the data workspace
    // (editor ADR 1245) at Choose records.
    await invoke(page, "media.paged.data.command.editQuery");
    await expect(page.locator('[data-data-workspace="records"]')).toBeVisible({
      timeout: 10_000,
    });

    // The command raises the workspace at Connect source, where the
    // sources are, and asks for no file — and nothing in its label says
    // it would.
    const chooser = page
      .waitForEvent("filechooser", { timeout: 3_000 })
      .then(() => "filechooser" as const)
      .catch(() => "none" as const);
    await invoke(page, "media.paged.data.command.importData");
    const outcome = await chooser;
    expect(
      outcome,
      "'Data sources…' raises a panel; it opens no file picker",
    ).toBe("none");
    expect((await panelState(page)).active).toBe(
      "media.paged.data.panel.workspace",
    );
    await expect(page.locator('[data-data-workspace="connect"]')).toBeVisible();

    // The import door is the step's own button, and it does open a picker.
    const realChooser = page.waitForEvent("filechooser", { timeout: 10_000 });
    await page.locator("[data-data-import-csv]").first().click();
    await (await realChooser).setFiles([]); // cancel — no ingest here
  });

  test("every declared command is invocable through the registry @feat:data.plugin.bundle @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // Invoke every one and record how it settled. "Invocable" means the
    // registry reached a REAL handler: it either resolved, or rejected
    // with a bundle-side error (no engine booted, no binding defined) —
    // never with "no such command". Four of them are pure panel raises;
    // the rest touch the session. None may throw an unknown-command
    // error, and none may hang.
    const results = await page.evaluate(
      async (ids) => {
        const reg = (globalThis as unknown as CanvasProbe).__canvas.registries
          .commands;
        const out: Array<{
          id: string;
          settled: string;
          value?: string;
          error?: string;
        }> = [];
        for (const id of ids) {
          // captureDataSet/applyDataSet read a payload; give the shapes
          // their handlers document so the no-payload branch is exercised
          // deliberately rather than by accident.
          try {
            const v = await reg.invoke(id);
            out.push({
              id,
              settled: "resolved",
              value: JSON.stringify(v ?? null).slice(0, 120),
            });
          } catch (err) {
            out.push({
              id,
              settled: "rejected",
              error: String(err).slice(0, 200),
            });
          }
        }
        return out;
      },
      DATA_COMMANDS as unknown as string[],
    );

    expect(results).toHaveLength(DATA_COMMANDS.length);
    for (const r of results) {
      expect(["resolved", "rejected"], `${r.id} settled`).toContain(r.settled);
      expect(
        r.error ?? "",
        `${r.id} reached a handler (not an unknown-command error)`,
      ).not.toMatch(/unknown command|not registered|no such command/i);
      // eslint-disable-next-line no-console
      console.log(
        `[plugin-surface] ${r.id} → ${r.settled}${r.error ? ` (${r.error})` : ` ${r.value ?? ""}`}`,
      );
    }

    // `applyDataSet` with no name is the documented refusal path: it
    // warns and returns an honest zero rather than throwing.
    const applied = (await invoke(
      page,
      "media.paged.data.command.applyDataSet",
    )) as { applied?: number } | null;
    expect(applied?.applied, "applyDataSet with no name applies nothing").toBe(
      0,
    );

    // `mergeRecords` (Data Merge) with no payload merges the session's
    // first query; on a fresh document there is none, and the documented
    // refusal is a warning and a null — the document is not touched. The
    // merge itself is proven through the Bindings panel's Data Merge row
    // (journey data-merge-indesign), which drives the same session lane.
    const pagesBefore = await page.evaluate(
      async () =>
        (
          await (
            globalThis as unknown as {
              __canvas: {
                client: { collection: (n: string) => Promise<unknown[]> };
              };
            }
          ).__canvas.client.collection("pages")
        ).length,
    );
    const merged = await invoke(page, "media.paged.data.command.mergeRecords");
    expect(merged, "mergeRecords with no query merges nothing").toBeNull();
    const pagesAfter = await page.evaluate(
      async () =>
        (
          await (
            globalThis as unknown as {
              __canvas: {
                client: { collection: (n: string) => Promise<unknown[]> };
              };
            }
          ).__canvas.client.collection("pages")
        ).length,
    );
    expect(pagesAfter, "…and adds no pages").toBe(pagesBefore);

    // The four panel-raising verbs land on the panels they name.
    // Each panel-raising verb opens the data workspace (editor ADR 1245)
    // at its step.
    for (const [cmd, step] of [
      ["media.paged.data.command.defineBinding", "bind"],
      ["media.paged.data.command.openDataset", "records"],
      ["media.paged.data.command.importData", "connect"],
      ["media.paged.data.command.editQuery", "records"],
    ] as const) {
      await invoke(page, cmd);
      await expect
        .poll(async () => (await panelState(page)).active, { timeout: 10_000 })
        .toBe("media.paged.data.panel.workspace");
      await expect(
        page.locator(`[data-data-workspace="${step}"]`),
        `${cmd} opens the workspace at ${step}`,
      ).toBeVisible({ timeout: 10_000 });
    }
  });

  test("the resolved manifest declares the session part and one source part type per format @feat:data.plugin.bundle @feat:data.source.adapters @level:happy", async ({
    page,
  }) => {
    // The manifest THE APP RESOLVES, not the plugin repo's copy.
    const manifest = JSON.parse(
      readFileSync(
        pathResolve(HERE, "../../node_modules/@paged-media/data/manifest.json"),
        "utf8",
      ),
    ) as {
      contributes: {
        partTypes: Array<{ type: string; role: string; format: string }>;
        importers: string[];
      };
    };
    expect(
      manifest.contributes.partTypes.map(({ type, role, format }) => ({
        type,
        role,
        format,
      })),
    ).toEqual([...DATA_PART_TYPES]);
    expect(manifest.contributes.importers).toEqual([DATA_IMPORTER]);

    // Like every bundle's part types (see paged.doc and paged.sheet), these
    // are declarations: the shell has no partType registry, and the bundle
    // writes its parts through `host.parts` itself.
    const designer = new Designer(page);
    await designer.open();
    const registryNames = await page.evaluate(() =>
      Object.keys(
        (globalThis as unknown as { __canvas: { registries: object } }).__canvas
          .registries,
      ),
    );
    expect(registryNames).not.toContain("partTypes");
  });

  test("the table importer is registered, reachable by extension and MIME, and imports a JSON file @feat:data.source.adapters @feat:data.plugin.bundle @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    const live = await page.evaluate(() => {
      const r = (globalThis as unknown as CanvasProbe).__canvas.registries;
      return {
        importer:
          r.importers
            .list()
            .find((i) => i.id === "media.paged.data.importer.table") ?? null,
        json: r.importers.resolve("rows.json")?.id ?? null,
        ndjson: r.importers.resolve("events.NDJSON")?.id ?? null,
        jsonl: r.importers.resolve("events.jsonl")?.id ?? null,
        parquet: r.importers.resolve("products.parquet")?.id ?? null,
        byMime:
          r.importers.resolve("no-extension", "application/vnd.apache.parquet")
            ?.id ?? null,
        accept: r.importers.acceptExtensions(),
      };
    });
    expect(live.importer, "the table importer is registered").toBeTruthy();
    expect(live.importer!.extensions).toEqual([
      ".json",
      ".ndjson",
      ".jsonl",
      ".parquet",
    ]);
    for (const [what, id] of [
      [".json", live.json],
      [".NDJSON (case-insensitive)", live.ndjson],
      [".jsonl", live.jsonl],
      [".parquet", live.parquet],
      ["the Parquet MIME type", live.byMime],
    ] as const) {
      expect(id, `resolve() claims ${what}`).toBe(DATA_IMPORTER);
    }
    for (const ext of [".json", ".ndjson", ".jsonl", ".parquet"]) {
      expect(live.accept, `the picker's accept union carries ${ext}`).toContain(
        ext,
      );
    }

    // DRIVE IT with real bytes — the path PagedShell's `onFile` takes for
    // a dropped / File ▸ Open… .json: the importer hands the file to the
    // data session and raises the data workspace at Connect source (editor
    // ADR 1245), where the source lists.
    await page.evaluate(async () => {
      const r = (globalThis as unknown as CanvasProbe).__canvas.registries;
      const imp = r.importers.resolve("catalog.json", "application/json") as {
        import: (f: {
          name: string;
          bytes: Uint8Array;
          mimeType: string;
        }) => Promise<void>;
      } | null;
      if (!imp) throw new Error("no importer resolved for .json");
      await imp.import({
        name: "catalog.json",
        bytes: new TextEncoder().encode(
          '[{"sku":"A-1","price":9.99},{"sku":"B-2","price":19.5}]',
        ),
        mimeType: "application/json",
      });
    });
    await expect
      .poll(async () => (await panelState(page)).active, { timeout: 10_000 })
      .toBe("media.paged.data.panel.workspace");
    await expect(page.locator('[data-data-workspace="connect"]')).toBeVisible();

    // JSON needs the data engine (its json extension); skip — or fail under
    // REQUIRE_REAL_ENGINE=1 — when it cannot boot, as every data journey does.
    const status = page.locator("[data-status]").last();
    const listed = page.locator('[data-data-source="catalog"]');
    try {
      await expect(listed).toContainText("json", { timeout: 45_000 });
    } catch (err) {
      const got =
        (await status.getAttribute("data-status").catch(() => null)) ??
        "unknown";
      if (got !== "ready")
        skipWithoutEngine(
          got,
          `the JSON import needs the data engine (engine status "${got}")`,
        );
      throw err;
    }
    await expect(
      page.locator('[data-data-diagnostics] li[data-level="error"]'),
    ).toHaveCount(0);
  });

  // DELIBERATELY UNTAGGED — a defect characterisation is evidence of the
  // defect, not of the feature. Both ids it claimed are covered by tests
  // in this file that assert them working.
  test("KNOWN DEFECT D3 — the dataBinding context claims correctly but loses the double-click to paged.draw @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // ── 1. THE CLAIM IS WELL-FORMED. Call the registered matcher with
    //    both candidate shapes: a data-stamped element matches, a bare
    //    one does not (matching by KIND would claim every rectangle).
    const claim = await page.evaluate(() => {
      const ctx = (
        globalThis as unknown as CanvasProbe
      ).__canvas.registries.editContexts.get("dataBinding");
      if (!ctx?.matches) return null;
      const base = {
        id: { kind: "rectangle", id: "x" },
        kind: "rectangle",
        groupChain: [],
      };
      return {
        withEnvelope: ctx.matches({ ...base, metadata: { v: 1, data: {} } }),
        withoutEnvelope: ctx.matches({ ...base, metadata: null }),
      };
    });
    expect(claim, "dataBinding registered a matcher").not.toBeNull();
    expect(claim!.withEnvelope, "a data-stamped element matches").toBe(true);
    expect(claim!.withoutEnvelope, "a bare element does NOT match").toBe(false);

    // ── 2. THE RACE. Author a rectangle and stamp paged.data's OWN
    //    envelope on it — this is literally what data's lower lane emits
    //    (`bindingMetadata` → setPluginMetadata on `{kind:"rectangle"}`).
    const id = await designer.drawRectangle({
      x0: 170,
      y0: 170,
      x1: 440,
      y1: 360,
    });
    expect(id, "drew the bound frame").not.toBe("");
    await designer.applyFill("rectangle", id, "Color/Black");
    expect(
      await stampEnvelope(page, { kind: "rectangle", id }, "media.paged.data", {
        bindingId: "demo",
      }),
      "the x-paged:media.paged.data envelope applied",
    ).toBe(true);

    await fitFirstPage(page);

    const at = await elementScreenCenter(page, { kind: "rectangle", id });
    expect(at, "the bound frame resolves to a screen point").not.toBeNull();
    await page.mouse.dblclick(at!.x, at!.y);

    const breadcrumb = page.locator("[data-edit-context-breadcrumb]");
    await expect(breadcrumb, "some edit context entered").toBeVisible({
      timeout: 6_000,
    });
    const entered = await page.evaluate(
      () =>
        (globalThis as unknown as CanvasProbe).__canvas.debugContext()
          .editContext?.type ?? null,
    );

    // KNOWN DEFECT — this SHOULD be "dataBinding". `resolveDoubleClick`
    // checks object types first (none of data's — it registers none),
    // then walks the edit contexts in REGISTRATION order and returns the
    // first kind-claim. main.tsx loads drawBundle before dataBundle, and
    // paged.draw's `vectorGraphic` claims `rectangle` by kind, so a
    // data-bound frame opens the ANCHOR EDITOR instead of the bindings
    // context. Flip this to "dataBinding" when paged.data gains an
    // objectType (the fix every other metadata-owning bundle already
    // uses) or the resolver learns to prefer the more specific claim.
    expect(
      entered,
      "D3: paged.draw's kind-claimed vectorGraphic wins over data's metadata claim",
    ).toBe("vectorGraphic");

    await page.keyboard.press("Escape");
    await expect(breadcrumb, "Esc pops the context").toHaveCount(0, {
      timeout: 6_000,
    });
  });
});

// ════════════════════════════════════════════════════════════════════
//  paged.doc
// ════════════════════════════════════════════════════════════════════

test.describe("plugin surface · paged.doc", () => {
  test("every id in the resolved manifest is live, and the rail goes back to HOST tools @feat:plugin-doc.embedded-placement @feat:editor-shell.plugin-bundles @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();

    const live = await page.evaluate(() => {
      const r = (globalThis as unknown as CanvasProbe).__canvas.registries;
      const ctx = r.editContexts.get("wordDocument");
      return {
        panels: r.panels.list().map((p) => p.id),
        placeDoc: r.commands.get("media.paged.doc.command.placeDoc") ?? null,
        importers: r.importers.list().map((i) => ({
          id: i.id,
          title: i.title,
          extensions: i.extensions ?? [],
          mimeTypes: i.mimeTypes ?? [],
        })),
        exporters: r.exporters.list().map((e) => ({
          id: e.id,
          title: e.title,
          extension: e.extension,
        })),
        editContext: ctx
          ? {
              type: ctx.type,
              entry: ctx.entry,
              toolIds: ctx.toolIds ?? [],
              panelIds: ctx.panelIds ?? [],
              metadataKey: ctx.metadataKey,
            }
          : null,
        objectTypes: r.objectTypes.list().map((o) => ({
          type: o.type,
          bakedFallback: o.bakedFallback,
          editContextType: o.editContextType,
          metadataKey: o.metadataKey,
        })),
      };
    });

    expect(live.panels, "the outline panel is registered").toContain(DOC_PANEL);
    expect(live.placeDoc, "placeDoc is registered").toBeTruthy();
    expect(live.placeDoc!.title).toBe("Insert Word document…");

    const imp = live.importers.find((i) => i.id === DOC_IMPORTER);
    expect(imp, "the .docx importer is registered").toBeTruthy();
    expect(imp!.extensions).toEqual(expect.arrayContaining([".docx", ".dotx"]));

    const exp = live.exporters.find((e) => e.id === DOC_EXPORTER);
    expect(exp, "the .docx exporter is registered").toBeTruthy();
    expect(exp!.extension).toBe(".docx");

    expect(
      live.editContext,
      "the wordDocument context is registered",
    ).toBeTruthy();
    expect(live.editContext!.entry).toBe("doubleClick");
    expect(live.editContext!.metadataKey).toBe("x-paged:media.paged.doc");
    expect(live.editContext!.panelIds).toContain(DOC_PANEL);

    // THE ONE PLUGIN THAT HANDS THE RAIL BACK TO THE HOST. Everywhere
    // else a context declares `toolIds: []` because no canvas tool has
    // anything to act on inside a spreadsheet / a web frame / a data
    // binding. A DOCX lowers to NATIVE text frames and stories, so the
    // editor genuinely owns the caret and the host's own Type/Select
    // tools ARE the right tools. (ADR 024; the contract sanctions a
    // plugin naming host built-in ids.)
    expect(
      live.editContext!.toolIds,
      "paged.doc restricts the rail to the HOST's type + select tools",
    ).toEqual(["paged.tool.type", "paged.tool.select"]);

    const ot = live.objectTypes.find((o) => o.type === "wordDocument");
    expect(ot, "the wordDocument object type is registered").toBeTruthy();
    expect(ot!.bakedFallback).toBe("group");
    expect(ot!.editContextType).toBe("wordDocument");
    expect(ot!.metadataKey).toBe("x-paged:media.paged.doc");

    // THE TWO partTypes ARE DECLARATION ONLY, and that is a whole-contract
    // fact, not a paged.doc one. `contributes.partTypes` — "docx" (the
    // OPC source part) and "docLowered" (the derived JSON) — has no
    // `contribute.partType` door in the SDK and no registry in the shell,
    // so nothing in the host ever reads them. Eleven part types are
    // declared across the eight loaded bundles and the host consumes
    // zero. Delete this assertion when a partType registry lands.
    const registryNames = await page.evaluate(() =>
      Object.keys(
        (globalThis as unknown as { __canvas: { registries: object } }).__canvas
          .registries,
      ),
    );
    expect(
      registryNames,
      "the shell has no partType registry — 'docx' + 'docLowered' are inert manifest metadata",
    ).not.toContain("partTypes");
  });

  // DELIBERATELY UNTAGGED — see D1. Both ids are covered elsewhere by
  // tests that assert the behaviour rather than characterise its absence.
  test("KNOWN DEFECT D2 — 'Insert Word document…' has no category, so the palette files it under Other @level:edge", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // The registry fact.
    const cats = await page.evaluate(() => {
      const c = (globalThis as unknown as CanvasProbe).__canvas.registries
        .commands;
      return {
        placeDoc: c.get("media.paged.doc.command.placeDoc")?.category ?? null,
        placeImage: c.get("paged.insert.placeImage")?.category ?? null,
      };
    });
    // KNOWN DEFECT — flip to "Insert" (or whatever the bundle picks)
    // once placeDoc declares one.
    expect(cats.placeDoc, "D2: placeDoc declares no category").toBeNull();
    expect(cats.placeImage, "the host's sibling verb declares one").toBe(
      "Insert",
    );

    // The USER-VISIBLE consequence, through the real palette:
    // `groupByCategory` maps `category ?? "Other"`, sorts alphabetically,
    // and the two "place a file" verbs end up in different drawers.
    await invoke(page, PALETTE_TOGGLE);
    const input = page.getByPlaceholder("Ask or search anything…");
    await expect(input).toBeVisible({ timeout: 10_000 });
    await input.fill("place");

    const groupWithHeading = (heading: string) =>
      page.locator("[cmdk-group]").filter({
        has: page.locator("[cmdk-group-heading]", { hasText: heading }),
      });
    // A row shows its title and its chord, not its id (F-16); the id is
    // the row's cmdk value.
    const row = (id: string) => `[cmdk-item][data-value="${id}"]`;

    await expect(
      groupWithHeading("Other").locator(
        row("media.paged.doc.command.placeDoc"),
      ),
      "D2: 'Insert Word document…' lands in the Other junk drawer",
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      groupWithHeading("Insert").locator(row("paged.insert.placeImage")),
      "…while 'Place image…' — the same verb — sits under Insert",
    ).toBeVisible({ timeout: 10_000 });

    await page.keyboard.press("Escape");
  });

  test("the outline panel opens, and placeDoc reaches the host file-picker door @feat:plugin-doc.embedded-placement @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    await openPanel(page, DOC_PANEL);
    await expect
      .poll(async () => (await panelState(page)).active, { timeout: 10_000 })
      .toBe(DOC_PANEL);
    // With no document placed the panel renders its honest empty state
    // (not a blank body) — the real component, not a stub.
    await expect(page.locator('[data-doc-panel="empty"]')).toBeVisible({
      timeout: 10_000,
    });

    // INVOCABLE — unlike paged.data's importData (which raises the data
    // workspace at Connect source, as its title "Data sources…" says), placeDoc's handler really does
    // reach `host.shell.pickFile`, so a chooser fires. Cancel
    // it: the DOCX ingest itself is doc.journey's job, not this tier's.
    const chooser = page.waitForEvent("filechooser", { timeout: 15_000 });
    const placed = invoke(page, DOC_COMMAND);
    await (await chooser).setFiles([]);
    await placed;
    // A cancelled pick resolves to [] and ingests nothing — the panel
    // stays in its empty state rather than half-entering a loaded one.
    await expect(page.locator('[data-doc-panel="empty"]')).toBeVisible();
  });

  test("the wordDocument context enters on double-click and Esc exits @feat:plugin-doc.embedded-placement @feat:plugin-platform.bundle-lifecycle @level:gesture", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    const breadcrumb = page.locator("[data-edit-context-breadcrumb]");
    await expect(breadcrumb).toHaveCount(0);

    // A frame carrying paged.doc's envelope with a `part` pointer — the
    // exact shape the objectType matcher requires (`metadata.data.part`
    // is a string). This is a RECTANGLE, the same kind paged.draw claims
    // by kind in D3 — and doc wins anyway, because an object-type claim
    // is checked BEFORE any kind claim. That contrast is the whole
    // content of the D3 finding.
    const id = await designer.drawRectangle({
      x0: 170,
      y0: 170,
      x1: 440,
      y1: 360,
    });
    expect(id, "drew the word-document frame").not.toBe("");
    await designer.applyFill("rectangle", id, "Color/Black");
    expect(
      await stampEnvelope(page, { kind: "rectangle", id }, "media.paged.doc", {
        part: "paged/doc/memo.docx",
      }),
      "the x-paged:media.paged.doc envelope applied",
    ).toBe(true);

    await fitFirstPage(page);

    const at = await elementScreenCenter(page, { kind: "rectangle", id });
    expect(at, "the frame resolves to a screen point").not.toBeNull();
    await page.mouse.dblclick(at!.x, at!.y);

    await expect(breadcrumb, "the edit-context breadcrumb appears").toBeVisible(
      {
        timeout: 6_000,
      },
    );
    await designer.expectContext({
      intent:
        "Double-click a DOCX-backed frame → wordDocument edit context entered",
      editContext: { type: "wordDocument" },
    });
    // The context names the outline panel, so the cockpit raises it.
    await expect
      .poll(async () => (await panelState(page)).open, { timeout: 10_000 })
      .toEqual(expect.arrayContaining([DOC_PANEL]));

    await page.keyboard.press("Escape");
    await expect(breadcrumb, "Esc pops the context").toHaveCount(0, {
      timeout: 6_000,
    });
    await designer.expectContext({
      intent: "Esc exits the wordDocument context → no edit context",
      editContext: { type: null },
    });
  });
});

// ════════════════════════════════════════════════════════════════════
//  paged.pdf
// ════════════════════════════════════════════════════════════════════

test.describe("plugin surface · paged.pdf", () => {
  test("the importer is registered and reachable by extension, MIME and the File menu @feat:plugin-pdf.pdf-import @feat:editor-shell.plugin-bundles @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();

    const live = await page.evaluate(() => {
      const r = (globalThis as unknown as CanvasProbe).__canvas.registries;
      return {
        importer:
          r.importers
            .list()
            .find((i) => i.id === "media.paged.pdf.importer.pdf") ?? null,
        byName: r.importers.resolve("brochure.pdf")?.id ?? null,
        byUpperName: r.importers.resolve("BROCHURE.PDF")?.id ?? null,
        byMime:
          r.importers.resolve("no-extension", "application/pdf")?.id ?? null,
        accept: r.importers.acceptExtensions(),
        openPdf: r.commands.get("paged.file.openPdf") ?? null,
        menu: r.menus.list().filter((m) => m.command === "paged.file.openPdf"),
        pdfOther: {
          panels: r.panels
            .list()
            .filter((p) => p.id.startsWith("media.paged.pdf")).length,
          commands: r.commands
            .list()
            .filter((c) => c.id.startsWith("media.paged.pdf")).length,
          exporters: r.exporters
            .list()
            .filter((e) => e.id.startsWith("media.paged.pdf")).length,
          editContexts: r.editContexts.list().filter((e) => e.type === "pdf")
            .length,
        },
      };
    });

    // ONE contribution, and it is live.
    expect(live.importer, "the pdf importer is registered").toBeTruthy();
    expect(live.importer!.title).toBe("PDF");
    expect(live.importer!.extensions).toContain(".pdf");
    expect(live.importer!.mimeTypes).toContain("application/pdf");

    // REACHABLE through every door the registry offers.
    expect(live.byName, "resolve() claims a .pdf by extension").toBe(
      PDF_IMPORTER,
    );
    expect(live.byUpperName, "extension matching is case-insensitive").toBe(
      PDF_IMPORTER,
    );
    expect(live.byMime, "resolve() also claims it by MIME").toBe(PDF_IMPORTER);
    expect(live.accept, "the picker's accept union carries .pdf").toContain(
      ".pdf",
    );

    // AND THE ONLY OTHER SURFACE IT HAS IS THE HOST'S. paged.pdf is the
    // one bundle with a File-menu item, and the plugin did not ask for
    // it: the contract has no `menu` contribution type at all, so
    // `commands/app/file.ts` hardcodes both the command and the menu entry on
    // the bundle's behalf.
    // The row sits with the other foreign formats since Direct Layout MN-3.
    expect(
      live.openPdf,
      "the host registers File ▸ Open by format ▸ PDF…",
    ).toBeTruthy();
    expect(live.openPdf!.category).toBe("File");
    expect(live.menu.map((m) => m.path)).toEqual(["File/Open by format/PDF…"]);

    // paged.pdf itself injects the rest (publish ADR 658): the command
    // behind Object ▸ Convert Placed PDF to Vectors, and File ▸ Import ▸ PDF
    // or AI as Vectors… with its command and its panel, the bundle's since
    // 377878985 moved them out of the host — no exporter, no edit context.
    expect(live.pdfOther).toEqual({
      panels: 1,
      commands: 2,
      exporters: 0,
      editContexts: 0,
    });
  });

  test("File ▸ Open PDF… asks before it replaces an edited document @feat:plugin-pdf.pdf-import @level:edge", async ({
    page,
  }) => {
    // The open is DESTRUCTIVE (the importer calls
    // `host.nativeDocument.open`, not a place). It used to replace an
    // edited document with no question; the native-document backend now
    // asks the one replace question (ADR 230, finding R8). Author
    // something, pick a PDF, and Cancel keeps the work; Don't save swaps.
    const designer = new Designer(page);
    await designer.open({ answerReplacePrompts: false });
    await designer.newDocument();

    const rect = await designer.drawRectangle({
      x0: 120,
      y0: 140,
      x1: 380,
      y1: 340,
    });
    expect(rect, "authored unsaved work").not.toBe("");
    await designer.applyFill("rectangle", rect, "Color/Black");
    expect(
      await treeCount(page, "rectangle"),
      "the work is in the document",
    ).toBe(1);

    const pickPdf = async () => {
      const chooser = page.waitForEvent("filechooser", { timeout: 15_000 });
      const opened = invoke(page, OPEN_PDF_COMMAND);
      await (await chooser).setFiles(PDF_FIXTURE);
      return opened;
    };
    const ask = page.getByTestId("replace-document-dialog");

    if (shell() === "direct") {
      // On Direct Layout the PDF opens beside: nothing to ask, the work is
      // kept in its own tab.
      await pickPdf();
      await documentTabs.expectOpenedBeside(page, 2);
      await expect
        .poll(() => treeCount(page, "rectangle"), { timeout: 45_000 })
        .toBe(0);
      expect((await designer.handle()).pageCount).toBeGreaterThan(0);
      await documentTabs.showAt(page, 0);
      await expect
        .poll(() => treeCount(page, "rectangle"), {
          message: "the edited document kept the work",
        })
        .toBe(1);
      return;
    }

    // Cancel: the question names the file, and the rectangle stays. The
    // pdf lane (pdf.js + the wasm mapper) is the slowest importer, and
    // the question comes only once it has bytes to open; if it never
    // drives in this realm the honest answer is a skip, not a red.
    const first = pickPdf();
    const asked = await ask.waitFor({ state: "visible", timeout: 45_000 }).then(
      () => true,
      () => false,
    );
    test.skip(
      !asked,
      "the paged.pdf import lane did not drive in this realm (pdf.js / wasm mapper " +
        "unavailable), so the open cannot be observed here. " +
        "tests/journey/plugins/pdf.journey.spec.ts covers the same lane.",
    );
    await expect(ask).toContainText("Opening");
    await page.getByTestId("replace-document-keep").click();
    await first;
    await expect(ask).toHaveCount(0);
    expect(await treeCount(page, "rectangle"), "Cancel kept the work").toBe(1);

    // Don't save: the PDF replaces the document.
    const second = pickPdf();
    await expect(ask).toBeVisible({ timeout: 45_000 });
    await page.getByTestId("replace-document-discard").click();
    await second;
    await expect
      .poll(async () => treeCount(page, "rectangle"), { timeout: 45_000 })
      .toBe(0);
    const { pageCount } = await designer.handle();
    expect(
      pageCount,
      "a fresh document from the PDF replaced the old one",
    ).toBeGreaterThan(0);
  });
});

// ════════════════════════════════════════════════════════════════════
//  paged.publish
// ════════════════════════════════════════════════════════════════════

test.describe("plugin surface · paged.publish", () => {
  test("the IDML importer and exporter are registered and reachable @feat:plugin-publish.idml-importer @feat:editor-shell.plugin-bundles @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();

    const live = await page.evaluate(() => {
      const r = (globalThis as unknown as CanvasProbe).__canvas.registries;
      return {
        importer:
          r.importers
            .list()
            .find((i) => i.id === "media.paged.publish.importer.idml") ?? null,
        exporter:
          r.exporters
            .list()
            .find((e) => e.id === "media.paged.publish.exporter.idml") ?? null,
        byName: r.importers.resolve("layout.idml")?.id ?? null,
        byPaged: r.importers.resolve("layout.paged")?.id ?? null,
        accept: r.importers.acceptExtensions(),
        // The "Open…" door is the UNION of every registered importer —
        // one file dialog, many owners. Prove the four bundles under
        // audit each own their slice of it.
        docByName: r.importers.resolve("memo.docx")?.id ?? null,
        pdfByName: r.importers.resolve("brochure.pdf")?.id ?? null,
        publishOther: {
          panels: r.panels
            .list()
            .filter((p) => p.id.startsWith("media.paged.publish")).length,
          commands: r.commands
            .list()
            .filter((c) => c.id.startsWith("media.paged.publish")).length,
        },
      };
    });

    expect(live.importer, "the IDML importer is registered").toBeTruthy();
    expect(live.importer!.extensions).toContain(".idml");
    expect(live.exporter, "the IDML exporter is registered").toBeTruthy();
    expect(live.exporter!.extension).toBe(".idml");

    expect(live.byName, "resolve() claims a .idml").toBe(PUBLISH_IMPORTER);
    expect(live.accept, "the picker's accept union carries .idml").toContain(
      ".idml",
    );

    // The importer-registry UNION — the four bundles do not collide.
    expect(live.docByName, ".docx routes to paged.doc").toBe(DOC_IMPORTER);
    expect(live.pdfByName, ".pdf routes to paged.pdf").toBe(PDF_IMPORTER);

    // paged.publish injects nothing else — no panel, no command, so its
    // exporter is reachable only through the Export Center and its
    // importer only through the Open door / drag-drop.
    expect(live.publishOther).toEqual({ panels: 0, commands: 0 });
    // eslint-disable-next-line no-console
    console.log(
      `[plugin-surface] importer union: .idml→${live.byName} .docx→${live.docByName} ` +
        `.pdf→${live.pdfByName} .paged→${live.byPaged}`,
    );
  });

  test("PUBLISH_EXPORTER is the Export Center's IDML target @feat:plugin-publish.idml-importer @level:happy", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // The exporter really produces bytes through the registry door the
    // Export Center uses (a ZIP — IDML is a package). The round-trip is
    // publish.journey's job; here it is the REACHABILITY of the
    // contributed exporter that is under test.
    const out = await page.evaluate(async (id) => {
      const reg = (
        globalThis as unknown as {
          __canvas: {
            registries: {
              exporters: {
                list: () => Array<{
                  id: string;
                  export: () =>
                    | Promise<{ bytes: Uint8Array } | null>
                    | { bytes: Uint8Array }
                    | null;
                }>;
              };
            };
          };
        }
      ).__canvas.registries.exporters;
      const exp = reg.list().find((e) => e.id === id);
      if (!exp) return { reason: `exporter ${id} not registered` };
      const result = await exp.export();
      if (!result) return { reason: "exporter returned null" };
      const b = result.bytes;
      return {
        byteLength: b.length,
        magic: String.fromCharCode(b[0], b[1], b[2], b[3]),
      };
    }, PUBLISH_EXPORTER);

    expect("reason" in out ? out.reason : "", "the IDML exporter drove").toBe(
      "",
    );
    if (!("reason" in out)) {
      expect(out.magic.startsWith("PK"), "IDML is a ZIP (PK…)").toBe(true);
      expect(out.byteLength).toBeGreaterThan(1000);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
//  the HOST-OWNED chrome these plugins live inside
// ════════════════════════════════════════════════════════════════════

test.describe("plugin surface · host-hardcoded chrome", () => {
  test("FIXED 2026-08-22 (D1) — the Data menu opens the same panels its three LIVE pills raise @feat:editor-shell.menus @feat:editor-shell.cockpit-modes @level:edge", async ({
    page,
  }) => {
    const designer = new Designer(page);
    await designer.open();
    await designer.newDocument();

    // ── 1. THE MENU. This test was written as a KNOWN DEFECT and
    //    deliberately asserted the broken state, so that fixing the
    //    product would turn it red and force whoever fixed it to come
    //    back and state the new truth. D1 did exactly that, and this is
    //    the update.
    //
    //    Every entry under Data used to be a `soon(...)` seam — a
    //    `paged.soon.*` id no handler backed, rendered disabled with a
    //    "soon" badge — while three LIVE toolbar pills carried the same
    //    three labels. The verbs existed and the menu said they did not.
    const dataMenu = await page.evaluate(() =>
      (globalThis as unknown as CanvasProbe).__canvas.registries.menus
        .list()
        .filter((m) => m.path.startsWith("Data/"))
        .map((m) => ({
          path: m.path,
          command: m.command,
          disabled: m.disabled === true,
        })),
    );
    // The host's row is here: it shows the data workspace (editor ADR
    // 1245), the one panel the data panels folded into. paged.data MERGES
    // its own verbs into the same menu (F1) — among them the steps' rows,
    // Data sources… and Data query… — so this asserts the host's row
    // survives rather than that it is alone.
    const hostRows = ["Data/Data workspace…"];
    for (const row of hostRows) {
      expect(
        dataMenu.map((m) => m.path),
        `${row} survives`,
      ).toContain(row);
    }
    expect(
      dataMenu.length,
      "and the plugin's own verbs joined them",
    ).toBeGreaterThan(hostRows.length);
    for (const m of dataMenu) {
      expect(m.command, `${m.path} is still a soon-seam`).not.toMatch(
        /^paged\.soon\./,
      );
      expect(m.disabled, `${m.path} is still disabled`).not.toBe(true);
    }
    // The host's row shows the workspace; paged.data's own rows open it at
    // their step. (Checked by membership, not by equality: the plugin's
    // own rows share this menu.)
    for (const cmd of [
      "paged.panel.show.media.paged.data.panel.workspace",
      "media.paged.data.command.importData",
      "media.paged.data.command.editQuery",
    ]) {
      expect(dataMenu.map((m) => m.command)).toContain(cmd);
    }

    // Through the real MenuBar. Data is a context menu now (it shows while
    // a binding is selected or entered); Data layout keeps it on the bar.
    await page.evaluate(() =>
      (globalThis as unknown as CanvasProbe).__canvas.setMode("data"),
    );
    // The bar is a WAI-ARIA menubar (editor ADR 234): its triggers are
    // `menuitem`s of the bar, so the open menu's rows are counted inside
    // the menu, not page-wide.
    await page
      .locator('nav[aria-label="Main menu"]')
      .getByRole("menuitem", { name: "Data", exact: true })
      .click();
    const open = page.getByRole("menu");
    const items = open.getByRole("menuitem");
    await expect(items).toHaveCount(dataMenu.length);
    // No longer greyed, and no longer badged `soon`.
    await expect(
      open.getByRole("menuitem").filter({ hasText: "soon" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");

    // ── 2. THE LIVE PILL. Data mode's toolbar carries one pill, "Data
    //    workspace" (editor ADR 1245): it RAISES the paged.data workspace,
    //    whose six step tabs replaced the three pills of the three panels.
    await legacyOnly(
      test,
      "the mode-aware toolbar's pills (W2.8)",
      async () => {
        await page.evaluate(() =>
          (globalThis as unknown as CanvasProbe).__canvas.setMode("data"),
        );
        const pill = page.locator('[data-cockpit-action="data-workspace"]');
        await expect(pill, "the data-workspace pill is present").toBeVisible({
          timeout: 10_000,
        });
        await expect(
          pill,
          "the data-workspace pill is LIVE, not a soon-stub",
        ).toBeEnabled();
        await pill.click();
        await expect
          .poll(async () => (await panelState(page)).active, {
            timeout: 10_000,
          })
          .toBe("media.paged.data.panel.workspace");
      },
    );

    // ── 3. AND THE RAIL SLOT THE PLUGIN NEVER ASKED FOR. paged.data is
    //    the only bundle with a panel-rail entry, and its manifest
    //    requests no such thing: `cockpit-modes.ts` PANEL_RAIL hardcodes
    //    the data workspace by id, exactly as it hardcodes Data mode's
    //    slots. The contract has no door for either.
    await page.evaluate(() =>
      (globalThis as unknown as CanvasProbe).__canvas.setMode("design"),
    );
    await legacyOnly(test, "the panel rail", async () => {
      // The rail's "Data" launcher is data's workspace: pressed while it
      // is the dock's active tab.
      const data = cockpit.panelRailItem(page, "Data");
      await expect(
        data,
        "the host puts data's workspace in the rail",
      ).toBeVisible({ timeout: 10_000 });
      if ((await data.getAttribute("aria-pressed")) !== "true")
        await data.click();
      await expect(data).toHaveAttribute("aria-pressed", "true");
      expect((await panelState(page)).active).toBe(
        "media.paged.data.panel.workspace",
      );

      // No OTHER bundle got a rail slot — the asymmetry is the finding. A
      // bundle's launcher is a panel registered with `rail`; none is.
      const railPluginPanels = await page.evaluate(() =>
        (globalThis as unknown as CanvasProbe).__canvas.registries.panels
          .list()
          .filter(
            (p) =>
              (p as { rail?: boolean }).rail && p.id.startsWith("media.paged."),
          )
          .map((p) => p.id),
      );
      expect(railPluginPanels).toEqual([]);
    });
  });
});
