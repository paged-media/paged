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

// Object (the Direct Layout brief's 08.04) over the real engine: two frames
// grouped and the group sent backward. The menu row, the object context
// menu and the keyboard run one command each, on the selection, which is
// the group. The four arrow-key nudges are found under Object ▸ Transform
// with their keys beside them.
//
// The study's Text wrap is the group's (engine ADR 1397: a group carries
// its own wrap, which the text around it honours), opened from Object ▸ Text
// wrap with the group selected: DL-08.04 over the same routes.

import { afterEach, describe, expect, test } from "bun:test";
import type { ComponentType } from "react";
import type { ElementId, Mutation, SceneTreeNode } from "@paged-media/client";
import { nativeKey, prettyKey } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { contextRows } from "../../src/commands/context-menus";
import { HOST_MENU_ADDITIONS } from "../../src/commands/menu-migration";
import { TextWrapPanel } from "../../src/panels/type/text-wrap-panel";
import {
  arrangeSelection,
  buildObjectCommands,
  groupSelection,
  nudgeSelection,
  OBJECT_KEYBINDINGS,
  OBJECT_MENU_ITEMS,
  PAGED_OBJECT_GROUP,
  PAGED_OBJECT_NUDGE_DOWN,
  PAGED_OBJECT_NUDGE_LEFT,
  PAGED_OBJECT_NUDGE_RIGHT,
  PAGED_OBJECT_NUDGE_UP,
  PAGED_OBJECT_SEND_BACKWARD,
  type ObjectCommandDeps,
} from "../../src/commands/object";
import { apply } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { addr, set, state, text } from "./support/frames";

afterEach(unmountAll);

/** Back to front: C, then A and B (the two to group). */
interface Scene {
  a: ElementId;
  b: ElementId;
  c: ElementId;
}

/** The ids of the page items beside `id`, bottom first. */
function siblingsOf(tree: SceneTreeNode[], id: ElementId): string[] | null {
  const key = addr(id);
  for (const node of tree) {
    const kids = node.children ?? [];
    if (kids.some((k) => k.id && addr(k.id) === key))
      return kids.filter((k) => k.id).map((k) => addr(k.id!));
    const deeper = siblingsOf(kids, id);
    if (deeper) return deeper;
  }
  return null;
}

const route = (h: PanelHarness<Scene>, path: string) =>
  h.registries.menus.list().find((m) => m.path === path)!;

/** The Object commands, menu rows and keys over two frames A and B and a
 *  frame C behind them, with `panel` mounted (`paged.text-wrap` when it is
 *  the Text wrap panel). */
async function mountObject(
  panel: ComponentType<never>,
  id?: string,
): Promise<{ h: PanelHarness<Scene>; reports: string[] }> {
  const reports: string[] = [];
  const h: PanelHarness<Scene> = await mountPanel(panel, {
    ...(id ? { id } : {}),
    scene: async ({ client, handle }) => {
      const pageId = handle.pageIds[0];
      const frame = async (bounds: number[]) =>
        (
          await apply(client, {
            op: "insertFrame",
            args: { pageId, bounds },
          } as Mutation)
        ).createdId!;
      const c = await frame([60, 60, 260, 260]);
      const a = await frame([72, 72, 172, 172]);
      const b = await frame([120, 120, 220, 220]);
      return { a, b, c };
    },
    registries: (r) => {
      // The app's wiring (register-commands.ts), over this mount.
      const deps: ObjectCommandDeps = {
        client: {
          mutate: (...x) => h.client.mutate(...x),
          sceneTree: () => h.client.sceneTree(),
          setElementSelection: (...x) => h.client.setElementSelection(...x),
          elementGeometry: (...x) => h.client.elementGeometry(...x),
          layers: () => h.client.layers(),
          elementProperties: (...x) => h.client.elementProperties(...x),
        },
        getSelection: () => h.paged.selection.elementSelection,
        setSelection: (ids) => h.select(ids),
        refreshSelectionGeometry: async () => {},
        activeEditContext: () => null,
        report: (_s, m) => void reports.push(m),
      };
      const never = async () => {};
      for (const c of buildObjectCommands({
        bringToFront: () => arrangeSelection(deps, "front"),
        bringForward: () => arrangeSelection(deps, "forward"),
        sendBackward: () => arrangeSelection(deps, "backward"),
        sendToBack: () => arrangeSelection(deps, "back"),
        group: () => groupSelection(deps),
        nudge: (d, large) => nudgeSelection(deps, d, large),
        ungroup: never,
        selectParentGroup: never,
        delete: never,
        makeClippingMask: never,
        releaseClippingMask: never,
        editClippingContents: never,
        lock: never,
        unlockAllOnSpread: never,
        hide: never,
        showAllOnSpread: never,
      }))
        r.commands.register(c);
      for (const row of OBJECT_MENU_ITEMS) r.menus.register(row);
      for (const k of OBJECT_KEYBINDINGS) r.keybindings.register(k);
    },
  });
  return { h, reports };
}

