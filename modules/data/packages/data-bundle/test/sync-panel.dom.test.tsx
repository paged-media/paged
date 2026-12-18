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

// The Bindings panel's sync and review surfaces (wave 7) as a mounted
// component over a stub session (happy-dom, `bun run test:dom`): per-binding
// sync states and the pin / unpin / accept-source decisions, the row diff
// view, the rule editor's check + preview + document-style picker, and the
// per-field format editor. Driven and read back through the DOM.

import { afterEach, describe, expect, it } from "bun:test";
import { cleanup } from "@testing-library/react";

import type { BundleHost } from "@paged-media/plugin-api";
import {
  FALLBACK_WIDGETS,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";

import { makeBindingsPanel } from "../src/panels/bindings-panel";
import type { BindingSync, QueryRowDiff } from "../src/review";
import type { DataSourceSession, SessionState } from "../src/session";

import { change, click, commitNumber, mount, stubSession } from "./panel-stub";

afterEach(() => cleanup());

const host = {
  log: silent,
  supports: () => true,
  selection: { get: () => [], onDidChange: () => ({ dispose() {} }) },
  // The contract's widget catalog (the host's NumericField, editor ADR 1216).
  widgets: FALLBACK_WIDGETS,
} as unknown as BundleHost;

function panel(
  over: Partial<DataSourceSession>,
  state?: Partial<SessionState>,
  hostOver = {},
) {
  return mount(
    makeBindingsPanel(
      { ...host, ...hostOver } as unknown as BundleHost,
      stubSession(over, state),
    ),
  );
}

describe("bindings panel — sync states and decisions [data.bind.sync-review]", () => {
  const rows: BindingSync[] = [
    { id: "v", kind: "variable", status: "pinned", locale: null, format: null },
    {
      id: "t",
      kind: "table",
      status: "overridden",
      locale: null,
      format: null,
    },
    { id: "e", kind: "variable", status: "error", locale: "fr", format: null },
    { id: "s", kind: "image", status: "linked", locale: null, format: null },
  ];
  const listed = () => rows.map((r) => ({ id: r.id, kind: r.kind }));

  it("shows each binding's status and offers the decisions that apply [data.bind.sync-review]", async () => {
    const calls: string[] = [];
    const p = await panel(
      {
        listBindings: listed,
        bindingSync: async () => rows,
        locales: async () => [],
        pin: async (id: string) => void calls.push(`pin ${id}`),
        unpin: async (id: string) => void calls.push(`unpin ${id}`),
        acceptSource: async (id: string) => (calls.push(`accept ${id}`), true),
      },
      { bindings: rows.map((r) => r.id) },
    );
    await click(p.need("data-data-sync-reload"));
    const items = p.all("li[data-binding-kind]");
    const statusOf = (li: HTMLElement) => ({
      status: li
        .querySelector("[data-sync-status]")
        ?.getAttribute("data-sync-status"),
      buttons: [...li.querySelectorAll("button")].map((b) => b.textContent),
    });
    expect(items.map(statusOf)).toEqual([
      { status: "pinned", buttons: ["Unpin", "Accept source", "Format…"] },
      { status: "overridden", buttons: ["Accept source"] },
      { status: "error", buttons: ["Pin", "Format…"] },
      { status: "linked", buttons: ["Pin"] },
    ]);
    expect(items[0].textContent).toContain("Pinned");
    expect(items[3].textContent).toContain("Synced");
    expect(items[2].textContent).toContain("· fr");

    for (const label of ["Unpin", "Accept source", "Pin"]) {
      await click(p.button(label));
    }
    expect(calls).toEqual(["unpin v", "accept v", "pin e"]);
  });

  it("a variable field takes a pattern and a locale, and previews the result [data.i18n.locale-table]", async () => {
    const calls: unknown[][] = [];
    const p = await panel(
      {
        listBindings: () => [{ id: "v", kind: "variable" }],
        bindingSync: async () => [
          {
            id: "v",
            kind: "variable",
            status: "linked",
            locale: null,
            format: { inner: "price", pattern: { kind: "plain" } },
          },
        ],
        locales: async () => [
          {
            tag: "en",
            name: "English",
            number: "",
            currency: "$1.00",
            date: "",
          },
          {
            tag: "fr",
            name: "Français",
            number: "",
            currency: "1,00 €",
            date: "",
          },
        ],
        getLocale: () => "de",
        setBindingFormat: async (...a: unknown[]) => (
          calls.push(["format", ...a]),
          true
        ),
        setBindingLocale: async (...a: unknown[]) =>
          void calls.push(["locale", ...a]),
        previewBinding: async () => "1 234 €",
      },
      { bindings: ["v"] },
    );
    await click(p.need("data-data-sync-reload"));
    await click(p.need("data-data-format-open"));
    await change(p.need("data-data-format-kind"), "currency");
    await commitNumber(p.need("data-data-format-decimals"), 0);
    await change(p.need("data-data-format-locale"), "fr");
    expect(p.need("data-data-format-locale").textContent).toContain(
      "Session locale (de)",
    );
    await click(p.need("data-data-format-apply"));
    expect(calls).toEqual([
      ["format", "v", { kind: "currency", decimals: 0 }],
      ["locale", "v", "fr"],
    ]);
    expect(p.need("data-data-format-preview").textContent).toContain("1 234 €");
  });
});

describe("bindings panel — the row diff view [data.bind.row-diff]", () => {
  const diff: QueryRowDiff = {
    query: "q_all",
    key: ["sku"],
    baseline: false,
    columns: ["sku", "name", "price"],
    insertedCount: 1,
    removedCount: 1,
    updatedCount: 1,
    unchanged: 4,
    inserted: [{ index: 5, key: "d4", values: ["d4", "Dates", "2"] }],
    removed: [{ index: 2, key: "c3", values: ["c3", "Cheese", "9"] }],
    updated: [
      {
        index: 1,
        key: "b2",
        changes: [{ column: "price", before: "4", after: "6.5" }],
      },
    ],
    changedColumns: ["price"],
    affected: [
      {
        binding: "v_price",
        kind: "variable",
        reason: "reads price which changed",
      },
    ],
  };

  it("lists added, removed and changed rows and the bindings they reach [data.bind.row-diff]", async () => {
    const keys: unknown[][] = [];
    const p = await panel({
      refreshData: async () => {},
      refreshDiff: async () => ({
        entries: [],
        changed: 0,
        unchanged: 0,
        added: 0,
        removed: 0,
      }),
      rowDiff: async () => [diff],
      bindingSync: async () => [],
      locales: async () => [],
      setDiffKey: (...a: unknown[]) => void keys.push(a),
    });
    await click(p.button("What changed?"));
    expect(p.need("data-row-diff-query").textContent).toContain(
      "+1 added · −1 removed · 1 changed · 4 unchanged",
    );
    const lines = p
      .all("[data-row-change]")
      .map((e) => [e.getAttribute("data-row-change"), e.textContent]);
    expect(lines).toEqual([
      ["updated", "~ b2: price 4 → 6.5"],
      ["inserted", "+ d4: d4 · Dates · 2"],
      ["removed", "− c3: c3 · Cheese · 9"],
    ]);
    expect(p.need("data-row-affected").textContent).toBe(
      "v_price (variable) — reads price which changed",
    );
    // Re-keying asks the session to match rows by another column.
    await change(p.need("data-row-diff-key"), "name");
    expect(keys).toEqual([["q_all", ["name"]]]);
  });
});

describe("bindings panel — the rule editor [data.rule.authoring]", () => {
  async function ruleEditor(over: Partial<DataSourceSession>, hostOver = {}) {
    const p = await panel({ addQuery: () => {}, ...over }, {}, hostOver);
    await change(p.need("data-data-bind-kind"), "rule");
    return p;
  }

  it("shows a condition that does not parse, and where a usable one fires [data.rule.authoring]", async () => {
    let ok = false;
    const p = await ruleEditor({
      checkExpression: async () =>
        ok
          ? { ok: true, fields: ["price"], unknownFields: [] }
          : {
              ok: false,
              error: "unexpected end of expression",
              fields: [],
              unknownFields: [],
            },
      previewCondition: async () => ({ fires: [0, 2], total: 3 }),
    });
    await change(p.need("data-data-bind-field"), "price <");
    await click(p.need("data-data-rule-preview"));
    expect(p.need("data-data-rule-preview-out").textContent).toBe(
      "unexpected end of expression",
    );
    ok = true;
    await change(p.need("data-data-bind-field"), "price < 5");
    await click(p.need("data-data-rule-preview"));
    expect(p.need("data-data-rule-preview-out").textContent).toBe(
      "Fires on 2 of 3 records: #1, #3",
    );
  });

  it("does not define a rule whose condition reads a field the data lacks [data.rule.authoring]", async () => {
    const calls: unknown[][] = [];
    const p = await ruleEditor(
      {
        checkExpression: async () => ({
          ok: false,
          error: "no such field: stock",
          fields: ["stock"],
          unknownFields: ["stock"],
        }),
        addRuleBinding: (...a: unknown[]) => void calls.push(a),
      },
      {
        text: { caret: () => ({ storyId: "s1", offset: 0 }) },
        document: {
          storyContent: async () => ({
            selfId: "s1",
            paragraphs: [{ runs: [{ text: "x" }] }],
          }),
        },
      },
    );
    await change(p.need("data-data-bind-field"), "stock < 5");
    await change(p.need("data-data-bind-rule-style"), "ParagraphStyle/Low");
    await click(p.need("data-data-bind-add"));
    expect(calls).toEqual([]);
    expect(p.need("data-data-bind-msg").textContent).toMatch(
      /no such field: stock/,
    );
  });

  it("picks a paragraph style from the document and styles one paragraph per record [data.rule.authoring]", async () => {
    const calls: unknown[][] = [];
    const kinds: string[] = [];
    const p = await ruleEditor(
      {
        documentStyles: async (kind: string) => {
          kinds.push(kind);
          return [
            { selfId: "ParagraphStyle/Body", name: "Body" },
            { selfId: "ParagraphStyle/Low", name: "Low stock" },
          ];
        },
        checkExpression: async () => ({
          ok: true,
          fields: ["stock"],
          unknownFields: [],
        }),
        addRuleBinding: (...a: unknown[]) => void calls.push(a),
      },
      {
        // The caret is at the end of the second paragraph ("Bbb|"): content
        // offset 6 (the break after "Aa" takes one), story character 5.
        text: { caret: () => ({ storyId: "s1", offset: 6 }) },
        document: {
          storyContent: async () => ({
            selfId: "s1",
            paragraphs: [
              { runs: [{ text: "Aa" }] },
              { runs: [{ text: "Bbb" }] },
              { runs: [{ text: "Cc" }] },
            ],
          }),
        },
      },
    );
    await change(p.need("data-data-bind-field"), "stock < 5");
    await change(p.need("data-data-bind-rule-action"), "paragraphStyle");
    expect(kinds).toEqual(["paragraph"]);
    const styleSelect = p.need("data-data-bind-rule-style");
    expect(styleSelect.tagName).toBe("SELECT");
    await change(styleSelect, "ParagraphStyle/Low");
    await change(p.need("data-data-bind-rule-scope"), "paragraphs");
    await click(p.need("data-data-bind-add"));
    expect(calls).toHaveLength(1);
    const [, , query, when, apply, target] = calls[0];
    expect([query, when, apply, target]).toEqual([
      "q_all",
      "stock < 5",
      { action: "paragraphStyle", name: "ParagraphStyle/Low" },
      { kind: "storyParagraphs", storyId: "s1", firstParagraph: 1 },
    ]);
    expect(p.need("data-data-bind-msg").textContent).toMatch(
      /Low stock on the paragraph of each record/,
    );
  });
});
