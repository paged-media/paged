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

// [sheet.comments.threads] Excel threaded comments in the host's one comment
// model (engine ADR 1055; sheet ADR 528): the controller over the sheet
// engine and an in-memory comment store. What the two sides take of each
// other is the engine's (`sheet-file`, `page::threads`), tested there.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type {
  DocumentChangeEvent,
  MutationInput,
} from "@paged-media/plugin-api";

import {
  anchorGeometry,
  createSheetComments,
  type ResolvableFrame,
} from "../src/comments-model";
import { HEADING_INDEX, type LoweredContent } from "../../sheet-host-model/src";
import { bootEngine, type SheetEngine } from "../src/engine";

import { fakeBundleHost } from "./fake-host";

type Mutation = { op: string; args: Record<string, unknown> };

type Store = Array<{
  id: string;
  parent: string | null;
  text: string;
  author: string;
  anchor: unknown;
  source: unknown;
  resolved: boolean;
}>;

/** A document whose one frame shows A1:C5 of the workbook. */
function world(engine: SheetEngine) {
  const store: Store = [];
  let listeners: Array<(e: DocumentChangeEvent) => void> = [];
  let edited = 0;
  let mintId = 0;
  const applyOne = (m: Mutation) => {
    const a = m.args as Record<string, any>;
    if (m.op === "batch") return (a.ops as Mutation[]).forEach(applyOne);
    if (m.op === "setPerson") return;
    if (m.op === "insertCommentThread")
      store.push({
        id: a.comment.id ?? `c-${++mintId}`,
        parent: null,
        text: a.comment.text,
        author: a.comment.author,
        anchor: a.anchor,
        source: a.comment.source,
        resolved: !!a.comment.resolved,
      });
    else if (m.op === "replyComment") {
      store.push({
        id: a.comment.id ?? `c-${++mintId}`,
        parent: a.parentId,
        text: a.comment.text,
        author: a.comment.author,
        anchor: null,
        source: a.comment.source,
        resolved: false,
      });
      store.find((x) => x.id === a.parentId)!.resolved = false;
    } else if (m.op === "editComment")
      store.find((x) => x.id === a.commentId)!.text = a.text;
    else if (m.op === "resolveComment")
      store.find((x) => x.id === a.commentId)!.resolved = a.resolved;
    else if (m.op === "deleteComment") {
      const i = store.findIndex((x) => x.id === a.commentId);
      if (i < 0) throw new Error("no such comment");
      const dead = store[i]!.parent
        ? [store[i]!.id]
        : store
            .filter((x) => x.id === a.commentId || x.parent === a.commentId)
            .map((x) => x.id);
      for (const d of dead)
        store.splice(
          store.findIndex((x) => x.id === d),
          1,
        );
    }
  };
  const host = fakeBundleHost({
    log: { debug() {}, info() {}, warn() {}, error() {} },
    supports: (id: string) => id === "comments@1",
    // The comments door, as far as the controller uses it.
    comments: {
      startThread: async (
        anchor: unknown,
        text: string,
        author?: { name: string },
      ) => {
        const id = `panel-${++mintId}`;
        const res = await host.document.mutate({
          op: "insertCommentThread",
          args: {
            anchor,
            comment: { id, text, author: author?.name ?? "Me" },
          },
        } as never);
        return res.applied
          ? { ok: true, threadId: id, commentId: id }
          : { ok: false, reason: "refused" };
      },
      reply: async (id: string, text: string) => {
        const res = await host.document.mutate({
          op: "replyComment",
          args: { parentId: id, comment: { text, author: "Me" } },
        } as never);
        return res.applied
          ? { ok: true, commentId: "x" }
          : { ok: false, reason: "refused" };
      },
    },
    document: {
      onDidChange: (l: (e: DocumentChangeEvent) => void) => {
        listeners.push(l);
        return {
          dispose: () => void (listeners = listeners.filter((x) => x !== l)),
        };
      },
      tree: async () => [
        {
          id: { kind: "textFrame", id: "f1" },
          kind: "textFrame",
          label: "f1",
          children: [],
        },
      ],
      getMetadata: async () => ({
        v: 2,
        data: {
          sheet: "Sheet1",
          range: "A1:C5",
          contentVersion: 0,
          view: { topLeft: "A1", lock: false },
          print: { headings: false, gridlines: false },
          sizing: "fit",
        },
      }),
      collection: async <T>() => {
        const out: unknown[] = [];
        for (const c of store) {
          const root = c.parent ?? c.id;
          out.push({
            id: c.id,
            parentId: c.parent,
            threadId: root,
            text: c.text,
            author: c.author,
            resolved: store.find((x) => x.id === root)!.resolved,
            anchor: store.find((x) => x.id === root)!.anchor,
            source: c.source,
          });
        }
        return out as readonly T[];
      },
      mutate: async (m: MutationInput) => {
        try {
          applyOne(m as Mutation);
        } catch (err) {
          return { applied: false, error: String(err) };
        }
        for (const l of [...listeners])
          l({ kind: "mutationApplied", pageIds: [] });
        return { applied: true, createdId: null, pageIds: [] };
      },
    },
  });
  const comments = createSheetComments({
    host,
    engine: () => engine,
    ownWrite: (w) => w(),
    edited: () => void (edited += 1),
    seed: () => 7,
  });
  return {
    /** The workbook's threads. */
    threads: () => engine.listThreads!(0),
    store,
    comments,
    edited: () => edited,
    /** A panel action: a mutation plus the change event the host sends. */
    panel: (m: Mutation) => host.document.mutate(m as never),
  };
}