describe("Object", () => {
  test("two frames grouped and the group sent backward: the menu, the context menu and the keyboard act on the group; the four nudges sit under Object ▸ Transform with their arrow keys", async () => {
    covers(
      "command:paged.object.group",
      "command:paged.object.sendBackward",
      "menu:Object/Group",
      "menu:Object/Arrange/Send backward",
      "menu:Object/Transform/Nudge left",
      "menu:Object/Transform/Nudge right",
      "menu:Object/Transform/Nudge up",
      "menu:Object/Transform/Nudge down",
    );
    const { h, reports } = await mountObject(() => null);
    const { a, b, c } = h.scene;

    // Object ▸ Group: the two frames become one group, which is selected.
    await h.select([a, b]);
    await h.act(() =>
      h.registries.commands.invoke(route(h, "Object/Group").command),
    );
    await h.settle();
    expect(route(h, "Object/Group").command).toBe(PAGED_OBJECT_GROUP);
    const [group] = h.paged.selection.elementSelection;
    expect(group?.kind).toBe("group");
    expect(siblingsOf(await h.client.sceneTree(), c)).toEqual([
      addr(c),
      addr(group!),
    ]);

    // Send backward: the menu row, the object context menu and ⌘[ are
    // one command; run once, it moves the group behind C.
    const backward = route(h, "Object/Arrange/Send backward").command;
    expect(backward).toBe(PAGED_OBJECT_SEND_BACKWARD);
    expect(
      contextRows({ kind: "objects", count: 1 }).some(
        (r) => r.command === backward,
      ),
    ).toBe(true);
    expect(
      OBJECT_KEYBINDINGS.filter((k) => k.command === backward).map(
        (k) => k.key,
      ),
    ).toContain("cmd+[");
    await h.act(() => h.registries.commands.invoke(backward));
    await h.settle();
    expect(reports).toEqual([]);
    expect(siblingsOf(await h.client.sceneTree(), c)).toEqual([
      addr(group!),
      addr(c),
    ]);
    expect(h.paged.selection.elementSelection.map(addr)).toEqual([
      addr(group!),
    ]);

    // The four nudges: under Object ▸ Transform, each with its arrow key.
    const keyOf = (command: string) =>
      prettyKey(
        nativeKey(
          OBJECT_KEYBINDINGS.filter((k) => k.command === command).map(
            (k) => k.key,
          ),
        ),
      );
    expect(
      [
        ["Nudge left", PAGED_OBJECT_NUDGE_LEFT],
        ["Nudge right", PAGED_OBJECT_NUDGE_RIGHT],
        ["Nudge up", PAGED_OBJECT_NUDGE_UP],
        ["Nudge down", PAGED_OBJECT_NUDGE_DOWN],
      ].map(([label, command]) => {
        const row = route(h, `Object/Transform/${label}`);
        return [row.command === command, keyOf(command!).length > 0];
      }),
    ).toEqual([
      [true, true],
      [true, true],
      [true, true],
      [true, true],
    ]);
  });
  test("DL-08.04 — two frames grouped, the group sent backward and Text wrap opened from Object: every route targets the group, whose wrap is written and read back, and the four arrow nudges stay under Object ▸ Transform", async () => {
    covers(
      "command:paged.object.group",
      "command:paged.object.sendBackward",
      "menu:Object/Text wrap",
      "panel:paged.text-wrap",
    );
    const { h, reports } = await mountObject(TextWrapPanel, "paged.text-wrap");
    const { a, b, c } = h.scene;
    await h.select([a, b]);
    await h.act(() => h.registries.commands.invoke(PAGED_OBJECT_GROUP));
    await h.settle();
    const [group] = h.paged.selection.elementSelection;
    expect(group?.kind).toBe("group");
    await h.act(() => h.registries.commands.invoke(PAGED_OBJECT_SEND_BACKWARD));
    await h.settle();
    expect(reports).toEqual([]);
    expect(siblingsOf(await h.client.sceneTree(), c)).toEqual([
      addr(group!),
      addr(c),
    ]);

    // Object ▸ Text wrap opens this panel, which edits the group itself.
    expect(
      HOST_MENU_ADDITIONS.find((m) => m.to === "Object/Text wrap")?.command,
    ).toBe("paged.panel.show.paged.text-wrap");
    expect(h.paged.selection.elementSelection.map(addr)).toEqual([
      addr(group!),
    ]);
    expect(state(h, "frameTextWrapMode")).toBe("value");
    const from = h.mark();
    await h.press("frameTextWrapMode", "BoundingBoxTextWrap");
    expect(h.mutations(from)).toEqual([
      set(addr(group!), "frameTextWrapMode", text("BoundingBoxTextWrap")),
    ] as never);
    expect(await h.get(addr(group!), "frameTextWrapMode")).toEqual(
      text("BoundingBoxTextWrap"),
    );
    // The members keep their own (none): the wrap is the group's.
    expect(await h.get(addr(a), "frameTextWrapMode")).toEqual(text(""));

    // The arrow nudges are found under Object ▸ Transform with their keys.
    for (const [label, command] of [
      ["Nudge left", PAGED_OBJECT_NUDGE_LEFT],
      ["Nudge right", PAGED_OBJECT_NUDGE_RIGHT],
      ["Nudge up", PAGED_OBJECT_NUDGE_UP],
      ["Nudge down", PAGED_OBJECT_NUDGE_DOWN],
    ] as const) {
      expect(route(h, `Object/Transform/${label}`).command).toBe(command);
      expect(
        OBJECT_KEYBINDINGS.some((k) => k.command === command && k.key),
      ).toBe(true);
    }
  });
});
