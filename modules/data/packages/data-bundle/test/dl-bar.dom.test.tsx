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

// Direct Layout 09.65, 09.66 — the Data layout's control bar over the real
// stack (happy-dom, `bun run test:dom`): the controls the bundle contributes
// to the host's `paged.layout.mode:data` context, rendered as the host's bar
// renders a custom control, checked against the session, the document, its
// history and the focus. The canvas engine, the data-js engine and DuckDB
// are real; the record preview tries each record on a copy of the document.

import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ComponentType } from "react";

import type {
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
  ElementId,
} from "@paged-media/plugin-api";
import { waitFor } from "@paged-media/test-kit";

import { headlessEnv, readiness } from "./conformance/env";
import { dataFields } from "./real-core";

const gate = readiness(true);
const NS = "media.paged.data.bar";
const CONTEXT = "paged.layout.mode:data";
const FONT = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../../engine/core/corpus/fonts/Inter.ttf",
);

if (gate.required && !gate.ready) {
  describe("the data bar (engines) — REQUIRED", () => {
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
  if (!el) throw new Error(`no ${sel} on the bar`);
  return el;
};

async function settle(env: Env): Promise<void> {
  await act(async () => {
    await env.settle();
  });
}

/** Wait, settling, until `check` passes. */
async function until(env: Env, check: () => void | Promise<void>) {
  await waitFor(
    async () => {
      await settle(env);
      await check();
    },
    { timeout: 20_000, interval: 25 },
  );
}

/** The groups and controls of the bar the host draws for the Data layout,
 *  as they are registered now. */
function barOf(env: Env) {
  const groups = env.h
    .controlGroupsContributed()
    .filter((g: ControlGroupContribution) => g.id.startsWith(NS))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const controls = env.h
    .controlsContributed()
    .filter((c: ControlContribution) => c.id.startsWith(NS));
  return { groups, controls };
}

/** The bar as the host draws a custom control: every group, in order, its
 *  controls in registration order. */
function mountBar(env: Env): HTMLElement {
  const { groups, controls } = barOf(env);
  const props: ControlProps = {
    context: CONTEXT,
    placement: "bar",
    compact: false,
  };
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

describe.skipIf(!gate.ready && !gate.required)(
  "the Data layout's control bar (data ADR 566, Direct Layout 09.65, 09.66)",
  () => {
    setDefaultTimeout(90_000);
    let env: Env;
    afterEach(() => {
      cleanup();
      env?.dispose();
    });

    it("DL-09.65 — Cancel the source chooser: no dataset, draft mapping or generated page appears, and focus returns to Connect data", async () => {
      env = await headlessEnv();
      const { groups, controls } = barOf(env);
      expect(groups.map((g) => g.id)).toEqual([`${NS}.connect`, `${NS}.setup`]);
      for (const c of controls) expect(c.contexts).toEqual([CONTEXT]);
      expect(controls.map((c) => c.label)).toEqual([
        "Source",
        "Import",
        "Existing",
        "Destination",
        "Workflow",
        "Help",
      ]);
      const root = mountBar(env);
      await settle(env);
      const connect = q<HTMLButtonElement>(root, "[data-data-bar-connect]");
      expect(connect.textContent).toBe("Connect data…");
      expect(q(root, "[data-data-bar-file]").textContent).toBe("File…");
      expect(q(root, "[data-data-bar-datasets]").textContent).toBe("Datasets");
      expect(q(root, "[data-data-bar-destination]").textContent).toBe(
        "This document",
      );
      const workflow = q(root, "[data-data-bar-workflow]");
      expect(workflow.textContent).toBe("1 of 6");
      expect(workflow.dataset.dataBarWorkflow).toBe("connect");
      expect(q(root, "[data-data-bar-help]").textContent).toBe("Field mapping");

      const pages = (await env.host.document.meta()).pageCount;
      const mark = env.mark();

      // The chooser says where each kind of source is kept before anything
      // is read; Escape closes it and the focus is back on Connect data.
      connect.focus();
      await act(async () => fireEvent.click(connect));
      const chooser = q(root, "[data-data-bar-chooser]");
      expect(chooser.getAttribute("role")).toBe("dialog");
      expect(connect.getAttribute("aria-expanded")).toBe("true");
      expect(chooser.textContent).toContain("a copy is kept in this document.");
      expect(chooser.textContent).toContain(
        "nothing is fetched until you allow its origin.",
      );
      await act(async () => fireEvent.keyDown(chooser, { key: "Escape" }));
      expect(root.querySelector("[data-data-bar-chooser]")).toBeNull();
      expect(document.activeElement).toBe(connect);

      // Cancel, the same.
      await act(async () => fireEvent.click(connect));
      await act(async () =>
        fireEvent.click(q(root, "[data-data-bar-chooser-cancel]")),
      );
      expect(root.querySelector("[data-data-bar-chooser]")).toBeNull();
      expect(document.activeElement).toBe(connect);

      // File…, and the platform's picker cancelled: back on Connect data.
      env.pick([]);
      await act(async () => fireEvent.click(connect));
      await act(async () =>
        fireEvent.click(q(root, '[data-data-bar-choose="file"]')),
      );
      await settle(env);
      expect(root.querySelector("[data-data-bar-chooser]")).toBeNull();
      expect(document.activeElement).toBe(connect);

      // Nothing appeared: no source, no query or mapping, no page, no write.
      const st = env.session.getState();
      expect(st.sources).toEqual([]);
      expect(st.queries).toEqual([]);
      expect(st.bindings).toEqual([]);
      expect(env.opened).toEqual([]);
      expect(env.writesSince(mark)).toEqual([]);
      expect((await env.host.document.meta()).pageCount).toBe(pages);
      expect(barOf(env).groups.map((g) => g.id)).toEqual([
        `${NS}.connect`,
        `${NS}.setup`,
      ]);
      expect(q(root, "[data-data-bar-workflow]").textContent).toBe("1 of 6");
    });

    const LONG =
      "Heavyweight cotton watercolour paper block with deckled edges, cold pressed, 300 gsm";
    /** 40 papers; the first 24 are in stock, the 17th of them has the
     *  longest name. */
    function papersCsv(): string {
      let csv = "sku,name,stock\n";
      for (let i = 0; i < 40; i++) {
        const sku = `P-${100 + i}`;
        const name = i === 16 ? LONG : `Paper ${i}`;
        csv += `${sku},"${name}",${i < 24 ? 5 : 0}\n`;
      }
      return csv;
    }

    it.skipIf(!existsSync(FONT))(
      "DL-09.66 — Visit the longest matching record, inspect its overflow and return to Template: the same 24 records remain selected and no generated pages were written",
      async () => {
        env = await headlessEnv({
          defaultFont: readFileSync(FONT),
          activePage: "usp",
        });
        const s = env.session;
        await s.registerCsvSource("papers", papersCsv());
        s.addQuery(
          "in_stock",
          "SELECT sku, name, stock FROM papers WHERE stock > 0 ORDER BY sku",
          "recordStream",
        );
        await s.refreshData();
        // A one-line name frame, filled with the first record.
        const r = (await env.host.document.mutate({
          op: "batch",
          args: {
            ops: [
              {
                op: "insertTextFrame",
                args: { pageId: "usp", bounds: [204, 72, 220, 172] },
              },
              { op: "bindCreated", args: { handle: "f" } },
              {
                op: "insertText",
                args: { storyId: "$h:f", offset: 0, text: "<<name>>" },
              },
            ],
          },
        } as never)) as { minted?: { element: { id: string } }[] };
        const frame = r.minted![0]!.element.id;
        await s.placeRecord("in_stock", 0, {
          kind: "textFrame",
          id: frame,
        } as ElementId);
        await settle(env);
        expect(await s.recordCount("in_stock")).toBe(24);

        // With a source the bar keeps source, query and record together.
        expect(barOf(env).groups.map((g) => g.id)).toEqual([
          `${NS}.record`,
          `${NS}.check`,
        ]);
        const root = mountBar(env);
        await until(env, () => {
          expect(q(root, "[data-data-bar-record]").textContent).toBe("1 of 24");
        });
        expect(q(root, "[data-data-bar-source]").textContent).toBe("papers");
        const query = q(root, "[data-data-bar-query]");
        expect(query.textContent).toBe("in_stock");
        expect(query.dataset.dataBarSelected).toBe("24");
        expect(query.getAttribute("title")).toBe("24 records of 40 in papers");

        const shown = async () =>
          (await dataFields(env.host as never)).map((f) => f.value);
        const before = await shown();
        expect(before).toEqual(["Paper 0"]);
        const pages = (await env.host.document.meta()).pageCount;
        const history = env.host.supports("document.undoLog@1")
          ? await env.host.document.undoLog()
          : null;
        const mark = env.mark();

        // Next issue: the first record whose text does not fit, shown.
        await act(async () =>
          fireEvent.click(q(root, "[data-data-bar-next-issue]")),
        );
        await until(env, () => {
          expect(q(root, "[data-data-bar-record]").textContent).toBe(
            "17 of 24",
          );
          expect(q(root, "[data-data-bar-issue]").textContent).toBe(
            "1 overset",
          );
          expect(
            q(root, "[data-data-bar-picture]").dataset.dataBarPicture,
          ).toBe("16");
        });
        expect(
          q(root, "[data-data-bar-preview]").getAttribute("aria-pressed"),
        ).toBe("true");

        // Inspect: the frame the record's name overflows is selected.
        await act(async () =>
          fireEvent.click(q(root, "[data-data-bar-issue]")),
        );
        await until(env, () => {
          expect(env.host.selection.get()).toEqual([
            { kind: "textFrame", id: frame } as ElementId,
          ]);
        });

        // Back to the template.
        await act(async () =>
          fireEvent.click(q(root, "[data-data-bar-template]")),
        );
        await settle(env);
        expect(
          q(root, "[data-data-bar-preview]").getAttribute("aria-pressed"),
        ).toBe("false");
        expect(root.querySelector("[data-data-bar-picture-card]")).toBeNull();

        // The same 24 records, and nothing written: no page, no step, the
        // frame still shows what it showed.
        expect(await s.recordCount("in_stock")).toBe(24);
        expect(s.outputQuery?.() ?? s.getState().queries[0]).toBe("in_stock");
        expect(q(root, "[data-data-bar-query]").dataset.dataBarSelected).toBe(
          "24",
        );
        // Each record was tried on a copy: a preview, never an applied write.
        const since = env.writesSince(mark);
        expect(since.length).toBeGreaterThan(0);
        for (const w of since)
          expect(w).toEqual({ door: "model", op: "dataApply", applied: false });
        expect((await env.host.document.meta()).pageCount).toBe(pages);
        if (history) expect(await env.host.document.undoLog()).toEqual(history);
        expect(await shown()).toEqual(before);
      },
    );
  },
);
