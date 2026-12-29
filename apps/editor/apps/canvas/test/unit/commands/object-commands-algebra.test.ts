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

// `paged.object.*` — the pure half, tested in the open: the scene tree
// reads (`zSlots`, `parentGroupOf`, `groupMembersOf`), the clipping plans,
// what a verb sends, and the guards. These need no browser:
// `commands/object/` imports only TYPES. What an operation does to a
// document is the engine's (ADR 1528): `paged-canvas`'s `item_sets` tests
// and `tests/headless/commands-object.test.ts` over the real wasm.

import { routeAddress } from "@paged-media/shell";
import { describe, expect, test } from "bun:test";

import type {
  ElementId,
  ElementProperties,
  SceneTreeNode,
} from "@paged-media/client";

import {
  arrangeSelection,
  buildObjectCommands,
  canClipBy,
  clipPlan,
  editClippingContents,
  makeClippingMask,
  OBJECT_KEYBINDINGS,
  OBJECT_MENU_ITEMS,
  PAGED_OBJECT_EDIT_CLIPPING_CONTENTS,
  PAGED_OBJECT_MAKE_CLIPPING_MASK,
  PAGED_OBJECT_RELEASE_CLIPPING_MASK,
  releaseClippingMask,
  releasePlan,
  type ObjectCommandHandlers,
  type PageItemId,
  deleteKeyApplies,
  deleteSelection,
  elementKey,
  groupMembersOf,
  groupSelection,
  nudgeDelta,
  nudgeKeyApplies,
  nudgeSelection,
  objectVerbApplies,
  parentGroupOf,
  ungroupSelection,
  zSlots,
  type ArrangeTarget,
  type ObjectCommandDeps,
} from "../../../src/commands/object";
import { targetOwnsKey } from "../../../../../packages/shell/src/registries/keybinding";

const rect = (id: string): ElementId => ({ kind: "rectangle", id });

const leaf = (id: string): SceneTreeNode => ({
  id: rect(id),
  kind: "Rectangle",
  label: id,
});

const group = (id: string, children: SceneTreeNode[]): SceneTreeNode => ({
  id: { kind: "group", id },
  kind: "Group",
  label: id,
  children,
});

/** A one-spread, one-page tree over `ids` in paint order. */
const spreadOf = (children: SceneTreeNode[]): SceneTreeNode[] => [
  {
    kind: "Spread",
    label: "spread",
    children: [{ kind: "Page", label: "page", children }],
  },
];

describe("paged.object — the stacking read", () => {
  test("AC-OBJ-PURE-1 — zSlots reads the engine's stacking model off the tree @feat:layers.z-ordering @level:happy", () => {
    const roots = spreadOf([
      leaf("a"),
      group("g", [leaf("x"), leaf("y")]),
      leaf("b"),
    ]);
    const slots = zSlots(roots);

    // Index 0 is BACKMOST, matching `ZOrderTarget::Back => 0`.
    expect(slots.get("rectangle:a")?.siblingIndex).toBe(0);
    expect(slots.get("group:g")?.siblingIndex).toBe(1);
    expect(slots.get("rectangle:b")?.siblingIndex).toBe(2);
    // Top-level items share the SPREAD's list; a group's members are
    // their own list, which is why a reorder cannot leave the group.
    expect(slots.get("rectangle:a")?.bucket).toBe("spread:0");
    expect(slots.get("group:g")?.bucket).toBe("spread:0");
    expect(slots.get("rectangle:x")?.bucket).toBe("group:g");
    expect(slots.get("rectangle:y")?.bucket).toBe("group:g");
    expect(slots.get("rectangle:x")?.siblingIndex).toBe(0);
    expect(slots.get("rectangle:y")?.siblingIndex).toBe(1);
  });

  test("AC-OBJ-PURE-2 — two pages of ONE spread share one stacking list @feat:layers.z-ordering @level:edge", () => {
    // The tree nests Spread → Page → items, but the engine's top-level
    // list is `Spread::frames_in_order`. A selection spanning both
    // pages is ONE sibling list, so the plan must order it as one.
    const roots: SceneTreeNode[] = [
      {
        kind: "Spread",
        label: "spread",
        children: [
          { kind: "Page", label: "left", children: [leaf("a"), leaf("b")] },
          { kind: "Page", label: "right", children: [leaf("c"), leaf("d")] },
        ],
      },
    ];
    const slots = zSlots(roots);
    expect([...slots.values()].map((s) => s.bucket)).toEqual([
      "spread:0",
      "spread:0",
      "spread:0",
      "spread:0",
    ]);
    expect(slots.get("rectangle:c")?.siblingIndex).toBe(2);
    expect(slots.get("rectangle:d")?.siblingIndex).toBe(3);
  });
});

