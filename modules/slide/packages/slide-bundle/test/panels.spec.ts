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

// ADR 323 — the slide panels declare PROPERTY ROWS (fields, not widgets):
// every row validates against its kind's manifest schema, every
// SLIDE_PANEL_FIELDS path is a property row, the manifest declares the
// panels, and — headless, real engine + real slide wasm — the address a
// row names resolves the way the host's PropertyField resolves it
// (`<selected item> > kind`), a set lands through host.objects and undoes
// in ONE step.

import { ICONS_PANEL_ID } from "../src/icons";
import { CUSTOM_SHOWS_PANEL } from "../src/output/commands";
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  createHeadlessHost,
  propertyRowsOf,
  validatePanelSchema,
  type HeadlessHost,
} from "@paged-media/plugin-sdk";
import type {
  ElementId,
  ObjectValue,
  PropertySchema,
} from "@paged-media/plugin-api";

import manifest from "../manifest.json";
import slideBundle from "../src/index";
import { SLIDES_PANEL_ID } from "../src/activate";
import { ANIMATIONS_PANEL_ID } from "../src/anim/pane";
import { SHAPES_PANEL_ID } from "../src/shapes";
import {
  IMPORT_PPTX_COMMAND,
  DECK_SCHEMA,
  LAYOUT_SCHEMA,
  PLACEHOLDER_SCHEMA,
  SLIDE_SCHEMA,
} from "../src/object-model";
import { SLIDE_PANEL_FIELDS } from "../src/panel-fields";
import { SLIDE_BIND, publishSlidePanelBindings } from "../src/panel-bindings";
import { slidePanels } from "../src/panels";
import { SMARTART_PANEL_ID } from "../src/smartart";
import { DESIGN_PANEL_ID } from "../src/design";
import { fileURLToPath } from "node:url";

// The engine is this package's own @paged-media/canvas-wasm devDependency.
// Without an anchor the headless harness resolves it from plugin-sdk's
// install location, which in the root Bun workspace is whichever version the
// store hoists, not the one this package pins.
const ENGINE_ANCHOR = fileURLToPath(new URL(".", import.meta.url));

const P = "plugin:media.paged.slide";
const FIXTURE = new URL(
  "../../../slide-conformance/fixtures/placeholders.pptx",
  import.meta.url,
);
const byKind: Record<string, readonly PropertySchema[]> = {
  [`${P}/slide`]: SLIDE_SCHEMA as readonly PropertySchema[],
  [`${P}/placeholder`]: PLACEHOLDER_SCHEMA as readonly PropertySchema[],
  [`${P}/deck`]: DECK_SCHEMA as readonly PropertySchema[],
  [`${P}/layout`]: LAYOUT_SCHEMA as readonly PropertySchema[],
};
const v = (x: ObjectValue): unknown => (x.kind === "value" ? x.value : x);

