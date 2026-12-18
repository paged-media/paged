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
    // Cells selected as cells (no caret) are their own context (09.22),
    // ahead of the table's frame.
    const cells = resolveBarContexts(state({ elements: 1, cell: true }));
    expect(cells.contexts).toEqual([BAR_CONTEXT.cellRange]);
    expect(cells.selectionCount).toBe(0);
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