describe("paged.object — the parentage + membership reads", () => {
  const roots = spreadOf([
    group("gOuter", [group("gInner", [leaf("deep")]), leaf("shallow")]),
    leaf("free"),
  ]);

  test("AC-OBJ-PURE-9 — parentGroupOf resolves the NEAREST group ancestor @feat:frames-paths.groups @feat:editor-tools.select.group-descent @level:happy", () => {
    expect(parentGroupOf(roots, rect("deep"))).toEqual({
      kind: "group",
      id: "gInner",
    });
    expect(parentGroupOf(roots, rect("shallow"))).toEqual({
      kind: "group",
      id: "gOuter",
    });
    // Cycling: the inner group's own parent is the outer group.
    expect(parentGroupOf(roots, { kind: "group", id: "gInner" })).toEqual({
      kind: "group",
      id: "gOuter",
    });
    // Top level (or unknown) → null, which the command reads as an
    // honest no-op.
    expect(parentGroupOf(roots, rect("free"))).toBeNull();
    expect(parentGroupOf(roots, { kind: "group", id: "gOuter" })).toBeNull();
    expect(parentGroupOf(roots, rect("ghost"))).toBeNull();
  });

  test("AC-OBJ-PURE-10 — groupMembersOf returns DIRECT children, not leaves @feat:frames-paths.groups @level:happy", () => {
    // `requestGroupLeaves` would flatten `gInner` away; Ungroup must
    // re-select the nested group itself.
    expect(groupMembersOf(roots, "gOuter")).toEqual([
      { kind: "group", id: "gInner" },
      rect("shallow"),
    ]);
    expect(groupMembersOf(roots, "gInner")).toEqual([rect("deep")]);
    expect(groupMembersOf(roots, "nope")).toEqual([]);
  });
});

// ── ADR 024 — the verbs must not reach the document from inside a
//    plugin edit context ────────────────────────────────────────────
//
// THE DEFECT THIS PINS. These seven arrange and group PAGE ITEMS. They
// read the host element selection — which, inside an edit context, IS
// the frame the user entered (the shell selects the scope root on
// entry). So editing a raster image or a spreadsheet and picking
// `Object ▸ Send to back` silently reordered THE FRAME in the
// document, and `Ungroup` on a group-backed plugin object destroyed
// its structure. Live, undimmed, and silent either way.
//
// The assertion that matters is `mutate` NOT being called. A test that
// only checked the report would pass while the mutation still landed.

interface Recorded {
  mutations: number;
  reports: Array<{ severity: string; message: string }>;
}

function depsWith(
  context: { type: string } | null,
  selection: ElementId[] = [rect("a"), rect("b")],
): {
  deps: ObjectCommandDeps;
  rec: Recorded;
} {
  const rec: Recorded = { mutations: 0, reports: [] };
  const deps: ObjectCommandDeps = {
    client: {
      mutate: async () => {
        rec.mutations += 1;
        return {
          kind: "mutationApplied",
          payload: { createdId: null, pageIds: [] },
        } as never;
      },
      // Two FREE rectangles beside the group, so a clipping mask has a
      // selection it can make (grouped items are refused before the wire).
      // `d` holds `n` pasted in (the tree lists it, engine ADR 1010),
      // giving Release something to release.
      sceneTree: async () => [
        group("g1", [leaf("a"), leaf("b")]),
        leaf("c"),
        { ...leaf("d"), children: [leaf("n")] },
      ],
      setElementSelection: async (ids: unknown[]) => ids,
      // Every id answers with an un-transformed frame, so a nudge has a
      // transform to write back (an empty answer is its own refusal).
      elementGeometry: async (ids: ElementId[]) =>
        ids.map((id) => ({
          id,
          bounds: [0, 0, 10, 10],
          itemTransform: null,
          hasImage: false,
        })),
      layers: async () => [],
      elementProperties: async () => null,
      undo: async () => ({ kind: "undoApplied", payload: {} }) as never,
    } as unknown as ObjectCommandDeps["client"],
    getSelection: () => selection,
    setSelection: async () => {},
    refreshSelectionGeometry: async () => {},
    report: (severity, message) => rec.reports.push({ severity, message }),
    activeEditContext: () => context,
  };
  return { deps, rec };
}

/** Each verb with a selection it would actually act on — ungroup needs
 *  a GROUP selected, so a shared selection would make its control case
 *  pass for the wrong reason (nothing to ungroup, hence no mutation). */
const VERBS: Array<
  [string, (d: ObjectCommandDeps) => Promise<void>, ElementId[]]
> = [
  [
    "arrange",
    (d) => arrangeSelection(d, "front" as ArrangeTarget),
    [rect("a"), rect("b")],
  ],
  ["group", groupSelection, [rect("a"), rect("b")]],
  ["ungroup", ungroupSelection, [{ kind: "group", id: "g1" }]],
  ["delete", deleteSelection, [{ kind: "group", id: "g1" }]],
  ["nudge", (d) => nudgeSelection(d, "right", false), [rect("a")]],
  ["make clipping mask", makeClippingMask, [rect("c"), rect("d")]],
  ["release clipping mask", releaseClippingMask, [rect("d")]],
];

