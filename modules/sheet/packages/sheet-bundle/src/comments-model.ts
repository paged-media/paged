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

// An Excel workbook's threaded comments in the host's one comment model
// (engine ADR 1055; sheet ADR 528 for the workbook side). A thread on a cell
// is an engine comment thread anchored `Cell { item, address }`: `item` is
// the sheet frame that shows the cell, `address` is `Sheet1!B3`.
//
// The workbook (the engine session, saved as the document's container part)
// is the truth for the xlsx; the document's threads are what the host's
// Comments panel reads and writes. What moved on either side since the two
// last agreed is worked out by the sheet engine (`settleThreads`, the crate
// `sheet-file`, module `page::threads`), the same for a document without an
// editor: it writes the workbook's side and answers the document's. The
// controller here says when, reads the document and applies the answer.
//
// The host panel itself starts item, page and text threads, not cell ones; a
// thread on a cell comes from the "New comment" command (`startThread`). A
// cell whose frame is deleted becomes orphaned by the engine's own rule; the
// workbook keeps the thread.

import type {
  BundleHost,
  CommentAuthor,
  ElementId,
} from "@paged-media/plugin-api";

import {
  cellOfA1,
  HEADING_INDEX,
  parseBinding,
  rectOfA1,
  type LoweredContent,
} from "../../sheet-host-model/src";
import type { AgreedThreads, SheetEngine, ThreadFrame } from "./engine";
import { shownBy } from "./former";

/** One row of the engine's `comments` collection, as far as it is read here. */
interface CommentRow {
  id: string;
  parentId?: string | null;
  anchor?: { kind: string; item?: string; address?: string } | null;
}

// -- addresses ---------------------------------------------------------------

/** The sheet name and zero-based cell an address names, or null. */
function parseAddress(
  address: string,
): { sheet: string; row: number; col: number } | null {
  const bang = address.lastIndexOf("!");
  if (bang <= 0) return null;
  let sheet = address.slice(0, bang);
  if (sheet.startsWith("'") && sheet.endsWith("'") && sheet.length >= 2) {
    sheet = sheet.slice(1, -1).replaceAll("''", "'");
  }
  const cell = cellOfA1(address.slice(bang + 1));
  return cell ? { sheet, ...cell } : null;
}

/** The corners of an A1 range (`B2:D9`, `C3`), or null. */
function parseRange(
  range: string,
): { r0: number; c0: number; r1: number; c1: number } | null {
  const r = rectOfA1(range);
  return r && { r0: r.top, c0: r.left, r1: r.bottom, c1: r.right };
}

/** Whether an A1 range holds the cell. */
function shows(range: string, row: number, col: number): boolean {
  const r = parseRange(range);
  return !!r && row >= r.r0 && row <= r.r1 && col >= r.c0 && col <= r.c1;
}

// -- where an address points ----------------------------------------------------

/** What the comment-anchor door answers: `[x, y, w, h]` in points from the
 *  frame's top-left, and the address as the user knows it. */
export interface AnchorGeometry {
  rect: [number, number, number, number];
  label: string;
}

/** A sheet frame as the resolver reads it: the sheet it shows, the table the
 *  page holds (tracks in order: printed headings, frozen rows, the window)
 *  and the room the frame's content box gives it. */
export interface ResolvableFrame {
  sheetName: string;
  content: LoweredContent;
  /** The content box (pt); a cell below or right of it is not shown. */
  box?: { widthPt: number; heightPt: number };
  /** False for a frame that continues a chain: its rows start elsewhere. */
  head?: boolean;
}

/**
 * The rectangle of `address` in a frame's table, in points from its top-left.
 * The table's own tracks are the truth: hidden rows and columns are not in
 * it (they take no room), a frozen row sits where the table puts it, the
 * printed headings take their strip, and a cell outside the window the
 * table shows is simply absent. A range answers the rectangle of its cells
 * that are shown. Null when the address is not `Sheet!A1[:B2]`, names
 * another sheet than the frame's, or no cell of it is shown.
 */
