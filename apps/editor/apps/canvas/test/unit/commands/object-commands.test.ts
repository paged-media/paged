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

// `paged.object.*` — the twenty-three object verbs, invoked THROUGH the command
// registry (so each `when` gate is the one every surface shares), wired to
// the real runners exactly as the canvas app wires them, over the recording
// fake. Each verb is held to: the exact mutation it sends, ONE mutation (one
// undo step) however many objects it touches, the empty selection and the
// wrong-type selection, the edit-context refusal, and the engine's refusal
// reported in words.

import { describe, expect, test } from "bun:test";

import type { ElementId, ElementProperties } from "@paged-media/client";
import {
  createCommandRegistry,
  isEnabled,
  routeAddress,
} from "@paged-media/shell";
import {
  covers,
  expectNoCommit,
  expectOneCommit,
  type ShellFakeEditor,
} from "@paged-media/test-kit";

import {
  arrangeSelection,
  buildObjectCommands,
  deleteKeyApplies,
  deleteSelection,
  groupSelection,
  hideSelection,
  lockSelection,
  makeClippingMask,
  nudgeKeyApplies,
  nudgeSelection,
  objectVerbApplies,
  editClippingContents,
  releaseClippingMask,
  selectParentGroup,
  showAllOnSpread,
  ungroupSelection,
  unlockAllOnSpread,
  OBJECT_KEYBINDINGS,
  OBJECT_MENU_ITEMS,
  type ObjectCommandDeps,
} from "../../../src/commands/object";
import {
  appliedWith,
  group,
  id,
  key,
  layer,
  leaf,
  page,
  refused,
  scriptedFake,
  spread,
  typedClient,
  type ScriptedDocument,
} from "./support";

type Report = ["error" | "info", string];

interface Harness {
  fake: ShellFakeEditor;
  invoke: (command: string) => Promise<unknown>;
  reports: Report[];
  selection: () => ElementId[];
  deps: ObjectCommandDeps;
  state: Record<string, unknown>;
  refreshes: () => number;
}

function objects(
  doc: ScriptedDocument & {
    selection?: ElementId[];
    editContext?: { type: string } | null;
    pageInView?: string | null;
    geometry?: (id: ElementId) => {
      id: ElementId;
      pageId: string;
      bounds: [number, number, number, number];
      itemTransform: number[] | null;
    } | null;
  },
): Harness {
  const fake = scriptedFake(doc, {
    selection: doc.selection,
    geometry: doc.geometry as never,
  });
  const client = typedClient((m) => fake.editor.client.send(m));
  let selection: ElementId[] = [...(doc.selection ?? [])];
  const reports: Report[] = [];
  let refreshes = 0;
  const state: Record<string, unknown> = {
    editContext: doc.editContext ?? null,
    contentSelection: { contentSelection: null },
    // The editor's selection slice, as the commands' `when` reads it
    // (SH-8: a verb needs a selection): the same list the runners read.
    document: { handle: { pageCount: 1 } },
    selection: {
      pathEditMode: false,
      get elementSelection() {
        return selection;
      },
    },
  };
  const deps: ObjectCommandDeps = {
    client,
    getSelection: () => selection,
    setSelection: async (ids) => {
      selection = await client.setElementSelection(ids, "replace");
    },
    report: (severity, message) => void reports.push([severity, message]),
    activeEditContext: () =>
      (state.editContext as { type: string } | null) ?? null,
    refreshSelectionGeometry: async () => {
      refreshes++;
    },
    pageInView: () => doc.pageInView ?? null,
  };
  // The canvas app's wiring (main.tsx): every verb runs its runner.
  const registry = createCommandRegistry(() => state);
  for (const c of buildObjectCommands({
    bringToFront: () => arrangeSelection(deps, "front"),
    bringForward: () => arrangeSelection(deps, "forward"),
    sendBackward: () => arrangeSelection(deps, "backward"),
    sendToBack: () => arrangeSelection(deps, "back"),
    group: () => groupSelection(deps),
    ungroup: () => ungroupSelection(deps),
    selectParentGroup: () => selectParentGroup(deps),
    delete: () => deleteSelection(deps),
    nudge: (direction, large) => nudgeSelection(deps, direction, large),
    makeClippingMask: () => makeClippingMask(deps),
    releaseClippingMask: () => releaseClippingMask(deps),
    editClippingContents: () => editClippingContents(deps),
    lock: () => lockSelection(deps),
    unlockAllOnSpread: () => unlockAllOnSpread(deps),
    hide: () => hideSelection(deps),
    showAllOnSpread: () => showAllOnSpread(deps),
  }))
    registry.register(c);
  return {
    fake,
    invoke: async (command) => {
      const r = await registry.invoke(command);
      await fake.settle();
      return r;
    },
    reports,
    selection: () => selection,
    deps,
    state,
    refreshes: () => refreshes,
  };
}

