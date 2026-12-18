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

// Direct Layout 31.03 — a workbook snapshot of a published dataset, over the
// real sheet engine (happy-dom, `bun run test:dom`): the snapshot is made
// explicitly, a newer revision waits for a review that lists the local edits
// it would replace, Cancel changes nothing, and a query result of the
// document's data opens read only.
//
// The source relationship and the snapshot's comparison base are stored with
// the workbook (sheet ADR 535): the claim reopens the document from the parts
// the first session saved, and the workbook still names revision 8, revision
// 9 is offered against the stored base, and a query result reopens read
// only. The engine compares typed values: revision 9 sends one unchanged
// price as the text "3.20" of a numeric field, which is no change.

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement } from "react";

import type {
  PluginManifest,
  ProviderRecordSet,
} from "@paged-media/plugin-api";
import {
  createBundleHost,
  createDataRegistry,
  fakeDataService,
  silentConsole,
} from "@paged-media/plugin-sdk";
import { createFakeEditor } from "@paged-media/plugin-sdk/gesture-kit";

import { initSheetWasm, unitEnv, type SheetEnv } from "./conformance/env";
import { ENGINE_BUILT } from "./perf/workload";

const DATASETS = "media.paged.sheet.panel.datasets";
const WORKBOOK = "media.paged.sheet.panel.workbook";
const GRID = "media.paged.sheet.panel.grid";

const SERVER: PluginManifest = {
  id: "media.paged.data",
  name: "data",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: { data: { serve: true } },
};

const FIELDS = [
  { name: "SKU", ty: "text" },
  { name: "Price", ty: "float" },
];

const q = (root: ParentNode, sel: string): HTMLElement => {
  const el = root.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`no ${sel} in the panel`);
  return el;
};

