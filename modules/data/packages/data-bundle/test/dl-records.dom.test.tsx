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

// Direct Layout R06 and 30.01 — the records in use (data ADR 572) over the
// real stack (happy-dom, `bun run test:dom`): the canvas engine and the
// data-js engine are real. A query's records are one snapshot with a
// revision and the records' keys; choosing them in the data workspace
// ("Use N records") is what the record preview, the merge, the batch plan
// and the check read, and each refuses them once the data changed.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ComponentType } from "react";

import type {
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
  ElementId,
} from "@paged-media/plugin-api";
import { covers, waitFor } from "@paged-media/test-kit";

import { labelledElements } from "../src/labels";
import type { QueryResultRef } from "../src/result-ref";
import { headlessEnv, readiness } from "./conformance/env";
import { PANEL } from "./conformance/scenarios";

const gate = readiness(true);
const NS = "media.paged.data.bar";
const CONTEXT = "paged.layout.mode:data";
const FONT = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../../engine/core/corpus/fonts/Inter.ttf",
);

if (gate.required && !gate.ready) {
  describe("the records in use (engines) — REQUIRED", () => {
    it("FAILS: a REQUIRE_REAL_* lane but an engine is missing", () => {
      throw new Error(`missing: ${gate.missing}`);
    });
  });
}

type Env = Awaited<ReturnType<typeof headlessEnv>>;

const q = <T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  sel: string,
): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el;
};

async function settle(env: Env): Promise<void> {
  await act(async () => {
    await env.settle();
  });
}

async function until(env: Env, check: () => void | Promise<void>) {
  await waitFor(
    async () => {
      await settle(env);
      await check();
    },
    { timeout: 20_000, interval: 25 },
  );
}

/** The bar's controls for `context`, drawn as the host draws custom ones. */
function mountBar(env: Env, compact = false): HTMLElement {
  const groups = env.h
    .controlGroupsContributed()
    .filter((g: ControlGroupContribution) => g.id.startsWith(NS))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const controls = env.h
    .controlsContributed()
    .filter((c: ControlContribution) => c.id.startsWith(NS));
  const props: ControlProps = { context: CONTEXT, placement: "bar", compact };
  return render(
    createElement(
      "div",
      { "data-bar": "" },
      groups.map((g) =>
        createElement(
          "div",
          { key: g.id, "data-group": g.id },
          controls
            .filter((c) => c.group === g.id)
            .map((c) =>
              createElement(
                "div",
                { key: c.id, "data-control": c.id },
                createElement(c.render as ComponentType<ControlProps>, props),
              ),
            ),
        ),
      ),
    ),
  ).container;
}

function mountWorkspace(env: Env): HTMLElement {
  return render(
    createElement(env.panel(PANEL.workspace).component as never, {
      paged: env.host.editor,
      api: {},
    }),
  ).container;
}

/** A text frame on the template page holding `text`. */
async function templateFrame(env: Env, text: string): Promise<string> {
  const r = (await env.host.document.mutate({
    op: "batch",
    args: {
      ops: [
        {
          op: "insertTextFrame",
          args: { pageId: "usp", bounds: [72, 72, 120, 400] },
        },
        { op: "bindCreated", args: { handle: "f" } },
        { op: "insertText", args: { storyId: "$h:f", offset: 0, text } },
      ],
    },
  } as never)) as { minted?: { element: { id: string } }[] };
  return r.minted![0]!.element.id;
}

const change = (el: HTMLElement, value: string) =>
  act(async () => {
    fireEvent.change(el, { target: { value } });
  });
const click = (el: HTMLElement) =>
  act(async () => {
    fireEvent.click(el);
  });

