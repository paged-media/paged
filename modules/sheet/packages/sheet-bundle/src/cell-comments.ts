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

// The comments of a workbook that is a document of its own (sheet ADR 546).
// The workbook has them, as Excel's threaded comments, and each change is a
// step of its one history. In a placed workbook the document has them
// (comments-model.ts).

import type { BundleHost } from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import { CARDS } from "./messages";
import type { SheetComments } from "./comments-model";
import type { CellThreadInfo, SheetEngine } from "./engine";
import type { ThreadEdit } from "./engine-objects";
import type { FormatStep } from "./document-memory";
import type { SessionResult } from "./session-state";

/** Who writes the comments here, as the person named themselves. */
const AUTHOR_KEY = "comments.author";

/** The comments of the active cell. */
export interface CellComments {
  thread(): CellThreadInfo | null;
  /** The cell's note, which Excel had before comments were threads. */
  note(): { author: string; text: string } | null;
  /** The name comments are written under; empty until one is given. */
  author(): string;
  setAuthor(name: string): void;
  /** Start the cell's thread, or answer it. */
  say(text: string): SessionResult;
  reword(id: string, text: string): SessionResult;
  /** Delete a comment; the first one takes the thread with it. */
  delete(id: string): SessionResult;
  resolve(done: boolean): SessionResult;
}

export interface CellCommentsDeps {
  host: BundleHost;
  engine(): SheetEngine | null;
  /** The sheet and the cell the selection starts in. */
  at(): { sheet: number; row: number; col: number } | null;
  /** Make a change of the workbook that is one undo step; what it throws is
   *  the answer's message. */
  change(run: (engine: SheetEngine) => void): SessionResult;
}

export function cellComments(
  deps: CellCommentsDeps,
): SheetComments & { cell: CellComments } {
  const { host } = deps;
  const author = () => host.storage.get<string>(AUTHOR_KEY)?.trim() ?? "";

  const threadAt = (at: ReturnType<CellCommentsDeps["at"]>) =>
    (at &&
      deps
        .engine()
        ?.listThreads?.(at.sheet)
        .find((x) => x.row === at.row && x.col === at.col)) ??
    null;

  const edit = (sheet: number, e: ThreadEdit): SessionResult =>
    deps.change((engine) => {
      if (!engine.editThread) throw new Error("this engine keeps no comments");
      if (!engine.editThread(sheet, e))
        throw new Error("the comment is not there any more");
    });

  const say = (
    at: { sheet: number; row: number; col: number },
    text: string,
    by = author(),
  ) =>
    edit(at.sheet, {
      op: "say",
      row: at.row,
      col: at.col,
      text: text.trim(),
      author: by || t(CARDS.nobody),
      now: Date.now(),
      seed: Math.floor(Math.random() * 0xffffffff),
    });

  const here = (
    run: (at: NonNullable<ReturnType<typeof deps.at>>) => SessionResult,
  ) => {
    const at = deps.at();
    return at ? run(at) : { ok: false as const, message: "no cell is active" };
  };

  return {
    cell: {
      thread: () => threadAt(deps.at()),
      note() {
        const at = deps.at();
        const all = deps.engine()?.listComments() ?? [];
        const own = all.find(
          (c) =>
            !c.threaded &&
            c.sheet === at?.sheet &&
            c.row === at.row &&
            c.col === at.col,
        );
        return own ? { author: own.author, text: own.text } : null;
      },
      author,
      setAuthor: (name) => host.storage.set(AUTHOR_KEY, name.trim()),
      say: (text) => here((at) => say(at, text)),
      reword: (id, text) =>
        here((at) => edit(at.sheet, { op: "reword", id, text: text.trim() })),
      delete: (id) => here((at) => edit(at.sheet, { op: "delete", id })),
      resolve: (done) =>
        here((at) =>
          edit(at.sheet, { op: "resolve", row: at.row, col: at.col, done }),
        ),
    },
    sync: async () => {},
    async startThread({ sheet, row, col, text, author: by }) {
      if (!text.trim()) return { ok: false, reason: "no text" };
      const r = say({ sheet, row, col }, text, by?.name);
      if (!r.ok) return { ok: false, reason: r.message };
      const threadId = threadAt({ sheet, row, col })?.comments[0]?.id ?? "";
      return { ok: true, threadId };
    },
    reset() {},
    dispose() {},
  };
}

/** The step of a change to a cell's note: the note before it and after
 *  (absent: none), for the undo and the redo (W2.3). Null for an engine
 *  without notes. */
export function noteStepAt(
  engine: SheetEngine,
  at: { sheet: number; row: number; col: number },
): (() => FormatStep) | null {
  if (!engine.setNote || !engine.deleteNote) return null;
  const note = () =>
    engine
      .listComments()
      .find(
        (c) => c.sheet === at.sheet && c.row === at.row && c.col === at.col,
      ) ?? null;
  const put = (e: SheetEngine, n: ReturnType<typeof note>) => {
    if (n) e.setNote!(at.sheet, at.row, at.col, n.author, n.text);
    else e.deleteNote!(at.sheet, at.row, at.col);
  };
  const before = note();
  return () => {
    const after = note();
    return { undo: (e) => put(e, before), redo: (e) => put(e, after) };
  };
}
