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

// A blank workbook on the real engine for the tests of what a person does to
// cells: cells by their A1 address, keys as the grid gets them, and a
// clipboard another program can write to.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ClipboardPayload } from "@paged-media/plugin-api";

import { cellOfA1 } from "../../sheet-host-model/src";
import { createWorkbookSession, type WorkbookSession } from "../src/session";
import { fakeBundleHost } from "./fake-host";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ENGINE_BUILT = existsSync(
  join(HERE, "..", "bin", "sheet_js_bg.wasm"),
);

/** Lets a copy or a paste finish: the clipboard answers later. */
export const settled = () => new Promise((r) => setTimeout(r, 2));

const at = (a1: string) => {
  const cell = cellOfA1(a1);
  if (!cell) throw new Error(`not a cell: ${a1}`);
  return cell;
};

const COMMAND: Record<string, { key: string; metaKey: true }> = {
  cut: { key: "x", metaKey: true },
  copy: { key: "c", metaKey: true },
  paste: { key: "v", metaKey: true },
  undo: { key: "z", metaKey: true },
};

export interface Cells {
  s: WorkbookSession;
  clip: { payload: ClipboardPayload | null };
  /** Enter `text` through the API, on sheet `sheet`. */
  set(cells: Record<string, string>, sheet?: number): void;
  input(a1: string, sheet?: number): string;
  inputs(a1s: string, sheet?: number): string[];
  shown(a1: string, sheet?: number): string;
  select(a1: string, to?: string): void;
  /** One key, or the shortcut of that name; waits for the clipboard. */
  press(...keys: string[]): Promise<void>;
  /** Type `text` into the active cell and press `key`. */
  type(text: string, key?: string): void;
  active(): string | null;
}

/** `detached`: a workbook that is a document of its own (the default). */
export async function openCells(detached = true): Promise<Cells> {
  const clip: Cells["clip"] = { payload: null };
  const host = fakeBundleHost({
    log: { debug() {}, info() {}, warn() {}, error() {} },
    supports: () => false,
    document: {},
    clipboard: {
      read: async () => clip.payload,
      write: async (p: ClipboardPayload) => void (clip.payload = p),
    },
  });
  const s = createWorkbookSession(host, { detached });
  await s.newWorkbook();
  s.showWorksheet(() => {}, { wPt: 600, hPt: 400 });
  const engine = () => s.state().engine!;
  const cells: Cells = {
    s,
    clip,
    set(values, sheet = 0) {
      for (const [a1, text] of Object.entries(values)) {
        const { row, col } = at(a1);
        if (!s.editCell(sheet, row, col, text))
          throw new Error(`${a1} refused ${text}`);
      }
    },
    input(a1, sheet = 0) {
      const { row, col } = at(a1);
      return engine().getCellInput(sheet, row, col);
    },
    inputs: (a1s, sheet = 0) =>
      a1s.split(" ").map((a1) => cells.input(a1, sheet)),
    shown(a1, sheet = 0) {
      const { row, col } = at(a1);
      return engine().getCellDisplay(sheet, row, col);
    },
    select(a1, to) {
      const from = at(a1);
      s.selectCell(from.row, from.col);
      if (!to) return;
      const end = at(to);
      s.extendSelection(end.row, end.col);
    },
    async press(...keys) {
      for (const key of keys) {
        s.handleGridKey(COMMAND[key] ?? { key });
        await settled();
      }
    },
    type(text, key = "Enter") {
      s.beginCellEdit(text, "enter");
      s.handleGridKey({ key });
    },
    active() {
      const cell = s.activeCell();
      if (!cell) return null;
      return engine().cellAddress?.(0, cell.row, cell.col) ?? null;
    },
  };
  return cells;
}