export function anchorGeometry(
  address: string,
  frame: ResolvableFrame,
): AnchorGeometry | null {
  const bang = address.lastIndexOf("!");
  if (bang <= 0 || frame.head === false) return null;
  const first = address.slice(bang + 1).split(":")[0] ?? "";
  const parsed = parseAddress(`${address.slice(0, bang)}!${first}`);
  const range = parseRange(address);
  if (!parsed || !range || parsed.sheet !== frame.sheetName) return null;

  let x = 0;
  let x0: number | null = null;
  let x1 = 0;
  for (const col of frame.content.cols) {
    if (
      col.index !== HEADING_INDEX &&
      col.index >= range.c0 &&
      col.index <= range.c1
    ) {
      x0 ??= x;
      x1 = x + col.widthPt;
    }
    x += col.widthPt;
  }
  let y = 0;
  let y0: number | null = null;
  let y1 = 0;
  for (const row of frame.content.rows) {
    if (
      row.index !== HEADING_INDEX &&
      row.index >= range.r0 &&
      row.index <= range.r1
    ) {
      y0 ??= y;
      y1 = y + row.heightPt;
    }
    y += row.heightPt;
  }
  if (x0 === null || y0 === null) return null;
  // Beyond the content box the cell is not on the page (the engine flows
  // the rest to the next frame of a chain, or the window ends there).
  if (frame.box && (x0 >= frame.box.widthPt || y0 >= frame.box.heightPt))
    return null;
  return {
    rect: [x0, y0, x1 - x0, y1 - y0],
    label: address,
  };
}

// -- the controller ------------------------------------------------------------------

export interface SheetCommentsDeps {
  host: BundleHost;
  /** The session's engine, or null before a workbook is loaded. */
  engine(): SheetEngine | null;
  /** A document write the session attributes to itself. */
  ownWrite<T>(write: () => Promise<T>): Promise<T>;
  /** The workbook changed: queue its save. */
  edited(): void;
  /** A reconcile is work in the document (`holdDocument`). */
  run?<T>(work: Promise<T>): Promise<T>;
  /** Ids for new workbook comments (a test fixes them). */
  seed?(): number;
  now?(): Date;
}

export interface SheetComments {
  /** Reconcile now (coalesced with one in flight). */
  sync(): Promise<void>;
  /** Start a thread on a workbook cell through the comments door and have
   *  the workbook take it. `prefer` is the frame to pin it to (the entered
   *  one) when it shows the sheet. A cell that has a thread takes the text
   *  as a reply. */
  startThread(at: {
    sheet: number;
    row: number;
    col: number;
    text: string;
    prefer?: string | null;
    author?: CommentAuthor;
  }): Promise<{ ok: true; threadId: string } | { ok: false; reason: string }>;
  /** Another document is open, or a workbook was restored with it: forget
   *  the last reconcile.
   *  (An import keeps it, so the threads of the workbook it replaces are
   *  deleted from the document.) */
  reset(): void;
  dispose(): void;
}