const A = id("rectangle", "uA");
const B = id("rectangle", "uB");
const C = id("oval", "uC");
const T = id("textFrame", "uT");
const G = id("group", "uG");
const STORY = { kind: "story", id: "uS" } as unknown as ElementId;

/** A, B, C on one page, back to front. */
const flat = () => [
  spread(
    page(leaf("rectangle", "uA"), leaf("rectangle", "uB"), leaf("oval", "uC")),
  ),
];

// ── Arrange ─────────────────────────────────────────────────────────

describe("Arrange: bring to front / forward, send backward / to back", () => {
  const verbs = [
    ["paged.object.bringToFront", "front"],
    ["paged.object.bringForward", "forward"],
    ["paged.object.sendBackward", "backward"],
    ["paged.object.sendToBack", "back"],
  ] as const;

  test("one selected object: one arrangeItems to the verb's target", async () => {
    covers(
      "command:paged.object.bringToFront",
      "command:paged.object.bringForward",
      "command:paged.object.sendBackward",
      "command:paged.object.sendToBack",
    );
    for (const [command, to] of verbs) {
      const h = objects({ tree: flat(), selection: [B] });
      await h.invoke(command);
      expect(h.fake.mutations()).toEqual([
        { op: "arrangeItems", args: { items: [B], to } },
      ]);
      expectOneCommit(h.fake, 0, command);
      expect(h.reports).toEqual([]);
    }
  });

  test("a multi-selection is ONE operation, whatever order it was made in", async () => {
    covers(
      "command:paged.object.bringToFront",
      "command:paged.object.sendToBack",
    );
    const h = objects({ tree: flat(), selection: [C, A, B] });
    await h.invoke("paged.object.bringToFront");
    // Their order among themselves is the engine's to keep.
    expect(h.fake.mutations()).toEqual([
      { op: "arrangeItems", args: { items: [C, A, B], to: "front" } },
    ]);
    expectOneCommit(h.fake);
  });

  test("with more than one layer the arrange applies and says it stays within the layer", async () => {
    covers("command:paged.object.bringToFront");
    const h = objects({
      tree: flat(),
      selection: [A],
      layers: [layer("uL1", 0), layer("uL2", 1)],
    });
    await h.invoke("paged.object.bringToFront");
    expectOneCommit(h.fake);
    expect(h.reports).toHaveLength(1);
    expect(h.reports[0][0]).toBe("info");
    expect(h.reports[0][1]).toMatch(
      /^Arrange is within a layer\. This document has 2 layers/,
    );
  });

  test("the engine's refusal is reported, not swallowed", async () => {
    covers("command:paged.object.sendToBack");
    const h = objects({
      tree: flat(),
      selection: [A],
      mutate: () => refused("no such element"),
    });
    await h.invoke("paged.object.sendToBack");
    expect(h.reports).toEqual([["error", "Arrange refused: no such element"]]);
  });

  test("empty selection: nothing sent, nothing reported", async () => {
    covers(
      "command:paged.object.bringToFront",
      "command:paged.object.bringForward",
      "command:paged.object.sendBackward",
      "command:paged.object.sendToBack",
    );
    for (const [command] of verbs) {
      const h = objects({ tree: flat(), selection: [] });
      await h.invoke(command);
      expect(h.fake.mutations()).toEqual([]);
      expect(h.reports).toEqual([]);
    }
  });
});

// ── Group / Ungroup / Select parent group ───────────────────────────