describe("paged.object — the edit-context guard", () => {
  test("AC-OBJ-CTX-1 — at the document root the verbs reach the engine @feat:editor-tools.select.group-descent @level:happy", async () => {
    // The CONTROL. Without it the guard tests below would pass just as
    // well against a function that never mutates at all.
    for (const [name, run, sel] of VERBS) {
      const { deps, rec } = depsWith(null, sel);
      await run(deps);
      expect(rec.mutations, `${name} reached the engine`).toBeGreaterThan(0);
    }
  });

  test("AC-OBJ-CTX-2 — inside a context NOTHING reaches the engine @feat:editor-tools.select.group-descent @level:edge", async () => {
    for (const [name, run, sel] of VERBS) {
      const { deps, rec } = depsWith({ type: "rasterImage" }, sel);
      await run(deps);
      expect(rec.mutations, `${name} sent no mutation`).toBe(0);
    }
  });

  test("AC-OBJ-CTX-3 — and the user is TOLD, naming the context @level:edge", async () => {
    // Silence is what made the original defect invisible. The command
    // was reachable — a shortcut has no menu to grey — so the user
    // pressed something and is owed an answer.
    const { deps, rec } = depsWith({ type: "sheet" });
    await ungroupSelection(deps);
    expect(rec.reports).toHaveLength(1);
    expect(rec.reports[0]!.message).toContain("sheet");
    expect(rec.reports[0]!.message).toContain("Esc");
  });
});

const g = (id: string): ElementId => ({ kind: "group", id });

// ── Delete ───────────────────────────────────────────────────────────

describe("paged.object — delete, against a recorded client", () => {
  const cell: ElementId = {
    kind: "tableCell",
    id: { story_id: "s", table_id: "t", row: 0, col: 0 },
  };

  test("AC-OBJ-PURE-17 — a delete is ONE operation on the page items selected, and leaves the selection empty @feat:frames-paths.frame.delete @feat:frames-paths.groups @feat:round-tripping.undo-redo @level:happy", async () => {
    const sent: unknown[] = [];
    const reports: unknown[] = [];
    const selections: ElementId[][] = [];
    const deps = {
      client: {
        mutate: async (m: unknown) => {
          sent.push(m);
          return { kind: "mutationApplied", payload: {} };
        },
      },
      getSelection: () => [rect("x"), g("g1"), cell],
      setSelection: async (ids: ElementId[]) => {
        selections.push(ids);
      },
      report: (...r: unknown[]) => reports.push(r),
      activeEditContext: () => null,
    } as unknown as ObjectCommandDeps;
    await deleteSelection(deps);
    // A cell is content, not a page item: it is not the verb's to delete.
    expect(sent).toEqual([
      { op: "deleteItems", args: { items: [rect("x"), g("g1")] } },
    ]);
    expect(selections).toEqual([[]]);
    expect(reports).toEqual([]);
  });
});

// ── Nudge ────────────────────────────────────────────────────────────