export function createSheetComments(deps: SheetCommentsDeps): SheetComments {
  const { host } = deps;
  let agreed: AgreedThreads = {};
  let running: Promise<void> | null = null;
  let again = false;
  let disposed = false;
  // A workbook without threads and a document without theirs: nothing can
  // appear on either side until a workbook loads, so document changes cost
  // nothing here (the engine is not asked, the comments are not read).
  let idle = false;
  // The next reconcile reads the document even when both sides were idle: a
  // thread was started in the document.
  let probe = false;

  const rows = async (): Promise<CommentRow[]> => {
    const all: unknown = await host.document.collection("comments" as never);
    return Array.isArray(all) ? (all as CommentRow[]) : [];
  };

  /** The threads of the workbook: each one's id, its sheet and its cell. */
  const threads = (engine: SheetEngine) =>
    engine
      .listSheets()
      .flatMap((sheet) => engine.listThreads?.(sheet.id) ?? [])
      .map((t) => ({ ...t, id: t.comments[0]?.id ?? "" }));

  /** The frames that show cells of the workbook. */
  async function frames(engine: SheetEngine): Promise<ThreadFrame[]> {
    const out: ThreadFrame[] = [];
    const ours = shownBy(engine);
    let roots: Awaited<ReturnType<BundleHost["document"]["tree"]>>;
    try {
      roots = await host.document.tree();
    } catch {
      return out;
    }
    const ids: string[] = [];
    const walk = (nodes: typeof roots) => {
      for (const n of nodes) {
        if (n.id?.kind === "textFrame" && typeof n.id.id === "string")
          ids.push(n.id.id);
        if (n.children) walk(n.children);
      }
    };
    walk(roots);
    for (const id of ids) {
      try {
        const b = parseBinding(
          await host.document.getMetadata?.({
            kind: "textFrame",
            id,
          } as ElementId),
        );
        if (b && ours(b.data, id))
          out.push({ id, sheet: b.data.sheet, range: b.data.range });
      } catch {
        /* unreadable metadata is not a binding */
      }
    }
    return out;
  }

  async function apply(ops: readonly unknown[]): Promise<boolean> {
    if (ops.length === 0) return true;
    const m = { op: "batch", args: { ops } } as unknown as Parameters<
      BundleHost["document"]["mutate"]
    >[0];
    const res = await deps.ownWrite(() => host.document.mutate(m));
    if (!res.applied) {
      host.log.warn("sheet comments: the document refused", res.error);
      return false;
    }
    return true;
  }

  async function once(): Promise<void> {
    const engine = deps.engine();
    if (!engine?.settleThreads || !engine.agreedThreads) return;
    const own = threads(engine);
    const probing = probe;
    probe = false;
    if (own.length === 0 && Object.keys(agreed).length === 0 && !probing) {
      idle = true;
      return;
    }
    idle = false;
    const current = await rows();
    // The frames are read only when the document lacks a thread.
    const there = new Set(current.map((r) => r.id));
    const settled = engine.settleThreads({
      rows: current,
      agreed,
      frames: own.some((t) => !there.has(t.id)) ? await frames(engine) : [],
      now: (deps.now?.() ?? new Date()).getTime(),
      seed: deps.seed?.() ?? Math.floor(Math.random() * 0xffffffff),
    });
    for (const why of settled.refused)
      host.log.warn("sheet comments: the workbook refused", why);
    if (settled.changed) deps.edited();
    if (!(await apply(settled.ops))) return;
    agreed = engine.agreedThreads(settled.ops.length ? await rows() : current);
    idle = threads(engine).length === 0 && Object.keys(agreed).length === 0;
  }

  function sync(): Promise<void> {
    if (disposed) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          try {
            await once();
          } catch (err) {
            host.log.debug("sheet comments: sync failed", err);
          }
        } while (again && !disposed);
      } finally {
        running = null;
      }
    })();
    void deps.run?.(running);
    return running;
  }

  const sub = host.document.onDidChange(() => {
    if (!idle) void sync();
  });

  async function startThread(at: {
    sheet: number;
    row: number;
    col: number;
    text: string;
    prefer?: string | null;
    author?: CommentAuthor;
  }): Promise<{ ok: true; threadId: string } | { ok: false; reason: string }> {
    const engine = deps.engine();
    const sheet = engine?.listSheets().find((x) => x.id === at.sheet);
    if (!engine || !sheet) return { ok: false, reason: "no workbook" };
    const text = at.text.trim();
    if (!text) return { ok: false, reason: "no text" };
    const existing = threads(engine).find(
      (t) => t.sheet === at.sheet && t.row === at.row && t.col === at.col,
    );
    let r: Awaited<ReturnType<BundleHost["comments"]["startThread"]>>;
    let threadId: string;
    if (existing) {
      // One thread per cell, as in Excel: the text joins it.
      const rep = await host.comments.reply(existing.id, text, at.author);
      if (!rep.ok) return rep;
      threadId = existing.id;
    } else {
      const showing = (await frames(engine)).filter(
        (f) => f.sheet === sheet.name,
      );
      const item = (
        showing.find((f) => f.id === at.prefer) ??
        showing.find((f) => shows(f.range, at.row, at.col)) ??
        showing[0]
      )?.id;
      const address = engine.cellAddress?.(at.sheet, at.row, at.col);
      if (!item || !address)
        return { ok: false, reason: "no frame shows this sheet" };
      r = await host.comments.startThread(
        {
          kind: "cell",
          item,
          address,
        },
        text,
        at.author,
      );
      if (!r.ok) return r;
      threadId = r.threadId;
    }
    probe = true;
    idle = false;
    await sync();
    return { ok: true, threadId };
  }

  return {
    sync,
    startThread,
    reset() {
      agreed = {};
      idle = false;
    },
    dispose() {
      disposed = true;
      sub.dispose();
    },
  };
}