describe("Group, Ungroup, Select parent group", () => {
  test("Group: two or more page items become one createGroup, and the new group is selected", async () => {
    covers("command:paged.object.group");
    const h = objects({
      tree: flat(),
      selection: [A, B],
      mutate: (m) => (m.op === "createGroup" ? appliedWith(G) : undefined),
    });
    await h.invoke("paged.object.group");
    expect(h.fake.mutations()).toEqual([
      { op: "createGroup", args: { memberIds: [A, B] } },
    ]);
    expectOneCommit(h.fake);
    expect(h.selection()).toEqual([G]);
  });

  test("Group: fewer than two objects is an honest no-op", async () => {
    covers("command:paged.object.group");
    for (const selection of [[], [A]]) {
      const h = objects({ tree: flat(), selection });
      await h.invoke("paged.object.group");
      expect(h.fake.mutations()).toEqual([]);
      expect(h.reports).toEqual([]);
    }
  });

  test("Group: a refusal is reported and the selection stays", async () => {
    covers("command:paged.object.group");
    const h = objects({
      tree: flat(),
      selection: [A, STORY],
      mutate: () => refused("a story range cannot be grouped"),
    });
    await h.invoke("paged.object.group");
    expect(h.reports).toEqual([
      ["error", "Group refused: a story range cannot be grouped"],
    ]);
    expect(h.selection()).toEqual([A, STORY]);
  });

  test("Ungroup: every selected group dissolves in ONE batch and its direct members are selected", async () => {
    covers("command:paged.object.ungroup");
    const tree = [
      spread(
        page(
          group("uG", leaf("rectangle", "uA"), group("uH", leaf("oval", "uC"))),
          group("uK", leaf("textFrame", "uT")),
          leaf("rectangle", "uB"),
        ),
      ),
    ];
    const K = id("group", "uK");
    const H = id("group", "uH");
    const h = objects({ tree, selection: [G, K, B] });
    await h.invoke("paged.object.ungroup");
    expect(h.fake.mutations()).toEqual([
      {
        op: "batch",
        args: {
          ops: [
            { op: "dissolveGroup", args: { groupId: "uG" } },
            { op: "dissolveGroup", args: { groupId: "uK" } },
          ],
        },
      },
    ]);
    expectOneCommit(h.fake);
    // Non-groups kept; a nested group comes back as a group, not its leaves.
    expect(h.selection()).toEqual([B, A, H, T]);
  });

  test("Ungroup: a selection without a group is a no-op", async () => {
    covers("command:paged.object.ungroup");
    for (const selection of [[], [A, B], [STORY]]) {
      const h = objects({ tree: flat(), selection });
      await h.invoke("paged.object.ungroup");
      expect(h.fake.mutations()).toEqual([]);
      expect(h.reports).toEqual([]);
    }
  });

  test("Select parent group climbs one level, and is pure selection", async () => {
    covers("command:paged.object.selectParentGroup");
    const tree = [
      spread(
        page(
          group("uG", group("uH", leaf("oval", "uC"))),
          leaf("rectangle", "uA"),
        ),
      ),
    ];
    const H = id("group", "uH");
    const h = objects({ tree, selection: [C] });
    await h.invoke("paged.object.selectParentGroup");
    expect(h.selection()).toEqual([H]);
    await h.invoke("paged.object.selectParentGroup");
    expect(h.selection()).toEqual([G]);
    // At the top: an honest no-op.
    await h.invoke("paged.object.selectParentGroup");
    expect(h.selection()).toEqual([G]);
    // A free object has no parent.
    const free = objects({ tree, selection: [A] });
    await free.invoke("paged.object.selectParentGroup");
    expect(free.selection()).toEqual([A]);
    expect(h.fake.mutations()).toEqual([]);
    expect(free.fake.mutations()).toEqual([]);
  });

  test("Select parent group: empty selection reads nothing", async () => {
    covers("command:paged.object.selectParentGroup");
    const h = objects({ tree: flat(), selection: [] });
    await h.invoke("paged.object.selectParentGroup");
    expect(
      h.fake
        .ofChannel("send")
        .filter((e) => e.message.kind === "requestSceneTree"),
    ).toEqual([]);
  });
});

// ── Delete ──────────────────────────────────────────────────────────

/** One write whose undo step carries a name of its own. */
const named = (label: string, op: unknown) => ({
  op: "batch",
  args: { ops: [op], label },
});

describe("Delete", () => {
  test("whatever is selected goes in ONE operation; the selection is emptied", async () => {
    covers("command:paged.object.delete");
    const h = objects({ tree: flat(), selection: [A, G, C] });
    await h.invoke("paged.object.delete");
    expect(h.fake.mutations()).toEqual([
      { op: "deleteItems", args: { items: [A, G, C] } },
    ]);
    expectOneCommit(h.fake);
    expect(h.selection()).toEqual([]);
  });

  test("empty selection and a selection of content addresses: nothing sent", async () => {
    covers("command:paged.object.delete");
    for (const selection of [[], [STORY]]) {
      const h = objects({ tree: flat(), selection });
      await h.invoke("paged.object.delete");
      expect(h.fake.mutations()).toEqual([]);
      expect(h.reports).toEqual([]);
    }
  });

  test("the engine's refusal is reported and the selection kept", async () => {
    covers("command:paged.object.delete");
    const h = objects({
      tree: flat(),
      selection: [A],
      mutate: () => refused("release it before removing"),
    });
    await h.invoke("paged.object.delete");
    expect(h.reports).toEqual([
      ["error", "Delete refused: release it before removing"],
    ]);
    expect(h.selection()).toEqual([A]);
  });
});

