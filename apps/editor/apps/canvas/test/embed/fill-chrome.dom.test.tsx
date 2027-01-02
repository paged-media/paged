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

// What a customer's editor shows around the page (editor ADR 274,
// amendment of 2026-12-30), over the real engine with the app's canvas:
// the template-fill preset with a host's Submit. Undo and Redo are grey
// until there is a step, Submit is the filled button and shares the
// header's row, the document row says the save state in words and draws no
// divider around nothing, and its views tick the one in use.

import { act, fireEvent } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

import { gestureFixture, GESTURE_TARGETS } from "@paged-media/test-kit";
import {
  createEditorScope,
  memoryStorage,
  resolveProfile,
  setEditorStorage,
  type RegionItem,
} from "@paged-media/shell";

import { hostCommands } from "../../src/app/instance";
import {
  APP_MENU_ITEMS,
  buildAppCommands,
  type AppCommandHandlers,
} from "../../src/commands/app";
import { onDocumentStepsChange } from "../../src/commands/app/undo-steps";
import {
  buildViewCommands,
  VIEW_MENU_ITEMS,
  type ViewCommandHandlers,
} from "../../src/commands/view-commands";
import { PRESETS } from "../../src/profiles/presets";
import { mountCanvas, type MountedCanvas } from "../tools/canvas-dom";

let c: MountedCanvas | null = null;
afterEach(() => {
  c?.dispose();
  c = null;
});

const SPACER: RegionItem = { kind: "spacer" };
const SUBMIT = "paged.host.submit";
const BACK = "paged.host.back";
const UNDO = "paged.editor.undo";
const REDO = "paged.editor.redo";

/** The preset with these host actions, for an editing role (a filler has
 *  nothing to change in this document), and the app's own Undo and Redo. */
async function mount(actions: readonly RegionItem[]) {
  const { profile } = resolveProfile(
    {
      extends: "template-fill",
      role: "editor",
      regions: { "actions-bar": { items: [...actions] } },
    },
    PRESETS,
  );
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  c = await mountCanvas(gestureFixture("targets"), { profile, scope });
  const editor = c;
  const { client } = editor;
  const { commands, menus } = editor.state.registries;
  await act(async () => {
    for (const command of [
      ...hostCommands({ submit() {}, back() {} }),
      ...buildAppCommands({
        undo: () => void client.undo(),
        redo: () => void client.redo(),
        onUndoStepsChange: (listener) => ({
          dispose: onDocumentStepsChange(client, listener),
        }),
      } as Partial<AppCommandHandlers> as AppCommandHandlers),
    ])
      commands.register(command);
    for (const command of buildViewCommands({} as ViewCommandHandlers))
      commands.register(command);
    for (const route of [...APP_MENU_ITEMS, ...VIEW_MENU_ITEMS])
      menus.register(route);
  });
  await editor.settle();
  return editor;
}

const button = (editor: MountedCanvas, id: string) => {
  const el = editor
    .root()
    .querySelector<HTMLButtonElement>(`[data-region-command="${id}"]`);
  if (!el) throw new Error(`no ${id} button`);
  return el;
};
const greyed = (editor: MountedCanvas, id: string) =>
  button(editor, id).getAttribute("aria-disabled") === "true";

test("the header's Undo and Redo are grey until there is a step to take", async () => {
  const editor = await mount([SPACER, SUBMIT]);
  expect([greyed(editor, UNDO), greyed(editor, REDO)]).toEqual([true, true]);
  expect(button(editor, UNDO).title).toBe("Nothing to undo.");

  const [x, y] = GESTURE_TARGETS.frame.at;
  const on = (dx: number) => ({ page: 0, at: [x + dx, y] as [number, number] });
  await editor.g.down(on(0)).move(on(10)).move(on(30)).up(on(30)).settle();
  expect([greyed(editor, UNDO), greyed(editor, REDO)]).toEqual([false, true]);

  await act(async () => fireEvent.click(button(editor, UNDO)));
  await editor.settle();
  expect([greyed(editor, UNDO), greyed(editor, REDO)]).toEqual([true, false]);
});