const HERE = dirname(fileURLToPath(import.meta.url));
const WASM = join(HERE, "..", "bin", "sheet_js_bg.wasm");
const FIXTURE = join(
  HERE,
  "..",
  "..",
  "..",
  "corpus/xlsx-corpus/01-minimal.xlsx",
);

type World = ReturnType<typeof world>;

const reply = (w: World, parentId: string, author: string, text: string) =>
  w.panel({
    op: "replyComment",
    args: { parentId, comment: { author, text } },
  });
const edit = (w: World, commentId: string, text: string) =>
  w.panel({ op: "editComment", args: { commentId, text } });
const remove = (w: World, commentId: string) =>
  w.panel({ op: "deleteComment", args: { commentId } });
const resolve = (w: World, commentId: string, resolved: boolean) =>
  w.panel({ op: "resolveComment", args: { commentId, resolved } });
const texts = (w: World) =>
  w.threads().map((t) => t.comments.map((c) => c.text));

describe.skipIf(!existsSync(WASM))("SheetComments", () => {
  let engine: SheetEngine;
  /** Another document of the same workbook: what is said there is what the
   *  workbook has of its own. */
  let excel: World;

  beforeEach(async () => {
    engine = await bootEngine();
    engine.loadXlsx(new Uint8Array(readFileSync(FIXTURE)));
    excel = world(engine);
  });
  afterEach(() => engine.dispose());

  /** A thread on A1 with a reply; the ids of the two. */
  async function thread(): Promise<[string, string]> {
    await excel.comments.startThread({
      sheet: 0,
      row: 0,
      col: 0,
      text: "check this",
      author: { name: "Ann Author" },
    });
    await reply(excel, excel.store[0]!.id, "Bob", "done");
    await excel.comments.sync();
    const ids = excel.threads()[0]!.comments.map((c) => c.id);
    expect(ids).toHaveLength(2);
    return ids as [string, string];
  }

  it("projects the workbook's threads into the document under their GUIDs", async () => {
    const [root, answer] = await thread();
    const w = world(engine);
    await w.comments.sync();
    expect(w.store.map((c) => [c.id, c.parent, c.text])).toEqual([
      [root, null, "check this"],
      [answer, root, "done"],
    ]);
    expect(w.store[0]!.anchor).toEqual({
      kind: "cell",
      item: "f1",
      address: "Sheet1!A1",
    });
    // a second pass changes nothing
    const before = JSON.stringify(w.store);
    await w.comments.sync();
    expect(JSON.stringify(w.store)).toBe(before);
    expect(w.edited()).toBe(0);
  });

  it("writes a panel reply, edit, resolve and delete to the workbook", async () => {
    const [root, answer] = await thread();
    const w = world(engine);
    await w.comments.sync();

    await reply(w, root, "Cy", "noted");
    await w.comments.sync();
    expect(texts(w)).toEqual([["check this", "done", "noted"]]);
    const added = w.threads()[0]!.comments[2]!;
    expect(added.displayName).toBe("Cy");
    // the panel's id gave way to the workbook's
    expect(w.store.map((c) => c.id)).toEqual([root, answer, added.id]);
    expect(w.edited()).toBeGreaterThan(0);

    await edit(w, root, "check that");
    await w.comments.sync();
    expect(texts(w)[0]![0]).toBe("check that");

    await resolve(w, root, true);
    await w.comments.sync();
    expect(w.threads()[0]!.resolved).toBe(true);

    await resolve(w, root, false);
    await w.comments.sync();
    expect(w.threads()[0]!.resolved).toBe(false);

    await remove(w, answer);
    await w.comments.sync();
    expect(texts(w)).toEqual([["check that", "noted"]]);

    await remove(w, root);
    await w.comments.sync();
    expect(w.threads()).toEqual([]);
    expect(w.store).toEqual([]);
  });

  it("follows the workbook when it changes under the document", async () => {
    const [root, answer] = await thread();
    const w = world(engine);
    await w.comments.sync();
    await edit(excel, root, "edited in excel");
    await resolve(excel, root, true);
    await remove(excel, answer);
    await excel.comments.sync();
    await w.comments.sync();
    expect(w.store.map((c) => [c.id, c.text, c.resolved])).toEqual([
      [root, "edited in excel", true],
    ]);
    expect(w.edited()).toBe(0);
  });

  it("projects again after a reload, without duplicating", async () => {
    await thread();
    const w = world(engine);
    await w.comments.sync();
    w.comments.reset(); // the workbook is restored, the document kept its threads
    await w.comments.sync();
    expect(w.store).toHaveLength(2);
    expect(texts(w)).toEqual([["check this", "done"]]);
  });

  it("does nothing on a workbook without threads", async () => {
    const w = world(engine);
    await w.comments.sync();
    expect(w.store).toEqual([]);
  });

  it("writes a thread started on a cell through the comments door into the workbook", async () => {
    const w = world(engine);
    await w.comments.sync(); // idle: nothing on either side
    const r = await w.comments.startThread({
      sheet: 0,
      row: 2,
      col: 1,
      text: "  look at this  ",
    });
    expect(r.ok).toBe(true);
    // the workbook has it, at B3, with the text trimmed
    const [t] = w.threads();
    expect([t!.row, t!.col]).toEqual([2, 1]);
    expect(texts(w)).toEqual([["look at this"]]);
    expect(w.edited()).toBeGreaterThan(0);
    // the document's thread carries the workbook's id, the xlsx source and the address
    expect(w.store.map((c) => c.id)).toEqual([t!.comments[0]!.id]);
    expect(w.store[0]!.anchor).toEqual({
      kind: "cell",
      item: "f1",
      address: "Sheet1!B3",
    });
    expect((w.store[0]!.source as { format: string }).format).toBe("xlsx");
    // later reconciles leave both alone
    await w.comments.sync();
    expect(w.threads()).toHaveLength(1);
    expect(w.store).toHaveLength(1);
  });

  it("takes the text as a reply when the cell already has a thread", async () => {
    await thread();
    const w = world(engine);
    await w.comments.sync();
    const r = await w.comments.startThread({
      sheet: 0,
      row: 0,
      col: 0,
      text: "second",
    });
    expect(r.ok).toBe(true);
    expect(texts(w)).toEqual([["check this", "done", "second"]]);
  });

  it("refuses an empty text", async () => {
    const w = world(engine);
    expect(
      await w.comments.startThread({ sheet: 0, row: 0, col: 0, text: " " }),
    ).toEqual({ ok: false, reason: "no text" });
    expect(w.threads()).toEqual([]);
  });

  it("keeps in the saved workbook what the panel wrote", async () => {
    const [root] = await thread();
    const w = world(engine);
    await w.comments.sync();
    await edit(w, root, "check this & that");
    await resolve(w, root, true);
    await w.comments.sync();

    const bytes = engine.saveXlsx();
    const dir = process.env.PAGED_SHEET_COMMENTS_OUT;
    if (dir) writeFileSync(join(dir, "panel-edited.xlsx"), bytes);
    const again = await bootEngine();
    again.loadXlsx(bytes);
    const fresh = world(again);
    await fresh.comments.sync();
    expect(fresh.store.map((c) => c.text)).toEqual([
      "check this & that",
      "done",
    ]);
    expect(fresh.store[0]!.resolved).toBe(true);
    again.dispose();
  });
});

