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

// Generated pages (paged.data-grid, development only; Direct Layout 23.02):
// a page's generated objects followed back to their record by the
// provenance the data merge stored on them. The document is built through
// the real engine: eleven pages, pages 2 to 11 each holding the two frames
// of one record, labelled as the merge labels them (paged.data's key, the
// record's key F01…F10 and its row). The data is a keyed query served
// through the data door; its rows are reordered before the reveal, so a
// record's row no longer names it and only its key does.

import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import type { ElementId, Mutation } from "@paged-media/client";
import type {
  DataService,
  DataTableInfo,
  ProviderRecordSet,
} from "@paged-media/plugin-api";
import { createDataRegistry } from "@paged-media/plugin-sdk";
import {
  createEditorScope,
  setDataDoorSource,
  type EditorScope,
} from "@paged-media/shell";

import { BUILT_IN_PANELS } from "../../src/panels/built-in-panels";
import { DATA_PANELS } from "../../src/panels/data/contributions";
import { DataPanel } from "../../src/panels/data/data-panel";
import { GeneratedPagesPanel } from "../../src/panels/data/generated-pages";
import {
  generatedItems,
  MERGE_LABEL_KEY,
} from "../../src/panels/data/generated-provenance";
import { recordRevealOf } from "../../src/panels/data/record-reveal";
import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

type Row = { id: string; title: string };
const FIELDS = [
  { name: "id", ty: "text" },
  { name: "title", ty: "text" },
];
const TITLES = [
  "Paper and light",
  "Grain",
  "The fold",
  "Deckle edges",
  "Watermarks",
  "The shape of paper",
  "Laid lines",
  "Sizing",
  "Weight",
  "Coated stock",
];
const SAMPLE: Row[] = TITLES.map((title, i) => ({
  id: `F${String(i + 1).padStart(2, "0")}`,
  title,
}));

const TABLE: DataTableInfo = {
  name: "features",
  kind: "query",
  schema: { fields: FIELDS },
  rowCount: SAMPLE.length,
  revision: "3",
  writable: false,
  key: ["id"],
};

/** The label the merge writes on a frame of record `row` (engine ADR
 *  1350): with the record's key, or (an engine before data ADR 572) only
 *  its row. */
function mergeLabel(row: number, key: string | null): string {
  return JSON.stringify({
    v: 1,
    data: {
      kind: "merge",
      merge: "m1",
      query: "features",
      record: row,
      ...(key === null ? {} : { key, revision: 3 }),
      frame: 0,
      createdPage: true,
    },
  });
}

interface FeaturesScene {
  pageIds: string[];
  /** The frames on each page (index), by page. */
  frames: ElementId[][];
}

/** Eleven pages; on pages 2 to `1 + records`, a text frame and a
 *  rectangle labelled as record `page - 2` (key F01… when `keyed`). */
function featuresScene(
  keyed: boolean,
  records = 10,
): SceneBuilder<FeaturesScene> {
  return async ({ client, handle }) => {
    const first = String(handle.pageIds[0]);
    await apply(client, {
      op: "batch",
      args: {
        ops: Array.from({ length: 10 }, () => ({
          op: "insertPage",
          args: { afterPageId: first, masterId: null },
        })),
      },
    } as Mutation);
    const pages = (await client.collection("pages")) as { selfId: string }[];
    const pageIds = pages.map((p) => p.selfId);
    const frames: ElementId[][] = pageIds.map(() => []);
    for (let r = 0; r < records; r++) {
      const pageId = pageIds[r + 1]!;
      for (const op of ["insertTextFrame", "insertFrame"] as const) {
        const reply = await apply(client, {
          op,
          args: { pageId, bounds: [72, 72 + r, 300, 200] },
        } as Mutation);
        const id = reply.createdId!;
        frames[r + 1]!.push(id);
        await apply(client, {
          op: "setPluginMetadata",
          args: {
            elementId: id,
            key: MERGE_LABEL_KEY,
            value: mergeLabel(r, keyed ? SAMPLE[r]!.id : null),
          },
        } as Mutation);
      }
    }
    return { pageIds, frames };
  };
}

/** `rows` that meet a `"f" = 'v'` condition. */
function where(rows: readonly Row[], sql: string | undefined): Row[] {
  if (!sql) return [...rows];
  const x = /^"(\w+)" = '(.*)'$/.exec(sql);
  if (!x) throw new Error(`the test service does not read: ${sql}`);
  return rows.filter((r) => r[x[1] as keyof Row] === x[2]);
}