describe("paged.object — nudge", () => {
  test("AC-OBJ-PURE-21 — the step is 1 pt, ×10 when large, and up is NEGATIVE y @feat:editor-tools.move.translate @level:happy", () => {
    expect(nudgeDelta("left", false)).toEqual([-1, 0]);
    expect(nudgeDelta("right", false)).toEqual([1, 0]);
    expect(nudgeDelta("up", false)).toEqual([0, -1]);
    expect(nudgeDelta("down", false)).toEqual([0, 1]);
    expect(nudgeDelta("left", true)).toEqual([-10, 0]);
    expect(nudgeDelta("down", true)).toEqual([0, 10]);
  });

  const moved = (items: ElementId[], dx: number, dy: number) => ({
    op: "transformItems",
    args: { items, change: { translate: [dx, dy] } },
  });

  /** A client whose `mutate` resolves only when the test says so — the
   *  only way to see what a press does while another is in flight. */
  function gatedDeps(selectionRef: { current: ElementId[] }) {
    const sent: Array<{ op: string; args: Record<string, unknown> }> = [];
    const gates: Array<() => void> = [];
    const refreshes = { count: 0 };
    const reports: Array<{ severity: string; message: string }> = [];
    const deps: ObjectCommandDeps = {
      client: {
        mutate: (m: { op: string; args: Record<string, unknown> }) =>
          new Promise((resolve) => {
            sent.push(m);
            gates.push(() =>
              resolve({
                kind: "mutationApplied",
                payload: { createdId: null, pageIds: [] },
              } as never),
            );
          }),
      } as unknown as ObjectCommandDeps["client"],
      getSelection: () => selectionRef.current,
      setSelection: async () => {},
      refreshSelectionGeometry: async () => {
        refreshes.count += 1;
      },
      report: (severity, message) => reports.push({ severity, message }),
      activeEditContext: () => null,
    };
    /** Let pending microtasks run. */
    const settle = () => new Promise((r) => setTimeout(r, 0));
    return { deps, sent, gates, refreshes, reports, settle };
  }

  test("AC-OBJ-PURE-24 — whatever is selected moves in ONE operation @feat:frames-paths.frame.move-op @feat:frames-paths.groups @level:happy", async () => {
    const sel = { current: [g("g1"), rect("a"), rect("c")] };
    const h = gatedDeps(sel);
    const done = nudgeSelection(h.deps, "right", true);
    await h.settle();
    expect(h.sent).toEqual([moved(sel.current, 10, 0)]);
    h.gates[0]!();
    await done;
    // The selection chrome is re-read, and nothing was reported.
    expect(h.refreshes.count).toBe(1);
    expect(h.reports).toEqual([]);
  });

  test("AC-OBJ-PURE-25 — presses during a round trip FOLD into the next move, and none is lost @feat:editor-tools.move.translate @feat:round-tripping.undo-redo @level:edge", async () => {
    const sel = { current: [rect("c")] };
    const h = gatedDeps(sel);

    // One press goes out at once: a single press is always one step.
    const first = nudgeSelection(h.deps, "right", false);
    await h.settle();
    expect(h.sent).toEqual([moved([rect("c")], 1, 0)]);

    // Four more while it is in flight — a held key. Nothing is sent yet.
    void nudgeSelection(h.deps, "right", false);
    void nudgeSelection(h.deps, "right", false);
    void nudgeSelection(h.deps, "down", true);
    const last = nudgeSelection(h.deps, "right", false);
    await h.settle();
    expect(h.sent).toHaveLength(1);

    // The first lands; the four fold into ONE move.
    h.gates[0]!();
    await h.settle();
    expect(h.sent.slice(1)).toEqual([moved([rect("c")], 3, 10)]);
    h.gates[1]!();
    await Promise.all([first, last]);
    expect(h.sent).toHaveLength(2);

    // The queue is idle again, and the next press starts afresh.
    const again = nudgeSelection(h.deps, "left", false);
    await h.settle();
    expect(h.sent.slice(2)).toEqual([moved([rect("c")], -1, 0)]);
    h.gates[2]!();
    await again;
  });

  test("AC-OBJ-PURE-26 — a press never moves what was not selected when it was made @feat:editor-tools.move.translate @level:edge", async () => {
    const sel = { current: [rect("c")] as ElementId[] };
    const h = gatedDeps(sel);
    const first = nudgeSelection(h.deps, "right", false);
    await h.settle();
    void nudgeSelection(h.deps, "right", false); // still `c`
    sel.current = [rect("a")]; // the selection changes mid-flight
    const last = nudgeSelection(h.deps, "right", false); // meant for `a`

    h.gates[0]!();
    await h.settle();
    // `c`'s queued press goes out alone — it does not absorb `a`'s.
    expect(h.sent[1]).toEqual(moved([rect("c")], 1, 0));
    h.gates[1]!();
    await h.settle();
    expect(h.sent[2]).toEqual(moved([rect("a")], 1, 0));
    h.gates[2]!();
    await Promise.all([first, last]);
  });

  test("AC-OBJ-PURE-27 — the engine's refusal is said in its words @feat:editor-tools.move.translate @level:edge", async () => {
    const h = gatedDeps({ current: [rect("c")] });
    h.deps.client.mutate = async () =>
      ({
        kind: "mutationFailed",
        payload: {
          error: { kind: "notImplemented", details: { what: "c: gone" } },
        },
      }) as never;
    await nudgeSelection(h.deps, "right", false);
    expect(h.reports).toEqual([
      { severity: "error", message: "Nudge refused: c: gone" },
    ]);
  });
});

// ── Who owns the key ─────────────────────────────────────────────────
//
// Two layers, and each answers a different question. `when` predicates
// are handed application STATE: is the user inside something where
// Backspace means something else? The registry is handed the EVENT: is
// the focused widget going to consume this key itself?

