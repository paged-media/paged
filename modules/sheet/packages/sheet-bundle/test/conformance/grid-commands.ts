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

// The commands of an application's Format, View and Sheet menus
// (`src/grid-commands.ts`), once for the unit and once for the headless
// layer: closed without a workbook, the effect on the selection, and one
// journal step that takes it back.

import { expect } from "bun:test";

import type { SheetEnv } from "./env";
import { C, openBook, selectCell, selectRect } from "./scenarios";

type Read = (env: SheetEnv) => unknown;

interface GridCommand {
  says: string;
  /** What is selected first. */
  select?(env: SheetEnv): void;
  read: Read;
  before: unknown;
  after: unknown;
  /** No step takes it back: it changes what is on screen and not the
   *  workbook, or the workbook is a document's, whose journal a change of
   *  its sheets empties (`workbook-history.spec.ts` has the other one). */
  noStep?: true;
  /** Done again, it changes nothing more. */
  ends?: true;
}

const style: Read = (env) => {
  const s = env.session.styleAtTarget();
  return [!!s?.bold, !!s?.italic, !!s?.underline];
};
const merges: Read = (env) => env.session.layout()!.merges;
const frozen: Read = (env) => {
  const l = env.session.layout()!;
  return [l.freezeRows, l.freezeCols];
};
const active: Read = (env) => env.session.state().activeSheet;
const names: Read = (env) => env.session.sheets().map((s) => s.name);

/** A second sheet, and `sheet` on show. */
const two = (sheet: number) => (env: SheetEnv) => {
  env.session.addSheet("Two");
  env.session.setActiveSheet(sheet);
};

export const GRID_COMMANDS: Readonly<Record<string, GridCommand>> = {
  toggleBold: {
    says: "makes the selected cells bold",
    select: (env) => selectRect(env, 1, 0, 2, 1),
    read: style,
    before: [false, false, false],
    after: [true, false, false],
  },
  toggleItalic: {
    says: "makes the selected cells italic",
    select: (env) => selectCell(env, 1, 0),
    read: style,
    before: [false, false, false],
    after: [false, true, false],
  },
  toggleUnderline: {
    says: "underlines the selected cells",
    select: (env) => selectCell(env, 1, 0),
    read: style,
    before: [false, false, false],
    after: [false, false, true],
  },
  mergeSelection: {
    says: "makes one cell of the selection",
    select: (env) => selectRect(env, 1, 0, 1, 1),
    read: (env) => (merges(env) as unknown[]).length,
    before: 0,
    after: 1,
  },
  unmergeSelection: {
    says: "parts a merged cell again",
    select(env) {
      selectRect(env, 1, 0, 1, 1);
      env.session.mergeTarget();
    },
    read: (env) => (merges(env) as unknown[]).length,
    before: 1,
    after: 0,
  },
  toggleFreeze: {
    says: "freezes what is above and left of the active cell",
    select: (env) => selectCell(env, 2, 1),
    read: frozen,
    before: [0, 0],
    after: [2, 1],
  },
  nextSheet: {
    says: "shows the next sheet, and stays on the last",
    select: two(0),
    read: active,
    before: 0,
    after: 1,
    noStep: true,
    ends: true,
  },
  previousSheet: {
    says: "shows the previous sheet, and stays on the first",
    select: two(1),
    read: active,
    before: 1,
    after: 0,
    noStep: true,
    ends: true,
  },
  duplicateSheet: {
    says: "copies the sheet on show and shows the copy",
    select: two(0),
    read: (env) => [names(env), active(env)],
    before: [["book", "Two"], 0],
    after: [["book", "book (2)", "Two"], 1],
    noStep: true,
  },
  moveSheetLeft: {
    says: "puts the sheet on show before the one on its left",
    select: two(1),
    read: (env) => [names(env), active(env)],
    before: [["book", "Two"], 1],
    after: [["Two", "book"], 0],
    noStep: true,
    ends: true,
  },
  moveSheetRight: {
    says: "puts the sheet on show after the one on its right",
    select: two(0),
    read: (env) => [names(env), active(env)],
    before: [["book", "Two"], 0],
    after: [["Two", "book"], 1],
    noStep: true,
    ends: true,
  },
  calculateNow: {
    says: "calculates a workbook that waits to be asked",
    select(env) {
      const { engine } = env.session.state();
      env.session.editCell(0, 4, 1, "=B2+1");
      engine!.setCalcMode?.("manual");
      env.session.editCell(0, 1, 1, "20");
    },
    read: (env) =>
      env.session.state().engine!.objectCommand!(
        "findInSheet",
        { needle: "21", sheet: "book" },
        0,
      ).value,
    before: [],
    after: ["book!B5"],
    noStep: true,
    ends: true,
  },
};

const openOn = (env: SheetEnv, id: string): boolean =>
  (env.command(`${C}.${id}`).when as (s: unknown) => boolean)(null);

export async function gridCommand(env: SheetEnv, id: string): Promise<void> {
  const c = GRID_COMMANDS[id]!;
  const run = async () => {
    await env.command(`${C}.${id}`).handler(env.host.editor, undefined);
    await env.settle();
  };
  expect(openOn(env, id)).toBe(false);
  await openBook(env);
  expect(openOn(env, id)).toBe(true);
  c.select?.(env);
  expect(c.read(env)).toEqual(c.before);
  await run();
  expect(c.read(env)).toEqual(c.after);
  if (c.ends) {
    await run();
    expect(c.read(env)).toEqual(c.after);
  }
  if (c.noStep) return;
  expect(env.editContext().onUndo?.()).toBe(true);
  expect(c.read(env)).toEqual(c.before);
}

/** The active sheet goes, the one after it is shown in its place. */
export async function deleteSheet(env: SheetEnv): Promise<void> {
  const command = env.command(`${C}.deleteSheet`);
  expect(openOn(env, "deleteSheet")).toBe(false);
  await openBook(env);
  await command.handler(env.host.editor, undefined);
  // The only sheet of a workbook stays, and the log says why.
  expect(names(env)).toEqual(["book"]);
  expect(env.logs.some((l) => l.text.includes("deleteSheet:"))).toBe(true);
  two(1)(env);
  await command.handler(env.host.editor, undefined);
  await env.settle();
  expect(names(env)).toEqual(["book"]);
  expect(active(env)).toBe(0);
}