describe("[plugin-slide.object-model] slide panels are property rows", () => {
  it("every panel validates against the manifest schemas", () => {
    for (const schema of slidePanels()) {
      expect(
        validatePanelSchema(schema, {
          pluginId: manifest.id,
          schemaOf: (k) => byKind[k],
        }),
        schema.id,
      ).toEqual([]);
    }
  });

  it("every SLIDE_PANEL_FIELDS path is a property row of its panel, in order", () => {
    for (const list of SLIDE_PANEL_FIELDS) {
      const schema = slidePanels().find((s) => s.id === list.panel)!;
      const rows = propertyRowsOf(schema).map((r) => r.field);
      expect(rows.map((r) => r.path)).toEqual([...list.fields]);
      for (const r of rows) expect(r.kind).toBe(list.kind);
    }
  });

  it("without a target each panel says what to do, one sentence at a time", async () => {
    const deck = `${P}/deck/d`;
    const said = async (query: (s: string) => string[], ids: unknown[]) => {
      const values = new Map<string, unknown>();
      const none = { dispose() {} };
      const sub = publishSlidePanelBindings(
        {
          objects: {
            query: async (s: string) => query(s),
            get: async () => ({ kind: "absent" }),
            onDidChange: () => none,
          },
          bindings: {
            publish: (n: string, x: unknown) => values.set(n, x),
            delete: (n: string) => values.delete(n),
          },
          selection: { get: () => ids, onDidChange: () => none },
          document: { onDidOpen: () => none, onDidChange: () => none },
          supports: () => false,
        } as never,
        { run: async () => ({ masters: [] }) as never },
      );
      for (let i = 0; i < 50 && !values.has(SLIDE_BIND.noPlaceholder); i++)
        await new Promise((r) => setTimeout(r, 1));
      sub.dispose();
      return [
        values.get(SLIDE_BIND.noDeck),
        values.get(SLIDE_BIND.noSlide),
        values.get(SLIDE_BIND.noPlaceholder),
      ];
    };
    expect(await said(() => [], [])).toEqual([true, false, false]);
    expect(await said((s) => (s === `${P}/deck` ? [deck] : []), [])).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("shows the slide on screen and the caret's placeholder with nothing selected", async () => {
    const slide = `${P}/slide/p2`;
    const title = `${P}/placeholder/t`;
    const body = `${P}/placeholder/b`;
    const facts: Record<string, unknown> = {
      [`${slide}.index`]: 2,
      [`${title}.target`]: "textFrame:u1",
      [`${title}.type`]: "title",
      [`${body}.target`]: "textFrame:u2",
      [`${body}.type`]: "body",
    };
    const stories: Record<string, string> = { u1: "s1", u2: "s2" };
    const values = new Map<string, unknown>();
    const none = { dispose() {} };
    let page = "p2";
    let story: string | null = null;
    let caretMoved = () => {};
    let pageChanged = () => {};
    let reads = 0;
    // The master the layouts are based on is no choice.
    const masters = [
      { id: "M1", pageId: "pM1", name: "Slide Master", kind: "master" },
      { id: "m2", pageId: "pm2", name: "Title Slide", kind: "layout" },
    ];
    const model = { run: async () => ({ masters }) };
    let drawn = () => {};
    let picture: string | null = null;
    const pictures = {
      thumbnail: (page: string) => (page === "pm2" ? picture : null),
      subscribe(listener: () => void) {
        drawn = listener;
        return () => {};
      },
    };
    const sub = publishSlidePanelBindings(
      {
        supports: (f: string) =>
          ["viewport.pages@1", "text.selection@1"].includes(f),
        objects: {
          query: async (s: string) => {
            if (s === `${P}/deck`) reads++;
            if (s === `${P}/deck`) return [`${P}/deck/d`];
            return s === `${slide} > ${P}/placeholder` ? [title, body] : [];
          },
          get: async (a: string, path: string) => {
            const value = facts[`${a}.${path}`];
            return value === undefined
              ? { kind: "absent" }
              : { kind: "value", value };
          },
          onDidChange: () => none,
        },
        bindings: {
          publish: (n: string, x: unknown) => values.set(n, x),
          delete: (n: string) => values.delete(n),
        },
        selection: { get: () => [], onDidChange: () => none },
        viewport: {
          activePage: () => page,
          onDidChangeActivePage(f: () => void) {
            pageChanged = f;
            return none;
          },
        },
        text: {
          selection: () => story && { storyId: story, start: 0, end: 0 },
          onDidChangeSelection(f: () => void) {
            caretMoved = f;
            return none;
          },
        },
        document: {
          onDidOpen: () => none,
          elementGeometry: async ([id]: ElementId[]) => [
            { storyId: stories[String(id!.id)] },
          ],
        },
      } as never,
      model as never,
      pictures,
    );
    const settle = () => new Promise((r) => setTimeout(r, 10));
    const said = () => [
      values.get(SLIDE_BIND.slide),
      values.get(SLIDE_BIND.placeholder),
      values.get(SLIDE_BIND.noPlaceholder),
    ];
    await settle();
    expect(said()).toEqual([slide, undefined, true]);
    const title2 = { value: `${P}/layout/m2`, label: "Title Slide" };
    expect(values.get(SLIDE_BIND.layouts)).toEqual([title2]);
    picture = "blob:2";
    drawn();
    expect(values.get(SLIDE_BIND.layouts)).toEqual([
      { ...title2, image: "blob:2" },
    ]);
    story = "s2";
    caretMoved();
    await settle();
    expect(said()).toEqual([slide, body, false]);
    const before = reads;
    caretMoved();
    await settle();
    expect(reads).toBe(before);
    // Another page: one that is no slide.
    page = "p9";
    story = null;
    pageChanged();
    await settle();
    expect(said()).toEqual([undefined, undefined, true]);
    sub.dispose();
  });

  it("every panel holds the sentence for a missing deck", () => {
    for (const schema of slidePanels())
      expect(
        schema.sections.some(
          (s) =>
            (s.visible as { bind?: string } | undefined)?.bind ===
            SLIDE_BIND.noDeck,
        ),
        schema.id,
      ).toBe(true);
  });

  it("covers EVERY writable row of every kind (read-only and derived rows are readouts)", () => {
    const declared = new Set(
      SLIDE_PANEL_FIELDS.flatMap((l) => l.fields.map((f) => `${l.kind}.${f}`)),
    );
    const writable = Object.entries(byKind).flatMap(([kind, rows]) =>
      rows
        .filter((r) => (r.access ?? "readWrite") === "readWrite")
        .map((r) => `${kind}.${r.path}`),
    );
    expect(writable.length).toBeGreaterThan(0);
    // The slide's place is set by its own command row, Move to position.
    expect(writable.filter((w) => !declared.has(w))).toEqual([
      "plugin:media.paged.slide/slide.index",
    ]);
  });

  it("the manifest declares every panel", () => {
    // The schema panels and the Slides sorter (the Notes panel shares the
    // notes schema panel's id; comments are the host's panel).
    expect([...manifest.contributes.panels].sort()).toEqual(
      [
        ...slidePanels().map((s) => s.id),
        SLIDES_PANEL_ID,
        SHAPES_PANEL_ID,
        ICONS_PANEL_ID,
        ANIMATIONS_PANEL_ID,
        CUSTOM_SHOWS_PANEL,
        SMARTART_PANEL_ID,
        DESIGN_PANEL_ID,
      ].sort(),
    );
  });
});

describe("[plugin-slide.object-model] property rows, headless", () => {
  let h: HeadlessHost;
  beforeEach(async () => {
    h = await createHeadlessHost({ resolveFrom: ENGINE_ANCHOR });
    h.loadBundle(slideBundle);
    const bytes = new Uint8Array(readFileSync(FIXTURE));
    await h.objects.invoke(IMPORT_PPTX_COMMAND, {
      bytes,
      name: "placeholders.pptx",
    });
  }, 60_000);
  afterEach(() => h.dispose());

  it("activate contributes the five schema panels", () => {
    expect(
      h
        .schemaPanelsContributed()
        .map((c) => c.id)
        .sort(),
    ).toEqual(
      slidePanels()
        .map((s) => s.id)
        .sort(),
    );
  });

  it("a selected placeholder frame resolves its slide and itself; a slide set is ONE undo step", async () => {
    const [ph] = await h.objects.query(`${P}/placeholder`);
    expect(ph).toBeDefined();
    const item = (await h.objects.query(`frame:${ph!.split("/").pop()}`))[0]!;
    // "selection" + kind: what the host's PropertyField queries.
    expect(await h.objects.query(`${item} > ${P}/placeholder`)).toEqual([ph]);
    const [slide] = await h.objects.query(`${item} > ${P}/slide`);
    expect(slide).toMatch(new RegExp(`^${P}/slide/`));
    const before = v(await h.objects.get(slide!, "transitionKind"));
    const next = before === "fade" ? "push" : "fade";
    expect(await h.objects.set(slide!, "transitionKind", next)).toMatchObject({
      applied: true,
      undoSteps: 1,
    });
    expect(v(await h.objects.get(slide!, "transitionKind"))).toBe(next);
    await h.host.document.undo();
    expect(v(await h.objects.get(slide!, "transitionKind"))).toBe(before);
  });

  it("the deck selector names the one deck", async () => {
    expect(await h.objects.query(`${P}/deck`)).toHaveLength(1);
  });
});
