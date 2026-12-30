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

// Inspector (paged.inspector): every property the engine reports for the
// ONE selected element, each as a schema-driven field (a path without a
// schema row would fall back to a raw editor marked data-schema="none").

import { afterEach, describe, expect, test } from "bun:test";
import { act, waitFor } from "@testing-library/react";
import { createStrings } from "@paged-media/strings";
import { covers } from "@paged-media/test-kit";
import type {
  DataBindingInfo,
  DataService,
  DataTableInfo,
} from "@paged-media/plugin-api";
import { createDataRegistry } from "@paged-media/plugin-sdk";
import {
  createEditorScope,
  PropertyField,
  setDataDoorSource,
} from "@paged-media/shell";
import { ALL_PROPERTIES_COMMAND } from "@paged-media/shell/state/property-reveal";

import { hasPropertyWord } from "../../src/panels/property-words";
import { InspectorPanel } from "../../src/panels/inspector/inspector-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { FEATURE, featureTitleDocument } from "./support/feature-title";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const mount = () =>
  mountPanel(InspectorPanel, { id: "paged.inspector", scene: richScene });

const addr = (id: { kind: string; id: unknown }) => `${id.kind}:${id.id}`;
const rows = (h: H) =>
  [...h.root.querySelectorAll("[data-property]")].map((r) =>
    r.getAttribute("data-property"),
  );
const state = (h: PanelHarness<unknown>) =>
  h.root.querySelector("[data-inspector]")?.getAttribute("data-inspector");

describe("Inspector panel: states", () => {
  test("nothing selected: asks for an element", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    expect(state(h)).toBe("empty");
    expect(h.root.textContent).toBe("Select an element or text to inspect.");
  });

  test("no document: the same", async () => {
    covers("panel:paged.inspector");
    const h = await mountPanel(InspectorPanel, {
      id: "paged.inspector",
      document: "none",
    });
    expect(state(h)).toBe("empty");
  });

  test("two elements: it inspects one at a time, so it asks again", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    await h.select([h.scene.rect, h.scene.oval]);
    expect(state(h)).toBe("empty");
  });

  test("a rectangle: its kind, its id and one row per property the engine reports", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(state(h)).toBe("ready");
    expect(h.root.querySelector("[data-inspector-kind]")?.textContent).toBe(
      "Rectangle",
    );
    expect(h.root.querySelector("[data-inspector-id]")?.textContent).toBe(
      String(h.scene.rect.id),
    );
    const props = await h.props(h.scene.rect);
    expect(rows(h)).toEqual(Object.keys(props));
    // Every one of them has a schema row: no raw fallback editor.
    expect(h.root.querySelectorAll('[data-schema="none"]').length).toBe(0);
  });

  test("a text frame: its kind", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    await h.select([h.scene.textFrame]);
    expect(h.root.querySelector("[data-inspector-kind]")?.textContent).toBe(
      "Text frame",
    );
  });

  test("every property the engine reports is named in words, each once", async () => {
    covers("panel:paged.inspector");
    const strings = createStrings();
    const h = await mount();
    for (const id of [h.scene.rect, h.scene.textFrame]) {
      await h.select([id]);
      const paths = rows(h);
      expect(paths.filter((p) => !hasPropertyWord(strings, p ?? ""))).toEqual(
        [],
      );
      expect(new Set(paths).size).toBe(paths.length);
    }
  });

  test("the filter narrows the rows by path or label, and clearing it restores them", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    await h.select([h.scene.rect]);
    const all = rows(h);
    const filter = h.view.getByPlaceholderText("Find a field or property path");
    await h.user.type(filter, "miter");
    await h.settle();
    expect(rows(h)).toEqual(["frameStrokeMiterLimit"]);
    await h.user.clear(filter);
    await h.settle();
    expect(rows(h)).toEqual(all);
  });

  test("a value changed elsewhere shows here (re-read on every change)", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.mutate({
      op: "set",
      args: {
        address: addr(h.scene.rect),
        path: "frameStrokeWeight",
        value: { type: "length", value: 7 },
      },
    } as never);
    expect(h.field("frameStrokeWeight").querySelector("input")!.value).toBe(
      "7 pt",
    );
  });
});