// ── Nudge ───────────────────────────────────────────────────────────

describe("Nudge ×8", () => {
  const steps = [
    ["paged.object.nudgeLeft", [-1, 0]],
    ["paged.object.nudgeRight", [1, 0]],
    ["paged.object.nudgeUp", [0, -1]],
    ["paged.object.nudgeDown", [0, 1]],
    ["paged.object.nudgeLeftLarge", [-10, 0]],
    ["paged.object.nudgeRightLarge", [10, 0]],
    ["paged.object.nudgeUpLarge", [0, -10]],
    ["paged.object.nudgeDownLarge", [0, 10]],
  ] as const;

  test("each nudge moves the selection by its step: one transformItems", async () => {
    covers(
      "command:paged.object.nudgeLeft",
      "command:paged.object.nudgeRight",
      "command:paged.object.nudgeUp",
      "command:paged.object.nudgeDown",
      "command:paged.object.nudgeLeftLarge",
      "command:paged.object.nudgeRightLarge",
      "command:paged.object.nudgeUpLarge",
      "command:paged.object.nudgeDownLarge",
    );
    for (const [command, [dx, dy]] of steps) {
      const h = objects({
        tree: flat(),
        selection: [G, A],
      });
      await h.invoke(command);
      expect({ command, sent: h.fake.mutations() }).toEqual({
        command,
        sent: [
          named("Move", {
            op: "transformItems",
            args: { items: [G, A], change: { translate: [dx, dy] } },
          }),
        ],
      });
      expectOneCommit(h.fake, 0, command);
      expect(h.refreshes()).toBe(1);
    }
  });

  test("presses made while a nudge is in flight fold into ONE move", async () => {
    covers("command:paged.object.nudgeRight");
    const h = objects({ tree: flat(), selection: [A] });
    await Promise.all([
      h.invoke("paged.object.nudgeRight"),
      h.invoke("paged.object.nudgeRight"),
      h.invoke("paged.object.nudgeRight"),
    ]);
    // Three presses before the drain started: one write of +3.
    expect(h.fake.mutations()).toEqual([
      named("Move", {
        op: "transformItems",
        args: { items: [A], change: { translate: [3, 0] } },
      }),
    ]);
  });

  test("empty selection and content addresses: nothing moves", async () => {
    covers("command:paged.object.nudgeUp");
    for (const selection of [[], [STORY]]) {
      const h = objects({ tree: flat(), selection });
      await h.invoke("paged.object.nudgeUp");
      expect(h.fake.mutations()).toEqual([]);
      expect(h.reports).toEqual([]);
    }
  });
});

// ── Clipping masks ──────────────────────────────────────────────────

