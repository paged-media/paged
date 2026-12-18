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

// Direct Layout 31.01 — the workbook panel over the REAL canvas engine and
// the real sheet engine (happy-dom, `bun run test:dom`): a range placed
// across two threaded frames is summarised under Place on page, a corrupt
// replacement workbook is refused before anything of the open one is let
// go, and the refusal offers a copy of the workbook in use.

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

import type { ElementId, PickedFile } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";

import { headlessEnv, initSheetWasm, type SheetEnv } from "./conformance/env";
import { ENGINE_BUILT, exportedTableCells } from "./perf/workload";

type Env = SheetEnv & { h: HeadlessHost };

const WORKBOOK = "media.paged.sheet.panel.workbook";
const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// A header and 24 records.
const STOCK = [
  "SKU,Stock,Qty",
  ...Array.from(
    { length: 24 },
    (_, i) => `S-${String(i + 1).padStart(3, "0")},Paper ${i + 1},${i + 2}`,
  ),
].join("\n");

const q = (root: ParentNode, sel: string): HTMLElement => {
  const el = root.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`no ${sel} in the panel`);
  return el;
};

describe.skipIf(!ENGINE_BUILT)(
  "the workbook panel places a range and keeps it through a refused import (Direct Layout 31.01)",
  () => {
    setDefaultTimeout(60_000);
    let env: Env;
    const saved: string[] = [];

    beforeAll(initSheetWasm);
    beforeEach(async () => {
      saved.length = 0;
      env = await headlessEnv({
        saveFile: async (o) => {
          saved.push(o.suggestedName);
          return true;
        },
      });
      await env.importer("media.paged.sheet.importer.csv").import({
        name: "stock.csv",
        bytes: new TextEncoder().encode(STOCK),
        mimeType: "",
      });
      await env.settle();
    });
    afterEach(() => {
      cleanup();
      env.dispose();
    });

    /** Two threaded frames side by side; their ids. */
    const chain = async (
      firstBottom: number,
      secondBottom: number,
    ): Promise<[string, string]> => {
      const frame = async (bounds: [number, number, number, number]) => {
        const o = await env.host.document.mutate({
          op: "insertTextFrame",
          args: { pageId: env.pageId, bounds },
        } as never);
        return (o as unknown as { createdId: ElementId }).createdId
          .id as string;
      };
      const first = await frame([36, 36, firstBottom, 296]);
      const second = await frame([36, 316, secondBottom, 576]);
      await env.host.document.mutate({
        op: "linkFrames",
        args: { from: first, to: second },
      } as never);
      await env.host.selection.set([
        { kind: "textFrame", id: first } as ElementId,
      ]);
      await env.settle();
      return [first, second];
    };
    const mount = async (): Promise<HTMLElement> => {
      let root: HTMLElement | null = null;
      await act(async () => {
        root = render(
          createElement(env.panel(WORKBOOK).component as never, {
            paged: env.host.editor,
            api: {},
          }),
        ).container;
        await env.settle();
      });
      return root!;
    };
    const run = async (fn: () => void, wait = 0) => {
      await act(async () => {
        fn();
        await env.settle();
        if (wait) await new Promise((r) => setTimeout(r, wait));
        await env.settle();
      });
    };
    const paginate = async (root: HTMLElement) => {
      await run(() =>
        fireEvent.change(q(root, "[data-sheet-range]"), {
          target: { value: "A1:C25" },
        }),
      );
      await run(() => fireEvent.click(q(root, "[data-sheet-paginate]")));
    };
    const input = (row: number, col: number) =>
      env.session.state().engine!.getCellInput(0, row, col);

    it("DL-31.01 — Place the range into two threaded frames, then try importing a corrupt workbook: the original workbook, linked table and repeated header remain accessible", async () => {
      await chain(300, 560);
      const root = await mount();
      // Place on page is in view, outside the groups.
      expect(
        q(root, '[data-sheet-section="place"]').closest("[hidden]"),
      ).toBeNull();
      await paginate(root);
      const placement = q(root, "[data-sheet-placement]");
      expect(placement.dataset.placementFrames).toBe("2");
      expect(placement.dataset.placementFirstUnplaced).toBeUndefined();
      expect(q(placement, "[data-placement-fit]").textContent).toBe(
        "24 rows fit across 2 linked frames.",
      );
      expect(q(placement, "[data-placement-header]").textContent).toBe(
        "Header row repeats on each frame",
      );
      let tables = await exportedTableCells(env.h);
      expect(tables).toHaveLength(2);
      expect([...tables[1]!.values()]).toContain("SKU");

      // A corrupt replacement workbook.
      env.pick([
        {
          name: "broken.xlsx",
          bytes: new TextEncoder().encode("PK\u0003\u0004 not a workbook"),
          mimeType: XLSX,
        } as PickedFile,
      ]);
      await run(() => fireEvent.click(q(root, "[data-sheet-pick]")));
      expect(q(root, "[data-sheet-import-failed]").textContent).toContain(
        "broken.xlsx could not be opened. stock.xlsx stays open, and its placed tables stay linked.",
      );

      // The original workbook is open and unchanged.
      expect(env.session.state().fileName).toBe("stock.xlsx");
      expect([input(0, 0), input(1, 0), input(24, 2)]).toEqual([
        "SKU",
        "S-001",
        "25",
      ]);
      // Its linked table: an edit still reflows the chain, and the
      // repeated header still leads the second frame.
      await run(() => void env.session.editCell(0, 1, 1, "Ivory"), 450);
      tables = await exportedTableCells(env.h);
      expect(tables).toHaveLength(2);
      expect([...tables[0]!.values()]).toContain("Ivory");
      expect([...tables[1]!.values()]).toContain("SKU");
      expect(q(root, "[data-sheet-placement]").dataset.placementFrames).toBe(
        "2",
      );

      // A copy of the workbook in use.
      await run(() => fireEvent.click(q(root, "[data-sheet-save-copy]")));
      expect(saved).toEqual(["stock.xlsx"]);
      expect(q(root, "[data-sheet-copy-msg]").textContent).toBe(
        "A copy of stock.xlsx was saved.",
      );
    });

    it("a range the chain cannot hold names its first unplaced row and leads to the last frame", async () => {
      const [, second] = await chain(110, 150);
      const root = await mount();
      await paginate(root);
      const placement = q(root, "[data-sheet-placement]");
      const row = Number(placement.dataset.placementFirstUnplaced);
      expect(row).toBeGreaterThan(2);
      expect(row).toBeLessThanOrEqual(25);
      expect(q(placement, "[data-placement-overflow]").textContent).toContain(
        `Row ${row} and the rows after it do not fit.`,
      );
      // The rows that fit end just before it.
      expect(q(placement, "[data-placement-fit]").textContent).toBe(
        `${row - 2} rows fit across 2 linked frames.`,
      );
      await run(() =>
        fireEvent.click(q(placement, "[data-placement-last-frame]")),
      );
      expect(
        (await env.host.selection.get()).map((e) => (e as ElementId).id),
      ).toEqual([second]);
    });

    it("the groups: Place on page stays in view, a group shows its sections, and the search finds a setting in any group", async () => {
      const root = await mount();
      const hidden = (id: string) =>
        q(root, `[data-sheet-section="${id}"]`).closest("[hidden]") !== null;
      expect([hidden("place"), hidden("charts"), hidden("sort")]).toEqual([
        false,
        false,
        true,
      ]);
      await run(() =>
        fireEvent.click(q(root, '[data-workbook-group="prepare"]')),
      );
      expect([hidden("place"), hidden("charts"), hidden("sort")]).toEqual([
        false,
        true,
        false,
      ]);
      await run(() =>
        fireEvent.change(q(root, "[data-workbook-find]"), {
          target: { value: "cell st" },
        }),
      );
      expect([hidden("place"), hidden("sort"), hidden("cell-style")]).toEqual([
        false,
        true,
        false,
      ]);
      await run(() =>
        fireEvent.change(q(root, "[data-workbook-find]"), {
          target: { value: "zzz" },
        }),
      );
      expect(q(root, "[data-workbook-no-setting]").textContent).toBe(
        "No setting matches “zzz”.",
      );
      // "Sort range…" shows the group its control is in.
      await run(
        () =>
          void env
            .command("media.paged.sheet.command.sortRange")
            .handler(env.host.editor),
      );
      expect(hidden("sort")).toBe(false);
    });
  },
);