describe("Inspector panel: rows write the element", () => {
  test("a length row: typing writes the path on the element", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.typeInto("frameStrokeWeight", "5");
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address: addr(h.scene.rect),
          path: "frameStrokeWeight",
          value: { type: "length", value: 5 },
        },
      },
    ] as never);
    expect(await h.get(addr(h.scene.rect), "frameStrokeWeight")).toEqual({
      type: "length",
      value: 5,
    });
  });

  test("a switch row: flipping writes the bool", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    await h.select([h.scene.rect]);
    const sw = h
      .field("frameNonprinting")
      .querySelector<HTMLElement>('[role="switch"]')!;
    expect(sw.getAttribute("aria-checked")).toBe("false");
    const from = h.mark();
    await h.click(sw);
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address: addr(h.scene.rect),
          path: "frameNonprinting",
          value: { type: "bool", value: true },
        },
      },
    ] as never);
    expect(await h.get(addr(h.scene.rect), "frameNonprinting")).toEqual({
      type: "bool",
      value: true,
    });
    expect(sw.getAttribute("aria-checked")).toBe("true");
  });

  test("a select row: choosing writes the enum", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    await h.select([h.scene.rect]);
    const from = h.mark();
    await h.choose("frameStrokeAlignment", "InsideAlignment");
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address: addr(h.scene.rect),
          path: "frameStrokeAlignment",
          value: { type: "text", value: "InsideAlignment" },
        },
      },
    ] as never);
    expect(await h.get(addr(h.scene.rect), "frameStrokeAlignment")).toEqual({
      type: "text",
      value: "InsideAlignment",
    });
  });
});