describe("anchorGeometry", () => {
  // Heading strip (20 x 12), columns B (50) and D (70), rows 1 (frozen, 15),
  // 2 (hidden: absent) and 10 (30) of a scrolled window.
  const content = {
    cols: [
      { index: HEADING_INDEX, widthPt: 20 },
      { index: 1, widthPt: 50 },
      { index: 3, widthPt: 70 },
    ],
    rows: [
      { index: HEADING_INDEX, heightPt: 12, cells: [] },
      { index: 0, heightPt: 15, cells: [] },
      { index: 9, heightPt: 30, cells: [] },
    ],
    rules: { h: [], v: [] },
    merges: [],
  } as unknown as LoweredContent;
  const frame = (over: Partial<ResolvableFrame> = {}): ResolvableFrame => ({
    sheetName: "Sheet1",
    content,
    ...over,
  });

  it("measures from the frame's top-left across the heading strip and skipped tracks", () => {
    expect(anchorGeometry("Sheet1!B1", frame())).toEqual({
      rect: [20, 12, 50, 15],
      label: "Sheet1!B1",
    });
    // D10: column C is hidden (no track), rows 2..9 are scrolled out
    expect(anchorGeometry("Sheet1!D10", frame())!.rect).toEqual([
      70, 27, 70, 30,
    ]);
  });

  it("answers null off the window, on another sheet or for a foreign address", () => {
    expect(anchorGeometry("Sheet1!C1", frame())).toBeNull(); // hidden column
    expect(anchorGeometry("Sheet1!B5", frame())).toBeNull(); // scrolled out
    expect(anchorGeometry("Other!B1", frame())).toBeNull();
    expect(anchorGeometry("shape:12", frame())).toBeNull();
    expect(anchorGeometry("B1", frame())).toBeNull();
    expect(anchorGeometry("Sheet1!B1", frame({ head: false }))).toBeNull();
  });

  it("reads quoted names and ranges as the rect of their shown cells", () => {
    const q = frame({ sheetName: "it's mine" });
    expect(anchorGeometry("'it''s mine'!D10", q)!.rect).toEqual([
      70, 27, 70, 30,
    ]);
    // B1:D12 shows B, D and rows 1, 10
    expect(anchorGeometry("Sheet1!B1:D12", frame())!.rect).toEqual([
      20, 12, 120, 45,
    ]);
  });

  it("drops a cell beyond the content box", () => {
    const wide = { widthPt: 60, heightPt: 100 }; // D starts at x 70
    const short = { widthPt: 200, heightPt: 20 }; // row 10 starts at y 27
    expect(anchorGeometry("Sheet1!D10", frame({ box: wide }))).toBeNull();
    expect(anchorGeometry("Sheet1!D10", frame({ box: short }))).toBeNull();
    expect(anchorGeometry("Sheet1!B1", frame({ box: short }))).not.toBeNull();
  });
});