describe("paged.object — the keyboard guards", () => {
  const root = {
    editContext: null,
    contentSelection: { contentSelection: null },
    selection: { pathEditMode: false },
    tool: { effectiveTool: "paged.tool.select" },
    overlaySignals: { toolPreview: null, marqueeRect: null },
  };

  test("AC-OBJ-KEY-1 — the verbs go quiet where the same key means something else @feat:editor-shell.keyboard-shortcuts @feat:editor-tools.text.caret-typing @feat:editor-tools.path.direct-edit @level:edge", () => {
    for (const applies of [
      objectVerbApplies,
      deleteKeyApplies,
      nudgeKeyApplies,
    ]) {
      expect(applies(root)).toBe(true);
      // A partial handle (standalone mount) must not disable them.
      expect(applies(null)).toBe(true);
      expect(applies({})).toBe(true);
      // Inside a plugin edit context / modal session.
      expect(applies({ ...root, editContext: { type: "sheet" } })).toBe(false);
      // A text caret: Backspace is a character, the arrows are the caret.
      expect(
        applies({
          ...root,
          contentSelection: {
            contentSelection: { storyId: "s", start: 1, end: 1 },
          },
        }),
      ).toBe(false);
      // Path-edit mode: Backspace is an anchor.
      expect(applies({ ...root, selection: { pathEditMode: true } })).toBe(
        false,
      );
    }
  });

  test("AC-OBJ-KEY-2 — the Page tool keeps Backspace; a drag keeps the arrows @feat:editor-shell.keyboard-shortcuts @feat:editor-tools.page-tool @feat:editor-tools.draw.gridify @level:edge", () => {
    const pageTool = { ...root, tool: { effectiveTool: "paged.tool.page" } };
    expect(deleteKeyApplies(pageTool)).toBe(false);
    // …the KEY, not the verb: Object ▸ Delete is still unambiguous.
    expect(objectVerbApplies(pageTool)).toBe(true);
    expect(nudgeKeyApplies(pageTool)).toBe(true);

    const drawing = {
      ...root,
      overlaySignals: { toolPreview: { kind: "rect" }, marqueeRect: null },
    };
    expect(nudgeKeyApplies(drawing)).toBe(false);
    expect(deleteKeyApplies(drawing)).toBe(true);
    expect(
      nudgeKeyApplies({
        ...root,
        overlaySignals: { toolPreview: null, marqueeRect: { x: 0 } },
      }),
    ).toBe(false);
  });

  /** A structural stand-in for a focused element. */
  const el = (
    tagName: string,
    opts: { editable?: boolean; inside?: string } = {},
  ) => ({
    tagName,
    isContentEditable: opts.editable ?? false,
    closest: (selector: string) =>
      opts.inside && selector.includes(`[role="${opts.inside}"]`) ? {} : null,
  });
  const key = (
    k: string,
    target: unknown,
    mods: {
      metaKey?: boolean;
      ctrlKey?: boolean;
      altKey?: boolean;
      defaultPrevented?: boolean;
    } = {},
  ) =>
    ({
      key: k,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      defaultPrevented: false,
      ...mods,
      target,
    }) as unknown as Parameters<typeof targetOwnsKey>[0];

  test("AC-OBJ-KEY-3 — a focused field owns Backspace and the arrows, modifiers and all @feat:editor-shell.keyboard-shortcuts @level:edge", () => {
    for (const field of [
      el("INPUT"),
      el("TEXTAREA"),
      el("DIV", { editable: true }),
    ]) {
      for (const k of [
        "Backspace",
        "Delete",
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
        "Home",
        "End",
      ]) {
        expect(targetOwnsKey(key(k, field)), `${field.tagName} ${k}`).toBe(
          true,
        );
      }
      // Cmd+Left is "line start" in a field; Alt+Backspace is "delete word".
      expect(targetOwnsKey(key("ArrowLeft", field, { metaKey: true }))).toBe(
        true,
      );
      expect(targetOwnsKey(key("Backspace", field, { altKey: true }))).toBe(
        true,
      );
      // The rule this replaced, unchanged: a typed letter is text, a
      // Cmd chord still opens the palette, and Escape still fires. Tab is
      // the field's since F-49 (ADR 234): it moves focus.
      expect(targetOwnsKey(key("v", field))).toBe(true);
      expect(targetOwnsKey(key("k", field, { metaKey: true }))).toBe(false);
      expect(targetOwnsKey(key("Tab", field))).toBe(true);
      expect(targetOwnsKey(key("Escape", field))).toBe(false);
    }
  });

  test("AC-OBJ-KEY-4 — a menu, a slider, a tree and a dialog own the arrows; the canvas and a toolbar do not @feat:editor-shell.keyboard-shortcuts @feat:editor-shell.menus @level:edge", () => {
    for (const role of [
      "menu",
      "menubar",
      "listbox",
      "tree",
      "tablist",
      "slider",
      "dialog",
    ]) {
      const inside = el("DIV", { inside: role });
      expect(targetOwnsKey(key("ArrowDown", inside)), role).toBe(true);
      expect(targetOwnsKey(key("Backspace", inside)), role).toBe(true);
      // Letters are NOT claimed there — tool shortcuts keep working
      // with focus on a tab or a tree row, as they always have — except
      // in an open menu or a dialog, which own every key but a chord (R9,
      // ADR 234), and in a listbox, whose typeahead letters are its own
      // (ADR 234's amendment, UXI-T76: a long list types ahead, and the
      // letter is not also the Selection tool).
      expect(targetOwnsKey(key("v", inside)), role).toBe(
        role === "menu" || role === "dialog" || role === "listbox",
      );
    }
    expect(targetOwnsKey(key("ArrowDown", el("SELECT")))).toBe(true);

    // The canvas (body), a plain button, a tool-rail button: the keys
    // are free, and the bindings' `when` decides.
    expect(targetOwnsKey(key("ArrowLeft", el("BODY")))).toBe(false);
    expect(targetOwnsKey(key("Backspace", el("BUTTON")))).toBe(false);
    expect(
      targetOwnsKey(key("ArrowLeft", el("BUTTON", { inside: "toolbar" }))),
    ).toBe(false);
    // No element at all (the event came off `window`).
    expect(targetOwnsKey(key("ArrowLeft", null))).toBe(false);

    // A handler upstream that already took the key owns it, role or
    // no role — a focused menu trigger opening on ArrowDown. Only for
    // these keys: a prevented Cmd chord or letter is not this rule's.
    const button = el("BUTTON");
    expect(
      targetOwnsKey(key("ArrowDown", button, { defaultPrevented: true })),
    ).toBe(true);
    expect(
      targetOwnsKey(key("Backspace", null, { defaultPrevented: true })),
    ).toBe(true);
    expect(
      targetOwnsKey(
        key("g", button, { metaKey: true, defaultPrevented: true }),
      ),
    ).toBe(false);
  });
});

// ── Clipping masks ───────────────────────────────────────────────────
//
// Make / Release ride B-18's `pasteInto` / `releaseFrom`. The plan
// decides WHICH object clips (the topmost, layer first), in WHAT order
// the content is pasted (back to front), what is refused before the
// wire, and — for Release — the reorder indices that put the content
// back beneath its clipping path. The e2e tier proves the engine clips,
// undoes and releases; this tier proves the plan for every shape.