/** Set up a filter with the query panel's builder and save it as `id`. */
async function filterWithBuilder(
  env: Env,
  root: HTMLElement,
  id: string,
  column: string,
  value: string,
): Promise<void> {
  await click(q(root, "[data-data-query-columns]"));
  await until(env, () => {
    expect(q(root, "[data-data-query-add-filter]")).toBeTruthy();
  });
  await click(q(root, "[data-data-query-add-filter]"));
  const filter = q(root, '[data-data-query-filter="0"]');
  const [col, op] = filter.querySelectorAll("select");
  await change(col as HTMLElement, column);
  await change(op as HTMLElement, ">");
  await change(q(filter, "input"), value);
  await click(q(root, "[data-data-query-build]"));
  await change(q(root, "[data-data-query-id]"), id);
  await click(q(root, "[data-data-query-save]"));
  await until(env, () => {
    expect(q(root, "[data-data-query-saved]")).toBeTruthy();
  });
}

/** "Use N records" in Choose records; the reference it took. */
async function chooseInWorkspace(
  env: Env,
  root: HTMLElement,
): Promise<QueryResultRef> {
  await click(q(root, "[data-data-records-use]"));
  let used: QueryResultRef | undefined;
  await until(env, () => {
    used = env.session.getState().used;
    expect(used).toBeDefined();
    expect(q(root, "[data-data-records-in-use]").dataset.dataRecordsInUse).toBe(
      String(used!.revision),
    );
  });
  return used!;
}