// Direct Layout 22.09: values, their source and inheritance first.
describe("All properties and bindings: the source beside the value", () => {
  const HEADLINE = `storyRange:${FEATURE.headlineStory}@${FEATURE.headlineStart}..${FEATURE.headlineStart + FEATURE.headline.length}`;

  test("a tightened headline: Leading leads with 106 pt, a local override of the style's 112 pt, and its path copies", async () => {
    covers("panel:paged.inspector");
    const h = await mountPanel(InspectorPanel, {
      id: "paged.inspector",
      document: featureTitleDocument(),
    });
    await h.mutate({
      op: "set",
      args: {
        address: HEADLINE,
        path: "characterLeading",
        value: { type: "length", value: 106 },
      },
    } as never);
    await h.selectText(
      FEATURE.headlineStory,
      FEATURE.headlineContentStart,
      FEATURE.headlineContentStart + FEATURE.headline.length,
    );
    await h.settle();
    expect(state(h)).toBe("ready");
    const leading = h.root.querySelector<HTMLElement>(
      '[data-inspector-text] [data-property="characterLeading"]',
    )!;
    expect(leading.querySelector("input")!.value).toBe("106 pt");
    // The row's detail opens on focus.
    await h.act(() => leading.querySelector("input")!.focus());
    await h.settle();
    expect(
      h.root.querySelector('[data-inspector-standing="characterLeading"]')!
        .textContent,
    ).toBe("Local override of 112 pt from Feature title");
    expect(
      h.root.querySelector('[data-inspector-source="characterLeading"]')!
        .textContent,
    ).toBe("Local override");
    const written: string[] = [];
    const clipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (t: string) => void written.push(t) },
    });
    try {
      await h.click(
        h.root.querySelector<HTMLButtonElement>(
          '[data-inspector-copy="characterLeading"]',
        )!,
      );
    } finally {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: clipboard,
      });
    }
    expect(written).toEqual(["characterLeading"]);
  });

  test("bind a frame's stroke weight from its menu: after the record picker focus is on Stroke weight, whose source names the column and whose resolved value is the record's", async () => {
    covers("panel:paged.inspector");
    const PAPERS: DataTableInfo = {
      name: "papers",
      kind: "query",
      schema: {
        fields: [
          { name: "sku", ty: "text" },
          { name: "weight", ty: "float" },
        ],
      },
      rowCount: 2,
      revision: "1",
      writable: true,
    };
    const ROWS = [
      { sku: "A-1", weight: 2.5 },
      { sku: "B-2", weight: 4 },
    ];
    const bound: DataBindingInfo[] = [];
    const backend = createDataRegistry();
    const scope = createEditorScope();
    setDataDoorSource(scope, backend);
    // The data door as the contract states it (data@1): its tables, an
    // expression's value at a record, and the bindings it defines.
    const service: DataService = {
      tables: () => [PAPERS],
      records: async () => ({
        schema: PAPERS.schema,
        columns: [],
        rowCount: 0,
      }),
      async evaluate(_query, expr, record) {
        const m = /^\[?(\w+)\]?$/.exec(expr);
        const row = ROWS[record] as Record<string, unknown> | undefined;
        if (!m || !row || !(m[1]! in row))
          return { display: "", value: null, error: "not understood" };
        return { display: String(row[m[1]!]), value: row[m[1]!] };
      },
      async bind(spec) {
        const b = { ...spec, id: `b${bound.length + 1}` };
        bound.push(b);
        // A serving bundle says its data changed (the real one also
        // labels the frame, a document change).
        door?.changed({ table: "papers", revision: String(bound.length + 1) });
        return b;
      },
      bindings: async () => bound,
    };
    let door: ReturnType<typeof backend.serve> | null = null;
    act(() => {
      door = backend.serve("media.paged.data", service);
    });
    const h = await mountPanel(InspectorPanel, {
      id: "paged.inspector",
      scene: richScene,
      scope,
    });
    await h.select([h.scene.rect]);
    await h.settle();
    expect(
      h.root.querySelector('[data-property="frameStrokeWeight"]'),
    ).not.toBeNull();
    // Right-click the value: Bind to data…, the record picker.
    const frame = h.root.querySelector<HTMLElement>(
      '[data-property="frameStrokeWeight"] [data-property-field="frameStrokeWeight"]',
    )!;
    await h.act(() => {
      frame.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 10,
          clientY: 10,
        }),
      );
    });
    await h.click(
      document.querySelector<HTMLElement>('[data-menu-item="bind-to-data"]')!,
    );
    await h.settle();
    // The popover loads with its first use.
    const popover = await waitFor(() => {
      const shown = document.querySelector<HTMLElement>("[data-bind-popover]");
      expect(shown).not.toBeNull();
      return shown!;
    });
    expect(popover.getAttribute("data-bind-path")).toBe("frameStrokeWeight");
    await h.click(
      document.querySelector<HTMLElement>("[data-bind-field='weight']")!,
    );
    await h.click(document.querySelector<HTMLElement>("[data-bind-confirm]")!);
    await h.settle();
    await h.act(() => new Promise((r) => setTimeout(r, 0)));
    await h.settle();
    expect(document.querySelector("[data-bind-popover]")).toBeNull();
    expect(bound).toHaveLength(1);
    expect(bound[0]!.path).toBe("frameStrokeWeight");
    expect(bound[0]!.expr).toBe("weight");
    // Focus is back on Stroke weight.
    expect(
      document.activeElement
        ?.closest("[data-property]")
        ?.getAttribute("data-property"),
    ).toBe("frameStrokeWeight");
    // Its source names the record column, says what a local edit does, and
    // the resolved value is the first record's weight.
    expect(
      h.root.querySelector('[data-inspector-source="frameStrokeWeight"]')!
        .textContent,
    ).toBe("Bound to papers · weight");
    expect(
      h.root.querySelector("[data-inspector-source-note]")!.textContent,
    ).toBe(
      "A local edit stays as an override: the next refresh asks before replacing it.",
    );
    expect(
      h.root.querySelector('[data-inspector-resolved="frameStrokeWeight"]')!
        .textContent,
    ).toBe("2.5 at record 1");
    // The Bindings tab lists it.
    await h.click(
      h.root.querySelector<HTMLElement>('[data-inspector-tab="bindings"]')!,
    );
    expect(
      h.root.querySelector('[data-inspector-binding="frameStrokeWeight"]')!
        .textContent,
    ).toBe("frameStrokeWeight ← papers · weight");
  });

  test("DL-22.09 — All properties from the Leading field lands on Leading; bound to a numeric point field from there, after the record picker focus, the source badge and the resolved value all refer to Leading, and the binding finds the headline after text is typed before it", async () => {
    covers("panel:paged.inspector");
    const SPECS: DataTableInfo = {
      name: "specs",
      kind: "query",
      schema: {
        fields: [
          { name: "sku", ty: "text" },
          { name: "leading", ty: "float" },
        ],
      },
      rowCount: 1,
      revision: "1",
      writable: true,
    };
    const ROWS = [{ sku: "T-1", leading: 104 }];
    const bound: DataBindingInfo[] = [];
    const backend = createDataRegistry();
    const scope = createEditorScope();
    setDataDoorSource(scope, backend);
    const service: DataService = {
      tables: () => [SPECS],
      records: async () => ({ schema: SPECS.schema, columns: [], rowCount: 0 }),
      async evaluate(_query, expr, record) {
        const row = ROWS[record] as Record<string, unknown> | undefined;
        const m = /^\[?(\w+)\]?$/.exec(expr);
        if (!m || !row || !(m[1]! in row))
          return { display: "", value: null, error: "not understood" };
        return { display: String(row[m[1]!]), value: row[m[1]!] };
      },
      async bind(spec) {
        const b = { ...spec, id: `b${bound.length + 1}` };
        bound.push(b);
        door?.changed({ table: "specs", revision: String(bound.length + 1) });
        return b;
      },
      bindings: async () => bound,
    };
    let door: ReturnType<typeof backend.serve> | null = null;
    act(() => {
      door = backend.serve("media.paged.data", service);
    });
    // A Leading field elsewhere (the Character panel's), beside All
    // properties.
    function Both() {
      return (
        <>
          <div data-testid="elsewhere">
            <PropertyField
              path="characterLeading"
              scope="content"
              label="Leading"
            />
          </div>
          <InspectorPanel />
        </>
      );
    }
    const h = await mountPanel(Both, {
      id: "paged.inspector",
      document: featureTitleDocument(),
      scope,
    });
    const shown = h.spyCommand(ALL_PROPERTIES_COMMAND);
    await h.selectText(
      FEATURE.headlineStory,
      FEATURE.headlineContentStart,
      FEATURE.headlineContentStart + FEATURE.headline.length,
    );
    await h.settle();
    const menuOn = async (el: HTMLElement) => {
      await h.act(() => {
        el.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: 10,
            clientY: 10,
          }),
        );
      });
    };
    const focusedRow = () => document.activeElement?.closest("[data-property]");

    // All properties from the field elsewhere lands on Leading.
    await menuOn(
      h.root.querySelector<HTMLElement>(
        '[data-testid="elsewhere"] [data-property-field="characterLeading"]',
      )!,
    );
    await h.click(
      document.querySelector<HTMLElement>('[data-menu-item="all-properties"]')!,
    );
    await h.settle();
    expect(shown).toHaveLength(1);
    expect(focusedRow()?.getAttribute("data-property")).toBe(
      "characterLeading",
    );
    expect(focusedRow()?.getAttribute("data-property-scope")).toBe("content");
    expect(focusedRow()?.getAttribute("aria-current")).toBe("true");

    // Bind it to the record's leading from its own menu there.
    await menuOn(
      h.root.querySelector<HTMLElement>(
        '[data-inspector-text] [data-property-field="characterLeading"]',
      )!,
    );
    expect(
      document.querySelector('[data-menu-item="all-properties"]'),
    ).toBeNull();
    await h.click(
      document.querySelector<HTMLElement>('[data-menu-item="bind-to-data"]')!,
    );
    await h.settle();
    await waitFor(() =>
      expect(
        document
          .querySelector("[data-bind-popover]")
          ?.getAttribute("data-bind-path"),
      ).toBe("characterLeading"),
    );
    await h.click(
      document.querySelector<HTMLElement>("[data-bind-field='leading']")!,
    );
    await h.click(document.querySelector<HTMLElement>("[data-bind-confirm]")!);
    await h.settle();
    await h.act(() => new Promise((r) => setTimeout(r, 0)));
    await h.settle();
    expect(bound).toHaveLength(1);
    expect(bound[0]!.path).toBe("characterLeading");
    // A lasting target: the headline's label, not its offsets.
    expect(bound[0]!.target).toMatch(/^storyRange\[label\.x-paged:oid\*=/);
    expect(focusedRow()?.getAttribute("data-property")).toBe(
      "characterLeading",
    );
    expect(
      h.root.querySelector('[data-inspector-source="characterLeading"]')!
        .textContent,
    ).toBe("Bound to specs · leading");
    expect(
      h.root.querySelector('[data-inspector-resolved="characterLeading"]')!
        .textContent,
    ).toBe("104 at record 1");

    // Text typed before the headline: the binding still finds it.
    const start = FEATURE.headlineStart;
    await h.mutate({
      op: "insertText",
      args: { storyId: FEATURE.headlineStory, offset: 0, text: "Now " },
    } as never);
    expect(await h.objects.model.objects.query(bound[0]!.target!)).toEqual([
      `storyRange:${FEATURE.headlineStory}@${start + 4}..${start + 4 + FEATURE.headline.length}`,
    ]);
  });

  test("no data door: the Bindings tab says no data is connected", async () => {
    covers("panel:paged.inspector");
    const h = await mount();
    await h.select([h.scene.rect]);
    await h.click(
      h.root.querySelector<HTMLElement>('[data-inspector-tab="bindings"]')!,
    );
    expect(
      h.root
        .querySelector("[data-inspector-bindings]")!
        .getAttribute("data-inspector-bindings"),
    ).toBe("none");
  });
});