/** Runs the SQL the Records table writes over `rows` in their order. */
function run(rows: readonly Row[], sql: string): ProviderRecordSet {
  const at =
    /^SELECT "__at" FROM \(SELECT row_number\(\) OVER \(\) - 1 AS "__at", \* FROM "features"\) WHERE (.*)$/s.exec(
      sql,
    );
  if (at) {
    const hit = where(rows, at[1])[0];
    return {
      schema: { fields: [{ name: "__at", ty: "int" }] },
      columns: [hit ? [rows.indexOf(hit)] : []],
      rowCount: hit ? 1 : 0,
    };
  }
  const m =
    /^SELECT (count\(\*\) AS n|\*) FROM "features"(?: WHERE (.*?))?(?: LIMIT (\d+) OFFSET (\d+))?$/s.exec(
      sql,
    );
  if (!m) throw new Error(`the test service does not read: ${sql}`);
  let out = where(rows, m[2]);
  if (m[3]) out = out.slice(Number(m[4]), Number(m[4]) + Number(m[3]));
  if (m[1] === "count(*) AS n")
    return {
      schema: { fields: [{ name: "n", ty: "int" }] },
      columns: [[out.length]],
      rowCount: 1,
    };
  return {
    schema: { fields: FIELDS },
    columns: FIELDS.map((f) => out.map((r) => r[f.name as keyof Row])),
    rowCount: out.length,
  };
}

/** The data door of a new editor scope, serving the sample; `reorder`
 *  puts its rows in another order (the source read again). */
function serve(): { scope: EditorScope; reorder(rows: Row[]): void } {
  const backend = createDataRegistry();
  const scope = createEditorScope();
  setDataDoorSource(scope, backend);
  let rows = SAMPLE;
  let revision = 3;
  const service: DataService = {
    tables: () => [TABLE],
    records: async () => run(rows, 'SELECT * FROM "features"'),
    query: async (sql) => run(rows, sql),
    status: async () => [],
  };
  let handle!: ReturnType<typeof backend.serve>;
  act(() => {
    handle = backend.serve("media.paged.data", service);
  });
  return {
    scope,
    reorder(next) {
      rows = next;
      act(() =>
        handle.changed({ table: "features", revision: String(++revision) }),
      );
    },
  };
}

type H = PanelHarness<FeaturesScene>;

/** The panel over the features document; the Records table is registered
 *  (the dock opens registered panels only). */
const mount = (scope: EditorScope, keyed = true) =>
  mountPanel(GeneratedPagesPanel, {
    id: "paged.data-grid",
    scene: featuresScene(keyed),
    scope,
    registries: (r) => r.panels.register(DATA_PANELS.data),
  }) as Promise<H>;

const need = (h: PanelHarness<unknown>, sel: string) => {
  const el = h.root.querySelector<HTMLElement>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el;
};
const action = (h: PanelHarness<unknown>, id: string) =>
  need(h, `[data-cockpit-action="${id}"]`) as HTMLButtonElement;
const source = (h: H) => need(h, "[data-generated-source]");

async function choosePage(h: H, index: number) {
  fireEvent.change(need(h, "[data-generated-page]"), {
    target: { value: h.scene.pageIds[index] },
  });
  await h.settle();
}

/** The merge labels the model holds on `ids`, by id. */
async function labelsOn(h: H, ids: readonly ElementId[]) {
  const wanted = new Set(ids.map((id) => String(id.id)));
  return generatedItems(await h.client.sceneTree())
    .filter((g) => wanted.has(String(g.id.id)))
    .map((g) => g.label.key);
}

const settleData = (h: PanelHarness<unknown>) =>
  h.act(() => new Promise((r) => setTimeout(r, 20)));