test("Submit is the filled button, in the header's row; a bar with its own Back keeps its own", async () => {
  let editor = await mount([SPACER, SUBMIT]);
  const primary = (id: string) =>
    button(editor, id).hasAttribute("data-region-primary");
  expect([primary(SUBMIT), primary(UNDO)]).toEqual([true, false]);
  const rowOf = (id: string) =>
    button(editor, id).closest("[data-dl-region=header-row]");
  expect(rowOf(SUBMIT)).not.toBeNull();
  expect(rowOf(SUBMIT)).toBe(rowOf(UNDO));

  c?.dispose();
  editor = await mount([BACK, SPACER, SUBMIT]);
  expect(rowOf(SUBMIT)).toBeNull();
  expect(
    [
      ...editor
        .root()
        .querySelectorAll("[data-actions-bar] [data-region-command]"),
    ].map((el) => el.getAttribute("data-region-command")),
  ).toEqual([BACK, SUBMIT]);
});

test("the document row says the save state in words, and has a divider only between what it shows", async () => {
  const editor = await mount([SPACER, SUBMIT]);
  const row = editor.root().querySelector(".pg-document-row")!;
  expect(row.querySelector("[data-save-status]")?.textContent).toBe(
    "Not saved yet",
  );
  // Undo and Redo are in the header, so the row has no history; a group
  // with nothing in it is not drawn, nor its divider (globals.css).
  expect(
    [...row.querySelectorAll("[data-row-group]")].map((g) => [
      g.getAttribute("data-row-group"),
      g.matches(":empty"),
    ]),
  ).toEqual([
    ["state", false],
    ["history", true],
    ["views", false],
  ]);
});

test("the views tick the one in use, and Normal leads back from any", async () => {
  const editor = await mount([SPACER, SUBMIT]);
  const { commands } = editor.state.registries;
  const open = async () => {
    const trigger = editor.root().querySelector("[data-dl-proof]")!;
    await act(async () => {
      fireEvent.keyDown(trigger, { key: "Enter" });
    });
    await editor.settle();
    return [...document.querySelectorAll('[role="menuitemcheckbox"]')];
  };
  const ticked = (rows: Element[]) =>
    rows
      .filter((r) => r.getAttribute("aria-checked") === "true")
      .map((r) => r.textContent);
  let rows = await open();
  expect(ticked(rows)).toEqual(["Normal"]);

  await act(async () => {
    await commands.invoke("paged.view.toggleScreenPreview");
  });
  await editor.settle();
  rows = [...document.querySelectorAll('[role="menuitemcheckbox"]')];
  if (rows.length === 0) rows = await open();
  expect(ticked(rows)).toEqual(["Proof view"]);

  await act(async () => {
    fireEvent.click(rows.find((r) => r.textContent === "Normal")!);
  });
  await editor.settle();
  expect(ticked(await open())).toEqual(["Normal"]);
});

test("a host that takes the proof view or the tools away loses nothing else", async () => {
  const editor = await mount([SPACER, SUBMIT]);
  const { features } = editor.state.registries;
  const proof = () => editor.root().querySelector("[data-dl-proof]") !== null;
  await act(async () => {
    features.disable("command:paged.view.toggleScreenPreview");
    features.disable("tool:*");
  });
  await editor.settle();
  expect(proof()).toBe(true);
  // Space holds the Hand: the way about the page is no tool of the rail's.
  const space = (type: "keyDown" | "keyUp") =>
    act(async () => {
      fireEvent[type](editor.host(), { key: " ", code: "Space" });
    });
  const before = editor.state.paged.tool.effectiveTool;
  await space("keyDown");
  expect(editor.state.paged.tool.effectiveTool).toBe("paged.tool.hand");
  await space("keyUp");
  expect(editor.state.paged.tool.effectiveTool).toBe(before);
});