describe.skipIf(!ENGINE_BUILT)(
  "a workbook snapshot of a dataset (Direct Layout 31.03)",
  () => {
    setDefaultTimeout(30_000);
    let env: SheetEnv & { parts: Map<string, Uint8Array> };
    /** The sessions a reopened document made (disposed after each test). */
    const reopened: SheetEnv[] = [];
    let data: ReturnType<typeof createDataRegistry>;
    const saved: string[] = [];
    let saverAccepts = true;
    const saveFile = async (o: { suggestedName: string }) => {
      if (!saverAccepts) return false;
      saved.push(o.suggestedName);
      return true;
    };
    // The published dataset: revision 8, then 9 with two new prices.
    let revision = "8";
    let prices: (number | string)[] = [4.5, 5, 3.2];
    const records = (): ProviderRecordSet => ({
      schema: { fields: FIELDS },
      columns: [["0042", "0083", "0107"], [...prices]],
      rowCount: 3,
    });
    let publish: (rev: string) => void;

    beforeAll(initSheetWasm);
    beforeEach(() => {
      revision = "8";
      prices = [4.5, 5, 3.2];
      saved.length = 0;
      saverAccepts = true;
      // The document's data: a source table and a query derived from it,
      // served by another bundle through the shared data door.
      data = createDataRegistry();
      env = unitEnv({ data, saveFile });
      createBundleHost(() => createFakeEditor().editor, SERVER, {
        console: silentConsole,
        data,
      }).host.data.serve(
        fakeDataService({
          Papers: {
            fields: FIELDS,
            rows: [
              { SKU: "0042", Price: 4.5 },
              { SKU: "0083", Price: 5 },
            ],
          },
          "In stock": {
            kind: "query",
            fields: FIELDS,
            rows: [{ SKU: "0042", Price: 4.5 }],
          },
        }) as never,
      );
      const handle = env.providers.register({
        id: "inventory-dataset",
        category: "dataset",
        schema: { fields: FIELDS },
        revision,
        getSnapshot: () => records(),
      } as never);
      publish = (rev) => {
        revision = rev;
        handle.update(rev);
      };
    });
    afterEach(() => {
      cleanup();
      for (const e of reopened.splice(0)) e.dispose();
      env.dispose();
    });

    const settle = async () => {
      await act(async () => {
        await env.settle();
      });
    };
    /** Mount a panel and let its first reads (the data tables) land. */
    const mount = async (
      id: string,
      at: SheetEnv = env,
    ): Promise<HTMLElement> => {
      let root: HTMLElement | null = null;
      await act(async () => {
        root = render(
          createElement(at.panel(id).component as never, {
            paged: at.host.editor,
            api: {},
          }),
        ).container;
        await at.settle();
      });
      return root!;
    };
    const input = (row: number, col: number) =>
      env.session.state().engine!.getCellInput(0, row, col);

    /** Revision 9 arrives: two prices the author also edited changed, and
     *  the unchanged 3.2 comes as the text "3.20" (the field is numeric). */
    const publishRevision9 = async () => {
      prices = [4.7, 5.1, "3.20"];
      await act(async () => {
        publish("9");
      });
      await settle();
    };

    /** The card offers revision 9 against revision 8: the two local prices
     *  overlap the incoming ones; Review, then Cancel, changes nothing. */
    const reviewAndCancel = async (at: SheetEnv) => {
      const datasets = await mount(DATASETS, at);
      expect(at.session.state().dataSource).toMatchObject({
        revision: "8",
        stale: true,
        live: false,
      });
      expect(
        q(datasets, "[data-sheet-snapshot]").dataset.snapshotRevision,
      ).toBe("8");
      expect(q(datasets, "[data-snapshot-available]").textContent).toBe(
        "Revision 9 is available. 2 local edits overlap the incoming data.",
      );
      const overlap = (key: string) =>
        [
          ...q(
            datasets,
            `[data-snapshot-overlap="${key}:Price"]`,
          ).querySelectorAll("td"),
        ].map((td) => td.textContent);
      expect(overlap("0042")).toEqual(["0042", "4.6", "4.7"]);
      expect(overlap("0083")).toEqual(["0083", "5.05", "5.1"]);
      expect(datasets.querySelectorAll("[data-snapshot-overlap]").length).toBe(
        2,
      );
      // Typed: "3.20" in the numeric Price field is the seeded 3.2.
      expect(await at.session.reviewSnapshotUpdate()).toMatchObject({
        fromRevision: "8",
        toRevision: "9",
        keyField: "SKU",
        localEdits: 2,
        incomingChanges: 2,
        added: 0,
        removed: 0,
      });
      expect(
        (q(datasets, "[data-snapshot-keep-copy]") as HTMLInputElement).checked,
      ).toBe(true);

      await act(async () => {
        fireEvent.click(q(datasets, "[data-snapshot-review]"));
      });
      expect(q(datasets, "[data-snapshot-confirm]").textContent).toContain(
        "Updating to revision 9 replaces 2 local edits",
      );
      await act(async () => {
        fireEvent.click(q(datasets, "[data-snapshot-cancel]"));
      });
      await act(async () => {
        await at.settle();
      });
      expect(datasets.querySelector("[data-snapshot-confirm]")).toBeNull();

      // Both local prices survive; nothing was saved or pulled.
      const cell = (row: number, col: number) =>
        at.session.state().engine!.getCellInput(0, row, col);
      expect(cell(1, 1)).toBe("4.6");
      expect(cell(2, 1)).toBe("5.05");
      expect(cell(3, 1)).toBe("3.2");
      expect(saved).toEqual([]);
      expect(
        q(datasets, "[data-sheet-snapshot]").dataset.snapshotRevision,
      ).toBe("8");
      cleanup();

      // The workbook and the grid still name revision 8.
      const workbook = await mount(WORKBOOK, at);
      expect(
        q(workbook, '[data-sheet-source="snapshot"] [data-sheet-source-text]')
          .textContent,
      ).toBe("inventory-dataset · snapshot · revision 8");
      expect(
        workbook.querySelector("[data-sheet-source-newer]"),
      ).not.toBeNull();
      cleanup();
      const grid = await mount(GRID, at);
      expect(
        q(grid, '[data-sheet-source="snapshot"] [data-sheet-source-text]')
          .textContent,
      ).toBe("inventory-dataset · snapshot · revision 8");
      cleanup();
    };

    /** Opening the derived result (the query table) replaces the workbook,
     *  so it asks first; the result opens with editing disabled. */
    const openDerivedResult = async (at: SheetEnv) => {
      const datasets = await mount(DATASETS, at);
      await act(async () => {
        fireEvent.click(
          q(datasets, '[data-data-table="In stock"] [data-data-table-edit]'),
        );
      });
      await act(async () => {
        fireEvent.click(q(datasets, "[data-confirm-action]"));
      });
      await act(async () => {
        await at.settle();
      });
      cleanup();
      expectReadOnlyResult(at);
      await expectReadOnlyGrid(at);
    };

    const expectReadOnlyResult = (at: SheetEnv) => {
      expect(at.session.state().dataSource).toMatchObject({
        providerId: "In stock",
        kind: "table",
        writable: false,
      });
      // The session refuses a write.
      expect(at.session.editCell(0, 1, 1, "9")).toBe(false);
      expect(at.session.state().engine!.getCellInput(0, 1, 1)).toBe("4.5");
    };

    const expectReadOnlyGrid = async (at: SheetEnv) => {
      const grid = await mount(GRID, at);
      expect(
        q(grid, '[data-sheet-source="table"] [data-sheet-source-text]')
          .textContent,
      ).toBe("In stock · read-only query result");
      expect(grid.querySelector("[data-grid-read-only]")).not.toBeNull();
      await act(async () => {
        at.session.selectCell(1, 1);
      });
      await act(async () => {
        await at.settle();
      });
      const bar = q(grid, "[data-formula-input]") as HTMLInputElement;
      expect(bar.disabled).toBe(true);
      // Typing on the grid opens no editor.
      await act(async () => {
        fireEvent.keyDown(q(grid, "[data-grid-surface]"), { key: "9" });
      });
      expect(grid.querySelector("[data-grid-editor]")).toBeNull();
      cleanup();
    };

    /** Reopen the document: a new session over the parts `from` saved, the
     *  same providers and data. */
    const reopen = async (
      from: SheetEnv & { parts: Map<string, Uint8Array> },
    ) => {
      await act(async () => {
        await from.session.flushPersist();
        await from.settle();
      });
      expect(from.parts.has("paged/media.paged.sheet/dataset.json")).toBe(true);
      cleanup();
      const next = unitEnv({
        data,
        saveFile,
        parts: new Map(from.parts),
        providers: from.providers,
      });
      reopened.push(next);
      await act(async () => {
        await next.session.ensureRestored();
        await next.settle();
      });
      return next;
    };

    it("DL-31.03 — Cancel the revision 9 update. Both local prices survive, the workbook still names revision 8, and opening the derived result keeps editing disabled.", async () => {
      const datasets = await mount(DATASETS);
      // The two kinds of document data say how they take edits.
      expect(
        q(datasets, '[data-data-table="Papers"] [data-data-table-writes]')
          .dataset.dataTableWrites,
      ).toBe("source");
      expect(
        q(datasets, '[data-data-table="In stock"] [data-data-table-writes]')
          .dataset.dataTableWrites,
      ).toBe("query");
      expect(datasets.querySelector("[data-snapshot-none]")).not.toBeNull();

      // An explicit snapshot of the dataset at revision 8.
      await act(async () => {
        fireEvent.click(
          q(
            datasets,
            '[data-dataset-id="inventory-dataset"] [data-dataset-snapshot]',
          ),
        );
        await env.settle();
      });
      const card = q(datasets, "[data-sheet-snapshot]");
      expect(card.dataset.snapshotRevision).toBe("8");
      expect(input(1, 1)).toBe("4.5");
      cleanup();

      // Two local price edits.
      await act(async () => {
        expect(env.session.editCell(0, 1, 1, "4.6")).toBe(true);
        expect(env.session.editCell(0, 2, 1, "5.05")).toBe(true);
        await env.settle();
      });

      await publishRevision9();
      await reviewAndCancel(env);

      // Reopened from its saved parts, the workbook still holds revision 8
      // and its local prices; revision 9 is offered against the stored base,
      // and Cancel changes nothing again.
      const again = await reopen(env);
      expect(again.session.state().fileName).toBe("inventory-dataset");
      await reviewAndCancel(again);

      // The derived result opens with editing disabled, and stays so when
      // the document is reopened.
      await openDerivedResult(again);
      const third = await reopen(again);
      expectReadOnlyResult(third);
      await expectReadOnlyGrid(third);
    });

    it("Update snapshot keeps a copy first, then takes the incoming revision; a copy that is not saved stops it", async () => {
      const datasets = await mount(DATASETS);
      await act(async () => {
        fireEvent.click(
          q(
            datasets,
            '[data-dataset-id="inventory-dataset"] [data-dataset-snapshot]',
          ),
        );
        await env.settle();
      });
      await act(async () => {
        env.session.editCell(0, 1, 1, "4.6");
        await env.settle();
      });
      prices = [4.7, 5.1, 3.2];
      await act(async () => {
        publish("9");
        await env.settle();
      });
      await settle();
      expect(q(datasets, "[data-snapshot-available]").textContent).toBe(
        "Revision 9 is available. One local edit overlaps the incoming data.",
      );

      // The saver declines the copy: no update.
      saverAccepts = false;
      await act(async () => {
        fireEvent.click(q(datasets, "[data-snapshot-review]"));
      });
      await act(async () => {
        fireEvent.click(q(datasets, "[data-snapshot-update]"));
        await env.settle();
      });
      expect(q(datasets, "[data-snapshot-message]").textContent).toContain(
        "The copy could not be saved, so the snapshot was not updated",
      );
      expect(env.session.state().dataSource?.revision).toBe("8");
      expect(input(1, 1)).toBe("4.6");

      // With the copy saved, the snapshot takes revision 9.
      saverAccepts = true;
      await act(async () => {
        fireEvent.click(q(datasets, "[data-snapshot-update]"));
        await env.settle();
      });
      await settle();
      expect(saved).toHaveLength(1);
      expect(saved[0]).toContain("(revision 8)");
      expect(env.session.state().dataSource).toMatchObject({
        revision: "9",
        stale: false,
        live: false,
      });
      expect(input(1, 1)).toBe("4.7");
      expect(input(2, 1)).toBe("5.1");
      expect(q(datasets, "[data-snapshot-message]").textContent).toBe(
        "The snapshot now holds revision 9.",
      );
      expect(
        q(datasets, "[data-sheet-snapshot]").dataset.snapshotRevision,
      ).toBe("9");
    });
  },
);