describe("Generated pages, paged.data-grid", () => {
  test("is a developer surface; with no document it says so and offers nothing", async () => {
    covers("panel:paged.data-grid");
    const entry = BUILT_IN_PANELS.find((p) => p.id === "paged.data-grid")!;
    expect(entry.devOnly).toBe(true);
    expect(entry.title).toBe("Generated pages");
    const h = await mountPanel(GeneratedPagesPanel, {
      id: "paged.data-grid",
      document: "none",
    });
    expect(h.root.textContent).toBe("No document is open.");
    expect(h.root.querySelectorAll("button")).toHaveLength(0);
    expect(h.mutations()).toEqual([]);
  });

  test("DL-23.02 — Reorder the sample rows and select page 7. Reveal record still opens F06. Clear provenance and confirm the same action can no longer guess a record by position", async () => {
    covers("panel:paged.data-grid", "panel:paged.data");
    const data = serve();
    const h = await mount(data.scope);
    await h.settle();

    // The first page holds no generated object: no source to follow.
    expect(source(h).textContent).toBe("Unknown source");
    expect(action(h, "generated-reveal").disabled).toBe(true);
    expect(need(h, "[data-generated-count]").textContent).toBe("0 frames");

    // Reorder the sample rows: F06 no longer stands at its row (5).
    data.reorder([...SAMPLE].reverse());
    await settleData(h);

    // Select page 7: its two frames are record F06's.
    await choosePage(h, 6);
    expect(need(h, "[data-generated-page]").textContent).toContain("Page 7");
    expect(source(h).textContent).toBe("F06 · Page 7");
    expect(need(h, "[data-generated-query]").textContent).toBe("features");
    expect(need(h, "[data-generated-revision]").textContent).toBe("3");
    expect(need(h, "[data-generated-count]").textContent).toBe("2 frames");
    expect(h.root.textContent).toContain("Page preview");
    expect(h.root.textContent).toContain("Provenance");

    // Reveal record opens the Records table and asks it for F06, by key.
    const reveal = action(h, "generated-reveal");
    expect(reveal.disabled).toBe(false);
    const from = h.mark();
    await h.click(reveal);
    expect(h.dock().active).toBe("paged.data");
    expect(recordRevealOf(data.scope).pending()).toMatchObject({
      table: "features",
      key: { id: "F06" },
    });
    expect(h.mutations(from)).toEqual([]);

    // The Records table, opened by the reveal, shows F06 selected where the
    // reordered rows put it now (fifth, not sixth), and takes the ask.
    const d = await mountPanel(DataPanel, {
      id: "paged.data",
      document: "none",
      scope: data.scope,
    });
    await settleData(d);
    await settleData(d);
    const current = [...d.root.querySelectorAll("[data-data-row-current]")].map(
      (r) => ({
        id: r.querySelector("[role='gridcell']")?.textContent,
        at: r.getAttribute("data-data-row"),
      }),
    );
    expect(current).toEqual([{ id: "F06", at: "4" }]);
    expect(need(d, "[data-data-selected]").textContent).toBe(
      "Record F06 selected",
    );
    expect(recordRevealOf(data.scope).pending()).toBeNull();

    // Clear provenance: one batch, one undo step named for it; the model's
    // frames on page 7 carry no merge label after it.
    const page7 = h.scene.frames[6]!;
    expect(await labelsOn(h, page7)).toEqual(["F06", "F06"]);
    const undoBefore = (await h.client.undoLog()).undoLen;
    const clearFrom = h.mark();
    await h.click(action(h, "generated-clear"));
    await h.settle();
    const sent = h.mutations(clearFrom);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      op: "batch",
      args: {
        ops: page7.map((elementId) => ({
          op: "setPluginMetadata",
          args: { elementId, key: MERGE_LABEL_KEY, value: null },
        })),
      },
    } as Mutation);
    expect(await labelsOn(h, page7)).toEqual([]);
    const log = await h.client.undoLog();
    expect(log.undoLen).toBe(undoBefore + 1);
    expect(log.undo.at(-1)?.label).toBe("Clear provenance");
    // Page 6 keeps its own provenance.
    expect(await labelsOn(h, h.scene.frames[5]!)).toEqual(["F05", "F05"]);

    // The page has no source now; the focus is on what it says, and the
    // same action does nothing: no record is guessed from page 7's place.
    expect(source(h).textContent).toBe("Unknown source");
    expect(document.activeElement).toBe(source(h));
    expect(need(h, "[data-generated-count]").textContent).toBe("0 frames");
    expect(action(h, "generated-reveal").disabled).toBe(true);
    expect(action(h, "generated-clear").disabled).toBe(true);
    const noGuess = h.mark();
    await h.click(action(h, "generated-reveal"));
    expect(recordRevealOf(data.scope).pending()).toBeNull();
    expect(h.mutations(noGuess)).toEqual([]);

    // One undo brings the whole page's provenance back.
    await h.act(() => h.client.undo());
    await h.settle();
    expect(await labelsOn(h, page7)).toEqual(["F06", "F06"]);
    expect(source(h).textContent).toBe("F06 · Page 7");
    expect(action(h, "generated-reveal").disabled).toBe(false);

    // Next page steps on to the next record.
    await h.click(action(h, "generated-next"));
    expect(source(h).textContent).toBe("F07 · Page 8");
  });

  test("DL-23.02 — a merge label that names its record only by its row is Unknown source, and Reveal record stays off", async () => {
    covers("panel:paged.data-grid");
    const data = serve();
    const h = await mount(data.scope, false);
    await h.settle();
    await choosePage(h, 6);
    expect(need(h, "[data-generated-count]").textContent).toBe("2 frames");
    expect(need(h, "[data-generated-query]").textContent).toBe("features");
    expect(source(h).textContent).toBe("Unknown source");
    expect(need(h, "[data-generated-why]").textContent).toContain(
      "no record is guessed from it",
    );
    expect(action(h, "generated-reveal").disabled).toBe(true);
    await h.click(action(h, "generated-reveal"));
    expect(recordRevealOf(data.scope).pending()).toBeNull();
    // Its labels can still be cleared.
    expect(action(h, "generated-clear").disabled).toBe(false);
  });
});