describe("Make / release clipping mask, edit its contents", () => {
  /** A clip group of A and B under the path C, beside a free T. */
  const clipped = () => [
    spread(
      page(
        {
          ...group(
            "uG",
            leaf("rectangle", "uA"),
            leaf("rectangle", "uB"),
            leaf("oval", "uC"),
          ),
          clip: true,
        } as ReturnType<typeof group>,
        leaf("textFrame", "uT"),
      ),
    ),
  ];

  test("Make: ONE operation on the selection, and the clip group is selected", async () => {
    covers("command:paged.object.makeClippingMask");
    const h = objects({
      tree: flat(),
      selection: [A, C, B],
      mutate: (m) => (m.op === "makeClippingMask" ? appliedWith(G) : undefined),
    });
    await h.invoke("paged.object.makeClippingMask");
    // Which one clips (the topmost) is the engine's to say.
    expect(h.fake.mutations()).toEqual([
      { op: "makeClippingMask", args: { items: [A, C, B] } },
    ]);
    expectOneCommit(h.fake);
    expect(h.selection()).toEqual([G]);
  });

  test("Make: a group can be clipped; what the engine refuses is said and the selection stays", async () => {
    covers("command:paged.object.makeClippingMask");
    const withGroup = objects({
      tree: [
        spread(page(group("uG", leaf("rectangle", "uA")), leaf("oval", "uC"))),
      ],
      selection: [G, C],
    });
    await withGroup.invoke("paged.object.makeClippingMask");
    expect(withGroup.fake.mutations()).toEqual([
      { op: "makeClippingMask", args: { items: [G, C] } },
    ]);
    // One object, a path no engine clips with, a grouped object: the engine
    // refuses them (engine ADR 1529) and its reason is said.
    const h = objects({
      tree: flat(),
      selection: [A, T],
      mutate: () => refused("text frame uT cannot be a clipping path"),
    });
    await h.invoke("paged.object.makeClippingMask");
    expect(h.reports).toHaveLength(1);
    expect(h.reports[0]![1]).toMatch(/text frame uT cannot be a clipping path/);
    expect(h.selection()).toEqual([A, T]);
  });

  test("Make: the empty selection and content addresses do nothing", async () => {
    covers("command:paged.object.makeClippingMask");
    for (const selection of [[], [STORY]]) {
      const h = objects({ tree: flat(), selection });
      await h.invoke("paged.object.makeClippingMask");
      expect(h.fake.mutations()).toEqual([]);
      expect(h.reports).toEqual([]);
    }
  });

  test("Release: a clip group (or something inside it) is dissolved, its members selected", async () => {
    covers("command:paged.object.releaseClippingMask");
    for (const selection of [[G], [B]]) {
      const h = objects({ tree: clipped(), selection });
      await h.invoke("paged.object.releaseClippingMask");
      expect(h.fake.mutations()).toEqual([
        { op: "releaseClippingMask", args: { items: selection } },
      ]);
      expectOneCommit(h.fake);
      expect(h.selection()).toEqual([A, B, C]);
    }
  });

  test("Release: a frame's pasted-in content pops out beneath it, in ONE operation", async () => {
    covers("command:paged.object.releaseClippingMask");
    const inside = id("rectangle", "uIn");
    const tree = [
      spread(
        page(leaf("rectangle", "uA"), leaf("rectangle", "uB"), {
          ...leaf("oval", "uC"),
          children: [leaf("rectangle", "uIn")],
        }),
      ),
    ];
    const h = objects({ tree, selection: [C] });
    await h.invoke("paged.object.releaseClippingMask");
    expect(h.fake.mutations()).toEqual([
      { op: "releaseClippingMask", args: { items: [C] } },
    ]);
    expectOneCommit(h.fake);
    expect(h.selection()).toEqual([inside, C]);
  });

  test("Release: nothing that clips is reported", async () => {
    covers("command:paged.object.releaseClippingMask");
    const noPath = objects({ tree: flat(), selection: [T] });
    await noPath.invoke("paged.object.releaseClippingMask");
    expect(noPath.reports[0]?.[1]).toMatch(/select a clipping mask/);
    const nothingInside = objects({ tree: flat(), selection: [A] });
    await nothingInside.invoke("paged.object.releaseClippingMask");
    expect(nothingInside.fake.mutations()).toEqual([]);
    expect(nothingInside.reports[0]?.[1]).toMatch(/rectangle uA clips nothing/);
    const empty = objects({ tree: flat(), selection: [] });
    await empty.invoke("paged.object.releaseClippingMask");
    expect(empty.reports).toEqual([]);
  });

  test("Edit contents: selects what the mask clips, the clipping path left out; writes nothing", async () => {
    covers("command:paged.object.editClippingContents");
    for (const selection of [[G], [C]]) {
      const h = objects({ tree: clipped(), selection });
      await h.invoke("paged.object.editClippingContents");
      expectNoCommit(h.fake);
      expect(h.selection()).toEqual([A, B]);
    }
    const none = objects({ tree: clipped(), selection: [T] });
    await none.invoke("paged.object.editClippingContents");
    expect(none.reports[0]?.[1]).toMatch(/select a clipping mask/);
  });
});

// ── ADR 024: the edit-context gate and the key-owner predicates ──────

// ── Lock and hide (F-41, editor ADR 251) ───────────────────────────