const ov = (id: string): PageItemId => ({ kind: "oval", id });
const poly = (id: string): PageItemId => ({ kind: "polygon", id });
const ln = (id: string): PageItemId => ({ kind: "graphicLine", id });
const tf = (id: string): PageItemId => ({ kind: "textFrame", id });
const r = (id: string): PageItemId => ({ kind: "rectangle", id });

/** A scene-tree leaf for any page-item kind. */
const node = (id: PageItemId): SceneTreeNode => ({
  id,
  kind: id.kind,
  label: id.id,
});

/** The engine's list rules, in miniature: a release APPENDS, an index
 *  reorder is remove-then-insert (core `apply_reorder_node`). Replays a
 *  release batch over one spread's top-level list. */
function replay(list: string[], ops: unknown[]): string[] {
  const out = [...list];
  for (const op of ops as Array<{
    op: string;
    args: Record<string, unknown>;
  }>) {
    if (op.op === "releaseFrom") {
      out.push(elementKey(op.args.childId as ElementId));
    } else if (op.op === "reorderElement") {
      const key = elementKey(op.args.elementId as ElementId);
      const to = (op.args.to as { index: number }).index;
      out.splice(out.indexOf(key), 1);
      out.splice(to, 0, key);
    }
  }
  return out;
}

describe("paged.object — the clipping-mask plan", () => {
  test("AC-OBJ-PURE-30 — the TOPMOST clips: ONE clip group of the selection, back to front @feat:frames-paths.clip-groups @feat:frames-paths.path-clipping @level:happy", () => {
    const roots = spreadOf([
      node(r("a")),
      node(ov("o")),
      node(r("b")),
      node(poly("p")),
    ]);
    // Selection order is NOT paint order — the plan must not care.
    const plan = clipPlan([r("b"), poly("p"), r("a")], roots);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.clip).toEqual(poly("p"));
    expect(plan.content).toEqual([r("a"), r("b")]);
    expect(plan.ops).toEqual([
      {
        op: "createGroup",
        args: { memberIds: [r("a"), r("b"), poly("p")], clip: true },
      },
    ]);
  });

  test("AC-OBJ-PURE-31 — a higher LAYER outranks paint order, as the renderer does @feat:frames-paths.clip-groups @feat:layers.z-ordering @level:edge", () => {
    const roots = spreadOf([node(r("a")), node(r("b"))]);
    // `a` paints first, but sits on the upper layer.
    const plan = clipPlan([r("a"), r("b")], roots, {
      layerZ: new Map([
        ["rectangle:a", 1],
        ["rectangle:b", 0],
      ]),
    });
    expect(plan.ok && plan.clip).toEqual(r("a"));
    expect(plan.ok && plan.content).toEqual([r("b")]);
  });

  test("AC-OBJ-PURE-32 — every refusal is made before the wire, in words a user can act on; a group may be clipped @feat:frames-paths.clip-groups @feat:editor-shell.panels.problems @level:edge", () => {
    const refusal = (sel: ElementId[], roots: SceneTreeNode[]) => {
      const plan = clipPlan(sel, roots);
      return plan.ok ? null : plan.reason;
    };
    expect(refusal([r("a")], spreadOf([node(r("a"))]))).toBe(
      "a clipping mask needs two or more objects — the topmost becomes the " +
        "clipping path and the rest are clipped by it.",
    );
    for (const top of [ln("l"), tf("t")]) {
      expect(refusal([r("a"), top], spreadOf([node(r("a")), node(top)]))).toBe(
        `the topmost object, ${top.kind === "graphicLine" ? "line" : "text frame"} ` +
          `${top.id}, cannot be a clipping path; only a ` +
          "rectangle, an ellipse or a path can. Bring one of those to the front " +
          "of the selection.",
      );
    }
    const grouped = spreadOf([
      group("g", [leaf("x"), leaf("y")]),
      node(r("a")),
    ]);
    // Engine ADR 1010: a group is content like any other object.
    expect(refusal([g("g"), r("a")], grouped)).toBeNull();
    expect(refusal([rect("x"), r("a")], grouped)).toBe(
      "rectangle x is inside group g; a clipping mask groups objects of " +
        "one level. Select group g instead, or ungroup it first.",
    );
    // A group on TOP is the clip-kind refusal, not the content one.
    expect(
      refusal(
        [r("a"), g("g")],
        spreadOf([node(r("a")), group("g", [leaf("x")])]),
      ),
    ).toContain("the topmost object, group g, cannot be a clipping path");
    // An id the tree does not list — gone.
    expect(refusal([r("a"), r("n")], spreadOf([node(r("a"))]))).toBe(
      "rectangle n is not a free object on the page (it may already be " +
        "inside a clipping path).",
    );
  });

  test("AC-OBJ-PURE-34 — Release puts pasted-in content back BENEATH its frame, in order @feat:frames-paths.nested-content @feat:layers.z-ordering @level:happy", () => {
    // One frame between two bystanders.
    const roots = spreadOf([node(r("x")), node(ov("k")), node(r("y"))]);
    const ops = releasePlan(
      [{ container: ov("k"), content: [r("a"), r("b")] }],
      roots,
    );
    expect(ops).toEqual([
      { op: "releaseFrom", args: { childId: r("a") } },
      { op: "releaseFrom", args: { childId: r("b") } },
      { op: "reorderElement", args: { elementId: r("a"), to: { index: 1 } } },
      { op: "reorderElement", args: { elementId: r("b"), to: { index: 2 } } },
    ]);
    expect(replay(["rectangle:x", "oval:k", "rectangle:y"], ops)).toEqual([
      "rectangle:x",
      "rectangle:a",
      "rectangle:b",
      "oval:k",
      "rectangle:y",
    ]);

    // A frame inside a group: a reorder cannot reparent, so the content
    // lands beneath the GROUP.
    const inGroup = spreadOf([
      node(r("x")),
      group("g", [node(ov("k")), leaf("z")]),
      node(r("y")),
    ]);
    expect(
      replay(
        ["rectangle:x", "group:g", "rectangle:y"],
        releasePlan([{ container: ov("k"), content: [r("a")] }], inGroup),
      ),
    ).toEqual(["rectangle:x", "rectangle:a", "group:g", "rectangle:y"]);

    // Two frames in one batch: each index is computed against the list as
    // the previous reorder left it.
    const two = spreadOf([node(ov("k1")), node(r("x")), node(ov("k2"))]);
    expect(
      replay(
        ["oval:k1", "rectangle:x", "oval:k2"],
        releasePlan(
          [
            { container: ov("k1"), content: [r("a")] },
            { container: ov("k2"), content: [r("b")] },
          ],
          two,
        ),
      ),
    ).toEqual([
      "rectangle:a",
      "oval:k1",
      "rectangle:x",
      "rectangle:b",
      "oval:k2",
    ]);
  });

  test("AC-OBJ-PURE-35 — paths clip; a line, a text frame and a group do not @feat:frames-paths.nested-content @level:edge", () => {
    expect(
      [r("a"), ov("o"), poly("p"), ln("l"), tf("t"), g("g")].map(canClipBy),
    ).toEqual([true, true, true, false, false, false]);
  });
});

