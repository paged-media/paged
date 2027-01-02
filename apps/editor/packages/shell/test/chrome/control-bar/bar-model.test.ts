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

// The control bar's pure parts (editor ADR 1254): which contexts the
// editor's state is in, the group views the bar draws (pins, the legacy
// adapter, an offered group, the user's order) and the stored
// arrangement.

import { describe, expect, test } from "bun:test";
import { createStrings } from "@paged-media/strings";
import type {
  ControlBarGroupContribution,
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";

import {
  BAR_CONTEXT,
  modeContext,
  resolveBarContexts,
  toolContext,
  type BarContextInput,
} from "../../../src/chrome/control-bar/contexts";
import { contextName } from "../../../src/chrome/control-bar/context-name";
import {
  adaptLegacyGroup,
  applicableControls,
  barGroupViews,
  type BarOffer,
} from "../../../src/chrome/control-bar/bar-entries";
import {
  moveEntry,
  offeredPrefs,
  parseBarArrangement,
  pinEntryId,
  propertyPinId,
} from "../../../src/chrome/control-bar/bar-arrangement";

const state = (over: Partial<BarContextInput> = {}): BarContextInput => ({
  documentOpen: true,
  loading: false,
  elements: 0,
  lockedElements: 0,
  text: false,
  cell: false,
  loaded: false,
  tool: null,
  editContext: null,
  ...over,
});

describe("resolveBarContexts", () => {
  test("no document, opening, nothing selected", () => {
    expect(resolveBarContexts(state({ documentOpen: false })).contexts).toEqual(
      [BAR_CONTEXT.empty],
    );
    expect(resolveBarContexts(state({ loading: true })).contexts).toEqual([
      BAR_CONTEXT.opening,
    ]);
    expect(resolveBarContexts(state()).primary).toBe(BAR_CONTEXT.document);
  });

  test("objects; all locked adds locked first; text and cell are not objects", () => {
    expect(resolveBarContexts(state({ elements: 2 })).contexts).toEqual([
      BAR_CONTEXT.object,
    ]);
    expect(
      resolveBarContexts(state({ elements: 2, lockedElements: 2 })).contexts,
    ).toEqual([BAR_CONTEXT.locked, BAR_CONTEXT.object]);
    expect(
      resolveBarContexts(state({ elements: 2, lockedElements: 1 })).contexts,
    ).toEqual([BAR_CONTEXT.object]);
    const text = resolveBarContexts(state({ elements: 1, text: true }));
    expect(text.contexts).toEqual([BAR_CONTEXT.text]);
    expect(text.selectionCount).toBe(0);
    expect(
      resolveBarContexts(state({ text: true, cell: true })).contexts,
    ).toEqual([BAR_CONTEXT.cell, BAR_CONTEXT.text]);
    // A template field being filled comes before the caret's own controls
    // (09.76, 09.16).
    expect(
      resolveBarContexts(state({ text: true, field: true, caret: true }))
        .contexts,
    ).toEqual([BAR_CONTEXT.text, BAR_CONTEXT.field, BAR_CONTEXT.caret]);
    // Cells selected as cells (no caret) are their own context (09.22),
    // ahead of the table's frame.
    const cells = resolveBarContexts(state({ elements: 1, cell: true }));
    expect(cells.contexts).toEqual([BAR_CONTEXT.cellRange]);
    expect(cells.selectionCount).toBe(0);
  });

  test("where the document is what a context edits, no object and no page is spoken of", () => {
    const at = (more: Partial<BarContextInput>) =>
      resolveBarContexts(
        state({ editContext: "picture", elements: 1, ...more }),
      ).contexts;
    expect(at({})).toContain(BAR_CONTEXT.object);
    expect(at({ stays: true })).toEqual(["picture"]);
    expect(at({ stays: true, tool: "x.tool.brush" })).toEqual([
      "picture",
      toolContext("x.tool.brush"),
    ]);
  });

  test("a tool in hand adds its context; the selection tools do not", () => {
    expect(
      resolveBarContexts(state({ tool: "paged.tool.freeTransform" })).contexts,
    ).toEqual([toolContext("paged.tool.freeTransform"), BAR_CONTEXT.document]);
    expect(
      resolveBarContexts(
        state({ tool: "paged.tool.freeTransform", elements: 1 }),
      ).contexts,
    ).toEqual([BAR_CONTEXT.object, toolContext("paged.tool.freeTransform")]);
    expect(
      resolveBarContexts(state({ tool: "paged.tool.select" })).contexts,
    ).toEqual([BAR_CONTEXT.document]);
  });

  test("something loaded for placing, and a module's edit context, come first", () => {
    expect(resolveBarContexts(state({ loaded: true })).primary).toBe(
      BAR_CONTEXT.loaded,
    );
    const image = resolveBarContexts(
      state({ editContext: "paged.image.edit", elements: 1 }),
    );
    expect(image.primary).toBe("paged.image.edit");
    expect(image.contexts).toContain(BAR_CONTEXT.object);
  });

  test("a workflow mode other than Design comes last, never first, and only over a document", () => {
    expect(
      resolveBarContexts(state({ mode: "design", elements: 1 })).contexts,
    ).toEqual([BAR_CONTEXT.object]);
    const content = resolveBarContexts(state({ mode: "content", text: true }));
    expect(content.contexts).toEqual([
      BAR_CONTEXT.text,
      modeContext("content"),
    ]);
    expect(content.primary).toBe(BAR_CONTEXT.text);
    expect(resolveBarContexts(state({ mode: "review" })).contexts).toEqual([
      BAR_CONTEXT.document,
      "paged.layout.mode:review",
    ]);
    expect(
      resolveBarContexts(state({ mode: "data", documentOpen: false })).contexts,
    ).toEqual([BAR_CONTEXT.empty]);
    // The workspace's context is named beside the primary, for its own
    // arrangement; Design names none.
    expect(content.mode).toBe(modeContext("content"));
    expect(resolveBarContexts(state({ mode: "design" })).mode).toBeNull();
  });

  test("inside a context with a strip through the older door, a caret adds no text context: the strip is the text bar", () => {
    const word = resolveBarContexts(
      state({ editContext: "doc.word", text: true, moduleStrip: true }),
    );
    expect(word.contexts).toEqual(["doc.word"]);
    expect(word.selectionCount).toBe(0);
    // A context without one keeps the host's text bar.
    expect(
      resolveBarContexts(state({ editContext: "slide.deck", text: true }))
        .contexts,
    ).toEqual(["slide.deck", BAR_CONTEXT.text]);
    // Outside an edit context the strip flag means nothing.
    expect(
      resolveBarContexts(state({ text: true, moduleStrip: true })).contexts,
    ).toEqual([BAR_CONTEXT.text]);
  });
});

const control = (
  id: string,
  group: string,
  contexts: readonly string[] = [BAR_CONTEXT.object],
): ControlContribution => ({
  id,
  label: id,
  contexts,
  group,
  type: "number",
  property: id,
});

const group = (
  id: string,
  order: number,
  rest: Partial<ControlGroupContribution> = {},
): ControlGroupContribution => ({
  id,
  label: id,
  contexts: [BAR_CONTEXT.object],
  order,
  ...rest,
});

const offer = (over: Partial<BarOffer> = {}): BarOffer => ({
  contexts: [BAR_CONTEXT.object],
  controls: [
    control("x", "transform"),
    control("y", "transform"),
    control("rotation", "angle"),
    control("fontSize", "size", [BAR_CONTEXT.text]),
  ],
  groups: [group("angle", 20), group("transform", 10)],
  legacy: [],
  prefs: { pins: [] },
  ...over,
});

describe("the name of a context", () => {
  const strings = createStrings();
  const name = (context: string) =>
    contextName(strings, context, {
      mode: (id) => (id === "design" ? "Design" : undefined),
      module: (type) => (type === "wordDocument" ? "Word document" : undefined),
    });
  test.each(Object.entries(BAR_CONTEXT))("%s has one", (_, context) => {
    expect(name(context)).not.toBe("");
    expect(name(context)).not.toContain("paged.");
  });
  test("a workspace and a module's context go by their titles", () => {
    expect(name(modeContext("design"))).toBe("Design workspace");
    expect(name("wordDocument")).toBe("Word document");
    expect(name(toolContext("paged.tool.pen"))).toBe("Tool");
    expect(name("gone")).toBe("Document");
  });
});

describe("the Type tool in hand", () => {
  const type = "paged.tool.type";
  test("says how it starts a text, and nothing while text is selected", () => {
    expect(resolveBarContexts(state({ tool: type })).contexts).toEqual([
      toolContext(type),
      BAR_CONTEXT.document,
    ]);
    expect(
      resolveBarContexts(state({ tool: type, text: true, caret: true }))
        .contexts,
    ).toEqual([BAR_CONTEXT.text, BAR_CONTEXT.caret]);
    expect(
      resolveBarContexts(
        state({
          tool: type,
          text: true,
          editContext: "word",
          moduleStrip: true,
        }),
      ).contexts,
    ).toEqual(["word"]);
  });
});

describe("an application whose document is pages in the engine", () => {
  test("has its module's controls, and none of a layout's pages and frames", () => {
    const bar = (over: Partial<BarContextInput>) =>
      resolveBarContexts(state({ ofKind: true, ...over })).contexts;
    const tool = "paged.tool.type";
    expect(bar({ editContext: "word", tool })).toEqual(["word"]);
    expect(bar({ editContext: "deck", elements: 1 })).toEqual([
      "deck",
      BAR_CONTEXT.object,
    ]);
    // Before its module's context is there.
    expect(bar({})).toEqual([BAR_CONTEXT.own]);
  });

  test("one draws in has the new objects' paint while nothing is selected", () => {
    const bar = (over: Partial<BarContextInput>) =>
      resolveBarContexts(
        state({
          ofKind: true,
          newObjects: true,
          editContext: "drawing",
          ...over,
        }),
      ).contexts;
    const tool = "paged.tool.rectangle";
    expect(bar({})).toEqual(["drawing", BAR_CONTEXT.newObjects]);
    expect(bar({ tool })).toEqual([
      "drawing",
      toolContext(tool),
      BAR_CONTEXT.newObjects,
    ]);
    expect(bar({ elements: 1 })).toEqual(["drawing", BAR_CONTEXT.object]);
    expect(bar({ text: true })).not.toContain(BAR_CONTEXT.newObjects);
  });
});

describe("an application's own document", () => {
  const input = { documentOpen: true, loading: false, elements: 0 };
  test("has its module's context as the whole bar, and nothing without one", () => {
    const bar = (editContext: string | null) =>
      resolveBarContexts({
        ...input,
        own: true,
        editContext,
      } as Parameters<typeof resolveBarContexts>[0]).contexts;
    expect(bar("sheet")).toEqual(["sheet"]);
    // Neither the page's controls nor those of an editor with nothing open.
    expect(bar(null)).toEqual([BAR_CONTEXT.own]);
  });
});

describe("barGroupViews", () => {
  test("the groups in the host's order, with the controls of the contexts only", () => {
    const views = barGroupViews(offer());
    expect(views.map((v) => v.id)).toEqual(["transform", "angle"]);
    expect(views[0]!.controls.map((c) => c.id)).toEqual(["x", "y"]);
    expect(applicableControls(offer()).map((c) => c.id)).not.toContain(
      "fontSize",
    );
  });

  test("a pin leaves its group and becomes an entry of its own; the user's order decides", () => {
    const pinned = barGroupViews(offer({ prefs: { pins: ["rotation"] } }));
    expect(pinned.map((v) => v.id)).toEqual([
      "transform",
      pinEntryId("rotation"),
    ]);
    expect(pinned.find((v) => v.id === pinEntryId("rotation"))!.pinned).toBe(
      true,
    );
    const ordered = barGroupViews(
      offer({
        prefs: {
          pins: ["rotation"],
          order: [pinEntryId("rotation"), "transform"],
        },
      }),
    );
    expect(ordered.map((v) => v.id)).toEqual([
      pinEntryId("rotation"),
      "transform",
    ]);
  });

  test("a path pinned from search with no control is drawn as its field, named as pinned", () => {
    const id = propertyPinId("characterSkew");
    const views = barGroupViews(
      offer({
        prefs: { pins: [id], notes: { [id]: { label: "Skew" } } },
      }),
    );
    const pin = views.find((v) => v.id === pinEntryId(id))!;
    expect(pin.label).toBe("Skew");
    expect(pin.controls[0]).toMatchObject({
      id,
      property: "characterSkew",
      group: id,
    });
    // A pin of an unknown control id stays off the bar.
    expect(
      barGroupViews(offer({ prefs: { pins: ["gone"] } })).map((v) => v.id),
    ).toEqual(["transform", "angle"]);
  });

  test("the workspace's groups and pins keep their own order, within the places the host's order gives them", () => {
    const MODE = modeContext("content");
    const both = offer({
      contexts: [BAR_CONTEXT.object, MODE],
      controls: [
        control("x", "transform"),
        control("rotation", "angle"),
        control("story", "story", [MODE]),
        control("find", "find", [MODE]),
        control("styles", "styles", [MODE]),
      ],
      groups: [
        group("story", 1, { contexts: [MODE] }),
        group("transform", 10),
        group("angle", 20),
        group("find", 30, { contexts: [MODE] }),
        group("styles", 40, { contexts: [MODE] }),
      ],
    });
    const host = barGroupViews(both);
    expect(host.map((v) => v.id)).toEqual([
      "story",
      "transform",
      "angle",
      "find",
      "styles",
    ]);
    // Nothing kept in the workspace's arrangement until one is offered.
    expect(host.every((v) => v.keptIn === undefined)).toBe(true);
    const arranged = barGroupViews({
      ...both,
      prefs: { pins: [], order: ["angle", "transform"] },
      secondary: {
        context: MODE,
        prefs: { pins: ["rotation"], order: ["styles", "find", "story"] },
      },
    });
    // The workspace's three take its order in their own places; the
    // object's two take the primary's in theirs; the workspace's pin of a
    // control that does not apply in it stays off.
    expect(arranged.map((v) => v.id)).toEqual([
      "styles",
      "angle",
      "transform",
      "find",
      "story",
    ]);
    expect(arranged.filter((v) => v.keptIn === MODE).map((v) => v.id)).toEqual([
      "styles",
      "find",
      "story",
    ]);
    // A pin of the workspace's own control is an entry kept in it.
    const pinned = barGroupViews({
      ...both,
      controls: [...both.controls, control("count", "find", [MODE])],
      secondary: { context: MODE, prefs: { pins: ["count"] } },
    });
    const pin = pinned.find((v) => v.id === pinEntryId("count"))!;
    expect(pin.keptIn).toBe(MODE);
    expect(pin.pinned).toBe(true);
  });

  test("a legacy controlBarGroup is one custom control in a group of its own", () => {
    const legacy: ControlBarGroupContribution = {
      id: "paged.image.strip",
      title: "Image",
      scope: { editContext: "paged.image.edit" },
      order: 5,
      priority: 80,
      render: () => null,
    };
    const { group: g, control: c } = adaptLegacyGroup(legacy);
    expect(g).toMatchObject({
      id: "paged.image.strip",
      label: "Image",
      contexts: ["paged.image.edit"],
      order: 5,
      priority: 80,
    });
    expect(c).toMatchObject({
      id: "legacy:paged.image.strip",
      group: "paged.image.strip",
      type: "custom",
    });
    const views = barGroupViews(
      offer({ contexts: ["paged.image.edit"], legacy: [legacy] }),
    );
    expect(views.map((v) => v.id)).toEqual(["paged.image.strip"]);
  });

  test("an adapted group keeps its component while the bar is computed anew", () => {
    // A new one would mount the group again between a press and its release.
    const legacy: ControlBarGroupContribution = {
      id: "paged.doc.home",
      title: "Home",
      scope: { editContext: "paged.doc.edit" },
      render: () => null,
    };
    const first = adaptLegacyGroup(legacy).control.render;
    expect(first).toBeDefined();
    expect(adaptLegacyGroup({ ...legacy }).control.render).toBe(first!);
    const other = { ...legacy, render: () => null };
    expect(adaptLegacyGroup(other).control.render).not.toBe(first!);
  });
});

describe("the stored arrangement", () => {
  test("parseBarArrangement keeps what it can; a malformed entry is dropped", () => {
    expect(parseBarArrangement(null)).toEqual({});
    expect(parseBarArrangement([1, 2])).toEqual({});
    expect(
      parseBarArrangement({
        [BAR_CONTEXT.text]: { pins: ["a"], order: ["pin:a", "g"] },
        [BAR_CONTEXT.object]: { pins: "nope" },
        broken: 3,
      }),
    ).toEqual({
      [BAR_CONTEXT.text]: { pins: ["a"], order: ["pin:a", "g"] },
      [BAR_CONTEXT.object]: { pins: [] },
    });
  });

  test("a pin's note (label, features) is kept; a malformed note is dropped", () => {
    expect(
      parseBarArrangement({
        [BAR_CONTEXT.text]: {
          pins: ["property:characterSkew"],
          notes: {
            "property:characterSkew": {
              label: "Skew",
              features: ["panel:paged.properties"],
            },
            broken: 4,
          },
        },
      }),
    ).toEqual({
      [BAR_CONTEXT.text]: {
        pins: ["property:characterSkew"],
        notes: {
          "property:characterSkew": {
            label: "Skew",
            features: ["panel:paged.properties"],
          },
        },
      },
    });
  });

  test("offeredPrefs leaves out the pins whose features the editor forbids, and their order entries", () => {
    const prefs = {
      pins: ["a", "b"],
      order: [pinEntryId("a"), "g", pinEntryId("b")],
      notes: { b: { features: ["panel:paged.properties" as const] } },
    };
    const none = { isEnabled: () => false };
    const all = { isEnabled: () => true };
    expect(offeredPrefs(prefs, all)).toBe(prefs);
    expect(offeredPrefs(prefs, none)).toEqual({
      pins: ["a"],
      order: [pinEntryId("a"), "g"],
      notes: prefs.notes,
    });
  });

  test("moveEntry moves one step and stops at the ends", () => {
    expect(moveEntry(["a", "b", "c"], "c", -1)).toEqual(["a", "c", "b"]);
    expect(moveEntry(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moveEntry(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(moveEntry(["a", "b"], "z", 1)).toEqual(["a", "b"]);
  });
});