describe("Lock, Unlock all on spread, Hide, Show all on spread", () => {
  const bool = (value: boolean) => ({ type: "bool", value });
  const flags = (locked: boolean, visible: boolean): ElementProperties =>
    ({
      entries: [
        { path: "elementLocked", value: bool(locked) },
        { path: "elementVisible", value: bool(visible) },
      ],
    }) as unknown as ElementProperties;
  const onSpread =
    (spreadId: string, pageId = "p1") =>
    (e: ElementId) => ({
      id: e,
      pageId,
      spreadId,
      bounds: [0, 0, 10, 10] as [number, number, number, number],
      itemTransform: null,
    });
  const grouped = () => [
    spread(
      page(
        group("uG", leaf("rectangle", "uA"), leaf("rectangle", "uB")),
        leaf("oval", "uC"),
      ),
    ),
  ];
  const set = (elementId: ElementId, path: string, value: boolean) => ({
    op: "setElementProperty",
    args: { elementId, path, value: bool(value) },
  });

  test("Lock: a selected group locks every member, ONE batch; Cmd+L and the Object menu reach it", async () => {
    covers(
      "command:paged.object.lock",
      "keybinding:cmd+l→paged.object.lock",
      "keybinding:ctrl+l→paged.object.lock",
    );
    const h = objects({ tree: grouped(), selection: [G, C] });
    await h.invoke("paged.object.lock");
    expect(h.fake.mutations()).toEqual([
      {
        op: "batch",
        args: {
          label: "Lock",
          ops: [
            set(A, "elementLocked", true),
            set(B, "elementLocked", true),
            set(C, "elementLocked", true),
          ],
        },
      },
    ]);
    expectOneCommit(h.fake, 0, "Lock");
    expect(h.selection()).toEqual([G, C]);
    expect(
      OBJECT_KEYBINDINGS.filter((k) => k.command === "paged.object.lock").map(
        (k) => k.key,
      ),
    ).toEqual(["cmd+l", "ctrl+l"]);
    expect(OBJECT_MENU_ITEMS.map((m) => routeAddress(m))).toEqual(
      expect.arrayContaining([
        "Object/Lock",
        "Object/Unlock all on spread",
        "Object/Hide",
        "Object/Show all on spread",
      ]),
    );
  });

  test("Hide: the selection is hidden in one batch and leaves the selection", async () => {
    covers("command:paged.object.hide");
    const h = objects({ tree: flat(), selection: [A, B] });
    await h.invoke("paged.object.hide");
    expect(h.fake.mutations()).toEqual([
      {
        op: "batch",
        args: {
          label: "Hide",
          ops: [
            set(A, "elementVisible", false),
            set(B, "elementVisible", false),
          ],
        },
      },
    ]);
    expectOneCommit(h.fake, 0, "Hide");
    expect(h.selection()).toEqual([]);
  });

  test("Lock or Hide with nothing selected sends nothing", async () => {
    covers("command:paged.object.lock", "command:paged.object.hide");
    for (const command of ["paged.object.lock", "paged.object.hide"]) {
      const h = objects({ tree: flat(), selection: [] });
      await h.invoke(command);
      expectNoCommit(h.fake, 0, command);
    }
  });

  test("Unlock all on spread: only the locked items of the spread in view, one step", async () => {
    covers("command:paged.object.unlockAllOnSpread");
    const h = objects({
      tree: flat(),
      selection: [],
      pageInView: "p1",
      geometry: (e) =>
        key(e) === "oval:uC" ? onSpread("s2", "p2")(e) : onSpread("s1")(e),
      properties: {
        "rectangle:uA": flags(false, true),
        "rectangle:uB": flags(true, true),
        "oval:uC": flags(true, true),
      },
    });
    await h.invoke("paged.object.unlockAllOnSpread");
    // C is locked too, but on another spread.
    expect(h.fake.mutations()).toEqual([
      named("Unlock all on spread", set(B, "elementLocked", false)),
    ]);
    expectOneCommit(h.fake, 0, "Unlock all on spread");
  });

  test("Show all on spread: the hidden items of the selection's spread; none hidden is no step", async () => {
    covers("command:paged.object.showAllOnSpread");
    const h = objects({
      tree: flat(),
      selection: [B],
      geometry: onSpread("s1"),
      properties: {
        "rectangle:uA": flags(false, false),
        "rectangle:uB": flags(false, true),
        "oval:uC": flags(false, false),
      },
    });
    await h.invoke("paged.object.showAllOnSpread");
    expect(h.fake.mutations()).toEqual([
      {
        op: "batch",
        args: {
          label: "Show all on spread",
          ops: [set(A, "elementVisible", true), set(C, "elementVisible", true)],
        },
      },
    ]);
    const none = objects({
      tree: flat(),
      selection: [B],
      geometry: onSpread("s1"),
      properties: {
        "rectangle:uA": flags(false, true),
        "rectangle:uB": flags(false, true),
        "oval:uC": flags(false, true),
      },
    });
    await none.invoke("paged.object.showAllOnSpread");
    expectNoCommit(none.fake, 0, "Show all on spread");
  });
});