describe("paged.object — clipping masks, against a recorded client", () => {
  /** A client over a fixed tree and a per-element property table. */
  function clipDeps(options: {
    selection: ElementId[];
    tree: SceneTreeNode[];
    props?: Map<string, ElementProperties>;
    refuse?: string;
    createdId?: ElementId;
  }) {
    const sent: Array<{ op: string; args: Record<string, unknown> }> = [];
    const reports: Array<{ severity: string; message: string }> = [];
    const selections: ElementId[][] = [];
    const deps: ObjectCommandDeps = {
      client: {
        mutate: async (m: { op: string; args: Record<string, unknown> }) => {
          sent.push(m);
          return (
            options.refuse
              ? {
                  kind: "mutationFailed",
                  payload: {
                    error: {
                      kind: "notImplemented",
                      details: { what: options.refuse },
                    },
                  },
                }
              : {
                  kind: "mutationApplied",
                  payload: {
                    createdId: options.createdId ?? null,
                    pageIds: [],
                  },
                }
          ) as never;
        },
        sceneTree: async () => options.tree,
        setElementSelection: async (ids: unknown[]) => ids,
        elementGeometry: async (ids: ElementId[]) =>
          ids.map((id) => ({
            id,
            bounds: [0, 0, 10, 10],
            itemTransform: [1, 0, 0, 1, 5, 5],
            hasImage: false,
          })),
        layers: async () => [],
        elementProperties: async (id: ElementId) =>
          options.props?.get(elementKey(id)) ?? null,
        undo: async () => ({ kind: "undoApplied", payload: {} }) as never,
      } as unknown as ObjectCommandDeps["client"],
      getSelection: () => options.selection,
      setSelection: async (ids) => {
        selections.push(ids);
      },
      refreshSelectionGeometry: async () => {},
      report: (severity, message) => reports.push({ severity, message }),
      activeEditContext: () => null,
    };
    return { deps, sent, reports, selections };
  }

  const opsOf = (m: { op: string; args: Record<string, unknown> }) =>
    m.op === "batch"
      ? (m.args.ops as Array<{ op: string; args: Record<string, unknown> }>)
      : [m];

  /** A clip group g of a and b under the path k. */
  const clipped = () =>
    spreadOf([
      {
        ...group("g", [node(r("a")), node(r("b")), node(ov("k"))]),
        clip: true,
      },
    ]);

  test("AC-OBJ-PURE-37 — Make is ONE op and selects the clip group; an engine refusal is reported verbatim @feat:frames-paths.clip-groups @feat:round-tripping.undo-redo @feat:editor-shell.panels.problems @level:happy", async () => {
    const tree = spreadOf([node(r("a")), node(ov("k"))]);
    const ok = clipDeps({
      selection: [r("a"), ov("k")],
      tree,
      createdId: g("g"),
    });
    await makeClippingMask(ok.deps);
    expect(ok.sent).toEqual([
      {
        op: "createGroup",
        args: { memberIds: [r("a"), ov("k")], clip: true },
      },
    ]);
    expect(ok.selections).toEqual([[g("g")]]);
    expect(ok.reports).toEqual([]);

    const refused = clipDeps({
      selection: [r("a"), ov("k")],
      tree,
      refuse: "all members must live on the same spread",
    });
    await makeClippingMask(refused.deps);
    expect(refused.reports).toEqual([
      {
        severity: "error",
        message:
          "Make clipping mask refused: all members must live on the same spread",
      },
    ]);
    expect(refused.selections).toEqual([]);

    // A plan refusal never reaches the wire.
    const one = clipDeps({ selection: [r("a")], tree });
    await makeClippingMask(one.deps);
    expect(one.sent).toEqual([]);
    expect(one.reports[0].message).toMatch(
      /^Make clipping mask refused: a clipping mask needs two/,
    );
  });

  test("AC-OBJ-PURE-38 — Release dissolves the clip group the selection is in, and selects its members @feat:frames-paths.clip-groups @level:happy", async () => {
    for (const selection of [[g("g")], [r("b")], [ov("k")]]) {
      const h = clipDeps({ selection, tree: clipped() });
      await releaseClippingMask(h.deps);
      expect(h.sent).toEqual([{ op: "dissolveGroup", args: { groupId: "g" } }]);
      expect(h.selections).toEqual([[r("a"), r("b"), ov("k")]]);
      expect(h.reports).toEqual([]);
    }
    // A frame's pasted-in content pops out, read off the tree.
    const frame = clipDeps({
      selection: [ov("k")],
      tree: spreadOf([{ ...node(ov("k")), children: [node(r("a"))] }]),
    });
    await releaseClippingMask(frame.deps);
    expect(
      opsOf(frame.sent[0])
        .filter((o) => o.op === "releaseFrom")
        .map((o) => o.args.childId),
    ).toEqual([r("a")]);
    expect(frame.selections).toEqual([[r("a"), ov("k")]]);
  });

  test("AC-OBJ-PURE-39 — Release with nothing to release says why, and sends nothing @feat:frames-paths.clip-groups @feat:editor-shell.panels.problems @level:edge", async () => {
    const tree = spreadOf([node(ov("k")), node(r("b"))]);
    const none = clipDeps({ selection: [ov("k")], tree });
    await releaseClippingMask(none.deps);
    expect(none.sent).toEqual([]);
    expect(none.reports).toEqual([
      {
        severity: "error",
        message: "Release clipping mask refused: ellipse k clips nothing.",
      },
    ]);
    const wrongKind = clipDeps({
      selection: [tf("t")],
      tree: spreadOf([node(tf("t"))]),
    });
    await releaseClippingMask(wrongKind.deps);
    expect(wrongKind.reports[0].message).toBe(
      "Release clipping mask refused: select a clipping mask — a clip " +
        "group, something inside one, or a frame that holds pasted-in content.",
    );
  });

  test("AC-OBJ-PURE-43 — Edit contents selects what the mask clips, not its path @feat:frames-paths.clip-groups @level:happy", async () => {
    const h = clipDeps({ selection: [g("g")], tree: clipped() });
    await editClippingContents(h.deps);
    expect(h.sent).toEqual([]);
    expect(h.selections).toEqual([[r("a"), r("b")]]);
  });

  test("AC-OBJ-PURE-41 — an Object ▸ Clipping mask submenu of three rows and three commands; deliberately no keys @feat:editor-shell.menus @feat:frames-paths.clip-groups @level:smoke", () => {
    const noop = () => {};
    const handlers = new Proxy({} as ObjectCommandHandlers, {
      get: () => noop,
    });
    const commands = buildObjectCommands(handlers);
    for (const id of [
      PAGED_OBJECT_MAKE_CLIPPING_MASK,
      PAGED_OBJECT_RELEASE_CLIPPING_MASK,
      PAGED_OBJECT_EDIT_CLIPPING_CONTENTS,
    ]) {
      const command = commands.find((c) => c.id === id);
      expect(command?.category).toBe("Object");
      // Greyed inside a plugin edit context, like Group, and with nothing
      // selected (ADR 249: every Object verb acts on the selection).
      expect(typeof command?.when).toBe("function");
      const when = command!.when as (s: unknown) => boolean;
      const selected = { elementSelection: [{ kind: "rectangle", id: "a" }] };
      expect(when({ editContext: null, selection: selected })).toBe(true);
      expect(when({ editContext: null })).toBe(false);
      expect(
        when({ editContext: null, selection: { elementSelection: [] } }),
      ).toBe(false);
      expect(
        when({ editContext: { type: "sheet" }, selection: selected }),
      ).toBe(false);
      expect(OBJECT_KEYBINDINGS.some((k) => k.command === id)).toBe(false);
    }
    // Object ▸ Masks ▸ Clipping mask (the brief's chapter 33).
    expect(
      OBJECT_MENU_ITEMS.filter((m) =>
        routeAddress(m).startsWith("Object/Masks/Clipping mask/"),
      ).map((m) => [routeAddress(m), m.order]),
    ).toEqual([
      ["Object/Masks/Clipping mask/Make", 62],
      ["Object/Masks/Clipping mask/Release", 62.1],
      ["Object/Masks/Clipping mask/Edit contents", 62.2],
    ]);
  });
});