describe.skipIf(!gate.ready && !gate.required)(
  "the records in use (data ADR 572, Direct Layout R06, 30.01)",
  () => {
    setDefaultTimeout(120_000);
    let env: Env;
    const Real = globalThis.ResizeObserver;
    beforeEach(() => {
      // A wide data workspace: its six tabs.
      globalThis.ResizeObserver = class {
        constructor(private readonly cb: ResizeObserverCallback) {}
        observe() {
          this.cb(
            [{ contentRect: { width: 900 } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        }
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
    });
    afterEach(() => {
      cleanup();
      globalThis.ResizeObserver = Real;
      env?.dispose();
    });

    it("DL-R06 — Merge records A, B and C with quantities 0, 2 and 5, using quantity above zero, through visual filtering, SQL, proof and output: the same query revision and IDs B and C appear throughout, and undo removes just the two new pages", async () => {
      env = await headlessEnv({
        defaultFont: readFileSync(FONT),
        activePage: "usp",
      });
      const s = env.session;
      await s.registerCsvSource(
        "stock",
        "id,qty,name\nA,0,Alpha\nB,2,Bravo\nC,5,Charlie\n",
      );
      await templateFrame(env, "<<id>> <<name>>");
      const ws = mountWorkspace(env);
      await click(q(ws, '[data-data-step="records"]'));

      // Visual filtering: the builder writes the query, quantity above zero.
      await filterWithBuilder(env, ws, "in_stock", "qty", "0");
      expect(s.setQueryKey("in_stock", ["id"])).toBeNull();
      const visual = await chooseInWorkspace(env, ws);
      expect(visual.query).toBe("in_stock");
      expect(visual.keys).toEqual(["B", "C"]);
      expect(visual.keyFields).toEqual(["id"]);
      expect(
        JSON.parse(
          q(ws, "[data-data-records-in-use]").dataset.dataRecordsKeys!,
        ),
      ).toEqual(["B", "C"]);

      // SQL: the same filter typed as SQL names the same records at the same
      // revision.
      const built = s.listQueries().find((d) => d.id === "in_stock")!.sql;
      const typed = "SELECT * FROM stock WHERE qty > 0";
      expect(built).not.toBe(typed);
      expect(await s.saveQuery("in_stock", typed)).toBeNull();
      await s.refreshData();
      expect(s.listQueries().find((d) => d.id === "in_stock")!.sql).toBe(typed);
      expect(await s.resultRef!("in_stock")).toEqual(visual);
      const sql = await chooseInWorkspace(env, ws);
      expect(sql.revision).toBe(visual.revision);
      expect(sql.keys).toEqual(["B", "C"]);
      // …and a script (or `paged invoke`) takes the same records.
      covers("command:media.paged.data.useRecords");
      expect(
        await env.objects.invoke("media.paged.data.useRecords" as never, {
          query: "in_stock",
        }),
      ).toEqual(sql);

      // Proof: the record preview browses the records in use, B then C.
      const bar = mountBar(env);
      await until(env, () => {
        const rec = q(bar, "[data-data-bar-record]");
        expect(rec.textContent).toBe("1 of 2");
        expect(rec.dataset.dataBarKey).toBe("B");
        expect(rec.getAttribute("title")).toBe(
          `Record B of revision ${visual.revision}`,
        );
      });
      await click(q(bar, '[aria-label="Next record"]'));
      await until(env, () => {
        expect(q(bar, "[data-data-bar-record]").dataset.dataBarKey).toBe("C");
      });
      expect(bar.querySelector("[data-data-bar-stale]")).toBeNull();

      // Output: the merge, one page per record, reads the same records.
      const plan = await s.planBatch("in_stock", {
        mode: "perRecord",
      } as never);
      expect(plan.units.length).toBe(2);
      const pages = (await env.host.document.meta()).pageCount;
      const merged = await s.mergeRecords({
        query: "in_stock",
        template: "keep",
        recordsPerPage: { mode: "single" },
      });
      expect(merged.ok, merged.diagnostics.join("; ")).toBe(true);
      expect(merged.ref?.revision).toBe(visual.revision);
      expect(merged.records.map((r) => merged.ref!.keys[r.record])).toEqual([
        "B",
        "C",
      ]);
      expect((await env.host.document.meta()).pageCount).toBe(pages + 2);
      expect(merged.mutateCalls).toBe(1);

      // Undo removes just the two new pages; the template stays.
      await env.undo();
      expect((await env.host.document.meta()).pageCount).toBe(pages);
      const stories = await env.host.document.collection<{ selfId: string }>(
        "stories",
      );
      const texts: string[] = [];
      for (const st of stories) {
        const c = await env.host.document.storyContent(st.selfId);
        texts.push(
          (c?.paragraphs ?? [])
            .map((p) => p.runs.map((r) => r.text).join(""))
            .join("\n"),
        );
      }
      expect(texts.filter((t) => t.includes("<<id>>"))).toHaveLength(1);
      expect(texts.some((t) => t.includes("Bravo"))).toBe(false);

      // A changed source is a new revision: every reader refuses the records
      // chosen before, and says so.
      await s.registerCsvSource(
        "stock",
        "id,qty,name\nA,3,Alpha\nB,2,Bravo\nC,5,Charlie\n",
      );
      await s.refreshData();
      const now = await s.resultRef!("in_stock");
      expect(now!.revision).toBe(visual.revision + 1);
      expect(now!.keys).toEqual(["A", "B", "C"]);
      const refused = await s.mergeRecords({
        query: "in_stock",
        template: "keep",
        recordsPerPage: { mode: "single" },
      });
      expect(refused.ok).toBe(false);
      expect(refused.diagnostics.join(" ")).toContain(
        `revision ${visual.revision} is now revision ${now!.revision}`,
      );
      expect((await env.host.document.meta()).pageCount).toBe(pages);
      await expect(
        s.planBatch("in_stock", { mode: "perRecord" } as never),
      ).rejects.toThrow(`revision ${visual.revision} is now`);
      await until(env, () => {
        expect(q(bar, "[data-data-bar-stale]").textContent).toBe(
          "Records changed",
        );
        expect(q(ws, "[data-data-records-stale]").textContent).toContain(
          `revision ${visual.revision} is now ${now!.revision}`,
        );
      });
      await click(q(ws, '[data-data-step="publish"]'));
      await click(q(ws, "[data-data-output-check]"));
      await until(env, () => {
        expect(q(ws, "[data-data-output-failed]").textContent).toContain(
          `revision ${visual.revision} is now ${now!.revision}`,
        );
      });
    });

    /** 160 papers with four-digit SKUs; 24 in stock, 0042 among them. */
    function papers(order: (rows: string[]) => string[] = (r) => r): string {
      const rows: string[] = [];
      for (let i = 1; i <= 160; i++) {
        const sku = String(i).padStart(4, "0");
        const stock = i % 7 === 0 || i <= 2 ? 9 : 0;
        rows.push(`${sku},Paper ${i},${stock}`);
      }
      return ["sku,name,stock", ...order(rows)].join("\n") + "\n";
    }

    it("DL-30.01 — Set Stock quantity above zero, change steps and return: preview and merge use the same 24 SKUs including 0042 with its leading zeros, and reordering source rows preserves overrides", async () => {
      env = await headlessEnv({
        defaultFont: readFileSync(FONT),
        activePage: "usp",
      });
      const s = env.session;
      await s.registerCsvSource("papers", papers());
      await templateFrame(env, "<<sku>> <<name>>");

      // The six steps are on the bar, and collapse to one selector.
      const bar = mountBar(env);
      const steps = q(bar, '[data-data-bar-steps="all"]');
      expect(
        [...steps.querySelectorAll("[data-data-bar-step]")].map(
          (b) => (b as HTMLElement).dataset.dataBarStep,
        ),
      ).toEqual([
        "connect",
        "records",
        "bind",
        "preview",
        "validate",
        "publish",
      ]);
      const compact = mountBar(env, true);
      expect(
        q(compact, '[data-data-bar-steps="selector"]').textContent,
      ).toContain("of 6");

      // Choose records from the bar; the builder's filter, stock above zero.
      const ws = mountWorkspace(env);
      await click(q(steps, '[data-data-bar-step="records"]'));
      await until(env, () => {
        expect(q(ws, "[data-data-workspace]").dataset.dataWorkspace).toBe(
          "records",
        );
      });
      await filterWithBuilder(env, ws, "in_stock", "stock", "0");
      expect(s.setQueryKey("in_stock", ["sku"])).toBeNull();

      // Change steps and return: the filter is as it was set.
      await click(q(ws, '[data-data-step="bind"]'));
      await click(q(ws, '[data-data-step="records"]'));
      const filter = q(ws, '[data-data-query-filter="0"]');
      const [col, op] = filter.querySelectorAll("select");
      expect((col as HTMLSelectElement).value).toBe("stock");
      expect((op as HTMLSelectElement).value).toBe(">");
      expect(q<HTMLInputElement>(filter, "input").value).toBe("0");
      expect(q(ws, "[data-data-query-reset-filter]").textContent).toBe(
        "Reset filter",
      );
      await until(env, () => {
        expect(q(ws, "[data-data-records-use]").textContent).toBe(
          "Use 24 records",
        );
      });

      const used = await chooseInWorkspace(env, ws);
      expect(used.keys).toHaveLength(24);
      expect(used.keys).toContain("0042");
      expect(used.keyFields).toEqual(["sku"]);

      // Preview browses those 24, by their keys, 0042 written as it is.
      const bar2 = mountBar(env);
      await until(env, () => {
        expect(q(bar2, "[data-data-bar-record]").textContent).toBe("1 of 24");
      });
      const previewed: string[] = [];
      for (let i = 0; i < 24; i++) {
        await until(env, () => {
          expect(q(bar2, "[data-data-bar-record]").textContent).toBe(
            `${i + 1} of 24`,
          );
        });
        previewed.push(q(bar2, "[data-data-bar-record]").dataset.dataBarKey!);
        if (i < 23) await click(q(bar2, '[aria-label="Next record"]'));
      }
      expect(previewed).toEqual(used.keys);

      // The merge writes the same 24, 0042 with its leading zeros.
      const merged = await s.mergeRecords({
        query: "in_stock",
        template: "keep",
        recordsPerPage: { mode: "single" },
      });
      expect(merged.ok, merged.diagnostics.join("; ")).toBe(true);
      expect(merged.records.map((r) => merged.ref!.keys[r.record])).toEqual(
        used.keys,
      );
      const storyOf = async (id: string) => {
        const c = await env.host.document.storyContent(id);
        return (c?.paragraphs ?? [])
          .map((p) => p.runs.map((r) => r.text).join(""))
          .join("\n");
      };
      const at42 = merged.records[used.keys.indexOf("0042")]!;
      expect(await storyOf(at42.frames[0]!.storyId!)).toBe("0042 Paper 42");
      await env.undo();

      // An override, a copy's own text kept by its record's key, survives a
      // reorder of the source's rows (Repeat with data, data ADR 570).
      const made = async (bounds: number[], text: string) => {
        const r = (await env.host.document.mutate({
          op: "batch",
          args: {
            ops: [
              { op: "insertTextFrame", args: { pageId: "usp", bounds } },
              { op: "bindCreated", args: { handle: "f" } },
              { op: "insertText", args: { storyId: "$h:f", offset: 0, text } },
            ],
          },
        } as never)) as { minted?: { element: ElementId }[] };
        return r.minted![0]!.element;
      };
      const group = (await env.host.document.mutate({
        op: "createGroup",
        args: {
          memberIds: [
            await made([300, 72, 324, 300], "<<name>>"),
            await made([330, 72, 354, 300], "<<sku>>"),
          ],
        },
      } as never)) as unknown as { createdId: ElementId };
      s.addQuery(
        "few",
        "SELECT * FROM papers WHERE stock > 0 AND sku IN ('0007', '0042', '0049')",
        "recordStream",
      );
      await s.refreshData();
      expect(s.setQueryKey("few", ["sku"])).toBeNull();
      const copies = async () => {
        const by = new Map<string, ElementId[]>();
        for (const { element, data } of labelledElements(
          (await env.host.document.tree()) as never,
        )) {
          const sku = (data?.key as { sku?: string } | undefined)?.sku;
          if (data?.kind === "repeat" && sku)
            by.set(sku, [...(by.get(sku) ?? []), element]);
        }
        return by;
      };
      const texts = async (sku: string) => {
        const out: string[] = [];
        for (const el of (await copies()).get(sku) ?? []) {
          if (el.kind !== "textFrame") continue;
          const [g] = await env.host.document.elementGeometry([el]);
          const story = (g as { storyId?: string }).storyId;
          if (story) out.push(await storyOf(story));
        }
        return out;
      };
      const layout = { group: String(group.createdId.id), query: "few" };
      const repeated = await s.repeatWithData(layout);
      expect(repeated.ok, repeated.error).toBe(true);
      expect(await texts("0042")).toEqual(["Paper 42", "0042"]);
      const shown = await s.shownRecordAt(
        (await copies()).get("0042")!.slice(0, 1),
      );
      expect(
        await s.keepShownText({
          name: shown!.name,
          record: shown!.record,
          field: "name",
          value: "Ivory 42",
        }),
      ).toEqual({ ok: true });
      const before = (await s.resultRef!("few"))!;
      expect(before.keys).toEqual(["0007", "0042", "0049"]);

      // The rows arrive in another order: the kept text stays with 0042.
      await s.registerCsvSource(
        "papers",
        papers((rows) => [...rows].reverse()),
      );
      await s.refreshData();
      const after = (await s.resultRef!("few"))!;
      expect(after.keys).toEqual(["0049", "0042", "0007"]);
      expect(after.revision).toBe(before.revision + 1);
      const again = await s.repeatWithData(layout);
      expect(again.ok, again.error).toBe(true);
      expect(await texts("0042")).toEqual(["Ivory 42", "0042"]);
      expect(await texts("0007")).toEqual(["Paper 7", "0007"]);
      expect(await texts("0049")).toEqual(["Paper 49", "0049"]);
    });
  },
);