describe("inside an edit context the object verbs do not apply", () => {
  const ALL = [
    "paged.object.bringToFront",
    "paged.object.bringForward",
    "paged.object.sendBackward",
    "paged.object.sendToBack",
    "paged.object.group",
    "paged.object.ungroup",
    "paged.object.selectParentGroup",
    "paged.object.delete",
    "paged.object.nudgeLeft",
    "paged.object.nudgeRight",
    "paged.object.nudgeUp",
    "paged.object.nudgeDown",
    "paged.object.nudgeLeftLarge",
    "paged.object.nudgeRightLarge",
    "paged.object.nudgeUpLarge",
    "paged.object.nudgeDownLarge",
    "paged.object.makeClippingMask",
    "paged.object.releaseClippingMask",
    "paged.object.lock",
    "paged.object.unlockAllOnSpread",
    "paged.object.hide",
    "paged.object.showAllOnSpread",
  ];

  test("through the registry: every verb refuses silently (its `when` is false)", async () => {
    covers(
      "command:paged.object.bringToFront",
      "command:paged.object.bringForward",
      "command:paged.object.sendBackward",
      "command:paged.object.sendToBack",
      "command:paged.object.group",
      "command:paged.object.ungroup",
      "command:paged.object.selectParentGroup",
      "command:paged.object.delete",
      "command:paged.object.nudgeLeft",
      "command:paged.object.nudgeRight",
      "command:paged.object.nudgeUp",
      "command:paged.object.nudgeDown",
      "command:paged.object.nudgeLeftLarge",
      "command:paged.object.nudgeRightLarge",
      "command:paged.object.nudgeUpLarge",
      "command:paged.object.nudgeDownLarge",
      "command:paged.object.makeClippingMask",
      "command:paged.object.releaseClippingMask",
      "command:paged.object.lock",
      "command:paged.object.unlockAllOnSpread",
      "command:paged.object.hide",
      "command:paged.object.showAllOnSpread",
    );
    for (const command of ALL) {
      const h = objects({
        tree: flat(),
        selection: [A, B],
        editContext: { type: "sheet" },
      });
      await h.invoke(command);
      expect({ command, sent: h.fake.mutations() }).toEqual({
        command,
        sent: [],
      });
      expect(h.reports).toEqual([]);
    }
  });

  test("a shortcut that reaches the runner anyway is told why, in words", async () => {
    covers("command:paged.object.group");
    const h = objects({
      tree: flat(),
      selection: [A, B],
      editContext: { type: "vectorGraphic" },
    });
    await groupSelection(h.deps);
    expect(h.fake.mutations()).toEqual([]);
    expect(h.reports).toEqual([
      [
        "info",
        "Group arranges page items, and you are editing inside a vectorGraphic. Leave the frame (Esc) to arrange it in the document.",
      ],
    ]);
  });

  // SH-8 (UX F-14), fixed (ADR 249): with nothing selected every verb was
  // enabled and did nothing. Each command's own `when` now asks for a
  // selection, so the menu greys it, the palette hides it and its key is
  // quiet; the menu reads the command's `when` (entryApplies).
  test("SH-8 (F-14): with nothing selected no Object verb applies", () => {
    covers(
      "command:paged.object.bringToFront",
      "command:paged.object.group",
      "command:paged.object.delete",
      "command:paged.object.nudgeLeft",
      "command:paged.object.makeClippingMask",
    );
    const h = objects({ tree: flat(), selection: [] });
    const commands = buildObjectCommands({} as never);
    const state = h.state;
    // Only the spread-wide verbs apply: they act on the spread, not on a
    // selection (ADR 251).
    expect(
      commands.filter((c) => isEnabled(c.when, () => state)).map((c) => c.id),
    ).toEqual([
      "paged.object.unlockAllOnSpread",
      "paged.object.showAllOnSpread",
    ]);
    const selected = objects({ tree: flat(), selection: [A] });
    expect(commands.every((c) => isEnabled(c.when, () => selected.state))).toBe(
      true,
    );
  });

  test("a text caret or path-edit mode takes Delete and the nudges, not the arrange verbs", async () => {
    covers(
      "command:paged.object.delete",
      "command:paged.object.nudgeLeft",
      "command:paged.object.bringToFront",
    );
    const caret = {
      editContext: null,
      contentSelection: {
        contentSelection: { storyId: "uS", start: 0, end: 0 },
      },
    };
    // Path-edit mode is entered on a selected path; the keys are a
    // point's once one is chosen.
    const pathEdit = {
      editContext: null,
      selection: {
        pathEditMode: true,
        selectedAnchors: [0],
        elementSelection: [A],
      },
    };
    expect(objectVerbApplies(caret)).toBe(false);
    expect(objectVerbApplies(pathEdit)).toBe(false);
    expect(objectVerbApplies({})).toBe(true);
    for (const state of [caret, pathEdit]) {
      const h = objects({ tree: flat(), selection: [A] });
      Object.assign(h.state, state);
      await h.invoke("paged.object.delete");
      await h.invoke("paged.object.nudgeLeft");
      expect(h.fake.mutations()).toEqual([]);
      // Arrange is still offered with a caret: it reads `notInsideAnEditContext`.
      await h.invoke("paged.object.bringToFront");
      expect(h.fake.mutations()).toHaveLength(1);
    }
  });

  test("AC-OBJ-27, amended: until a point is chosen Delete and the nudges are the object's, Lock and Hide still wait", async () => {
    covers("command:paged.object.delete", "command:paged.object.nudgeLeft");
    const h = objects({
      tree: flat(),
      selection: [A],
      geometry: (id) => ({
        id,
        pageId: "p1",
        bounds: [0, 0, 10, 10],
        itemTransform: null,
      }),
    });
    Object.assign(h.state, {
      selection: {
        ...(h.state as { selection: object }).selection,
        pathEditMode: true,
        selectedAnchors: [],
        elementSelection: [A],
      },
    });
    await h.invoke("paged.object.lock");
    await h.invoke("paged.object.hide");
    expect(h.fake.mutations()).toEqual([]);
    await h.invoke("paged.object.nudgeLeft");
    expect(h.fake.mutations()).toHaveLength(1);
  });

  test("the keys yield to the Page tool (Delete) and to a drag in progress (arrows)", () => {
    covers("command:paged.object.delete", "command:paged.object.nudgeRight");
    expect(
      deleteKeyApplies({ tool: { effectiveTool: "paged.tool.page" } }),
    ).toBe(false);
    expect(
      deleteKeyApplies({ tool: { effectiveTool: "paged.tool.select" } }),
    ).toBe(true);
    // WP7.2 — the Mesh tool and the freeform Gradient tool remove their
    // selected point with the keys; the Linear gradient tool does not.
    expect(
      deleteKeyApplies({ tool: { effectiveTool: "paged.tool.mesh" } }),
    ).toBe(false);
    const gradient = (mode: string) => ({
      tool: { effectiveTool: "paged.tool.gradientSwatch" },
      toolSettings: { getValue: () => mode },
    });
    expect(deleteKeyApplies(gradient("freeformPoints"))).toBe(false);
    expect(deleteKeyApplies(gradient("freeformLines"))).toBe(false);
    expect(deleteKeyApplies(gradient("linear"))).toBe(true);
    // While the Pen draws, the selection is the path drawn before.
    const pen = (path?: string) => ({
      tool: { effectiveTool: "paged.tool.pen" },
      toolSettings: { getValue: () => path },
    });
    for (const applies of [deleteKeyApplies, nudgeKeyApplies]) {
      expect(applies(pen("2 points"))).toBe(false);
      expect(applies(pen())).toBe(true);
    }
    expect(
      nudgeKeyApplies({
        overlaySignals: { toolPreview: { rect: [0, 0, 1, 1] } },
      }),
    ).toBe(false);
    // The marks a tool keeps on the canvas are no drawing; a press is.
    for (const tool of ["freeTransform", "page", "gradientSwatch", "rotate"]) {
      const resting = (session: unknown) => ({
        tool: { effectiveTool: `paged.tool.${tool}` },
        overlaySignals: { toolPreview: { rect: [0, 0, 1, 1] } },
        interactions: { current: () => session },
      });
      expect(nudgeKeyApplies(resting(null))).toBe(true);
      expect(nudgeKeyApplies(resting({ transient: false }))).toBe(false);
      // A loaded cursor is no press.
      expect(nudgeKeyApplies(resting({ transient: true }))).toBe(true);
    }
    const dragging = { interactions: { current: () => ({}) } };
    expect(deleteKeyApplies(dragging)).toBe(false);
    expect(
      nudgeKeyApplies({ overlaySignals: { marqueeRect: [0, 0, 1, 1] } }),
    ).toBe(false);
    expect(
      nudgeKeyApplies({
        overlaySignals: { toolPreview: null, marqueeRect: null },
      }),
    ).toBe(true);
  });
});
