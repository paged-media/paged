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

// Editor ADR 1250 (multi-document editing): the editor holds its open
// documents in ONE engine instance. That rests on one assumption, pinned
// here: two documents in one wasm instance stay apart. The headless editor
// boots one wasm instance per process and a fresh engine per editor, so two
// editors are two documents in one instance, sharing its linear memory and
// its per-thread state (the decoded-picture store, the font-id memo, the
// layout cache, the script interpreter's slots). What holds:
//
//   - an edit, a script and an undo in one never reach the other;
//   - replacing one document, which empties the instance's decoded
//     pictures, leaves the other's model, history and pixels as they were;
//   - a copy in one pastes into the other (ADR 231), one undo step there.
//
// The second half pins the document table itself (engine ADR 1396): ONE
// engine holds several documents, each reached through its own
// `DocumentClient` over the editor's one `CanvasClient`.

import { afterEach, describe, expect, test } from "bun:test";

import {
  buildFixtureIdml,
  gestureFixture,
  rect,
  textFrame,
  GESTURE_TARGETS as T,
} from "@paged-media/test-kit";
import { dumpDiff, modelDump } from "@paged-media/test-kit/headless";
import {
  type CanvasClient,
  type DocumentClient,
  documentClientOf,
  listDocuments,
  openDocument,
} from "@paged-media/client";

import { pageItemClipboard } from "../../src/commands/clipboard-commands";
import { createHeadlessEditor, type HeadlessEditor } from "./harness";

const open: HeadlessEditor[] = [];
afterEach(async () => {
  pageItemClipboard.set(null);
  for (const ed of open.splice(0)) await ed.dispose();
});

async function editor(idml: Uint8Array): Promise<HeadlessEditor> {
  const ed = await createHeadlessEditor({ idml });
  open.push(ed);
  return ed;
}

/** A document with text, so its pixels go through the shaper and the
 *  layout cache the instance shares. */
const textDocument = () =>
  buildFixtureIdml({
    name: "md-text",
    pages: [
      {
        id: "mdp1",
        items: [
          rect("mdbox", [72, 72, 144, 288]),
          textFrame("mdtext", [180, 72, 360, 400], "mdstory"),
        ],
      },
    ],
    stories: [
      {
        id: "mdstory",
        paragraphs: ["Two documents, one engine.", "Each keeps its own."],
      },
    ],
  });

/** The page as the engine draws it, as bytes. */
async function pixels(ed: HeadlessEditor, pageId: string): Promise<string> {
  const snap = await ed.client.requestSnapshot(pageId as never, 400);
  return Buffer.from(Uint8Array.from(snap.pngBytes)).toString("base64");
}

/** A key press runs its command without awaiting it: let it finish. */
async function settle(ed: HeadlessEditor): Promise<void> {
  for (let i = 0; i < 30; i++) {
    await ed.idle();
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe("two documents in one engine instance (ADR 1250)", () => {
  test("they share the instance and its memory", async () => {
    const a = await editor(gestureFixture("targets"));
    const b = await editor(textDocument());
    expect(a.engine).toBe(b.engine);
    expect(a.state.document.handle?.docId).toBeTruthy();
    expect(b.state.document.handle?.pageCount).toBe(1);
    expect(a.state.document.handle?.pageCount).toBe(2);
  });

  test("an edit, a script and an undo stay in their document", async () => {
    const a = await editor(gestureFixture("targets"));
    const b = await editor(textDocument());
    const aBefore = await a.dump();
    const bBefore = await b.dump();

    await a.select([T.frame.id]);
    await a.invoke("paged.object.delete");
    await a.idle();
    const script = await a.script(
      `const pid = JSON.parse(paged.pages())[0].selfId;
       paged.insertFrame(pid, [72, 72, 200, 200]);`,
    );
    expect(script.error).toBeNull();
    const aEdited = await a.dump();
    expect(dumpDiff(aBefore, aEdited)).not.toEqual([]);
    expect(dumpDiff(bBefore, await b.dump())).toEqual([]);

    // B has nothing to undo; its Undo must not take A's step.
    await b.invoke("paged.editor.undo");
    await b.idle();
    expect(dumpDiff(aEdited, await a.dump())).toEqual([]);
    expect(dumpDiff(bBefore, await b.dump())).toEqual([]);

    // A's two steps come off A only.
    await a.invoke("paged.editor.undo");
    await a.invoke("paged.editor.undo");
    await a.idle();
    expect(dumpDiff(aBefore, await a.dump())).toEqual([]);
    expect(dumpDiff(bBefore, await b.dump())).toEqual([]);
  });

  test("replacing one document leaves the other's model, history and pixels", async () => {
    const a = await editor(gestureFixture("targets"));
    const b = await editor(textDocument());
    await b.select([{ kind: "rectangle", id: "mdbox" } as never]);
    await b.invoke("paged.object.delete");
    await b.idle();
    const bModel = await b.dump();
    const bPixels = await pixels(b, "mdp1");
    expect(bPixels).not.toBe(await pixels(a, T.pageId));

    // A load clears the instance's decoded pictures and the loading
    // engine's sessions; A edits, renders and loads twice more.
    await pixels(a, T.pageId);
    await a.load(textDocument());
    await a.select([{ kind: "rectangle", id: "mdbox" } as never]);
    await a.invoke("paged.object.delete");
    await a.idle();
    await pixels(a, "mdp1");
    await a.load(gestureFixture("paths"));

    expect(dumpDiff(bModel, await b.dump())).toEqual([]);
    expect(await pixels(b, "mdp1")).toBe(bPixels);
    // B's history is still B's: its one step undoes, and only once.
    await b.invoke("paged.editor.undo");
    await b.idle();
    expect(Object.keys((await b.dump()).elements)).toContain("rectangle:mdbox");
    expect(b.problems()).toEqual([]);
  });

  test("a copy in one pastes into the other, one undo step there", async () => {
    const a = await editor(gestureFixture("targets"));
    const b = await editor(textDocument());
    const aBefore = await a.dump();
    const bBefore = await b.dump();
    await a.select([T.group.id]);
    expect(await a.press("cmd+c")).toBe(true);
    await settle(a);
    expect(pageItemClipboard.current()?.count).toBe(1);
    // The page has one system clipboard; each harness brings its own.
    const { text, html, svg } = a.hostApp.systemClipboard;
    Object.assign(b.hostApp.systemClipboard, { text, html, svg });

    await b.invoke("paged.edit.paste");
    await settle(b);
    const groups = Object.keys((await b.dump()).elements).filter((k) =>
      k.startsWith("group:"),
    );
    expect(groups).toHaveLength(1);
    expect(dumpDiff(aBefore, await a.dump())).toEqual([]);

    await b.invoke("paged.editor.undo");
    await b.idle();
    expect(dumpDiff(bBefore, await b.dump())).toEqual([]);
  });
});

/** A document's model, read through its own client. */
const dumpOf = (client: CanvasClient) =>
  modelDump(client.send.bind(client) as never);

/** The page as the engine draws it for `client`'s document, as bytes. */
async function pixelsOf(client: CanvasClient, pageId: string): Promise<string> {
  const snap = await client.requestSnapshot(pageId as never, 400);
  return Buffer.from(Uint8Array.from(snap.pngBytes)).toString("base64");
}

async function outcome(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "resolved";
  } catch {
    return "rejected";
  }
}

const insertFrame = `const pid = JSON.parse(paged.pages())[0].selfId;
  paged.insertFrame(pid, [72, 72, 200, 200]);`;

/** An editor holding the targets fixture, and its document's client. */
async function oneEngine(): Promise<{
  ed: HeadlessEditor;
  a: DocumentClient;
}> {
  const ed = await editor(gestureFixture("targets"));
  const docId = ed.state.document.handle?.docId;
  if (!docId) throw new Error("the editor opened no document");
  return { ed, a: documentClientOf(ed.client, docId) };
}

describe("several documents in one engine (ADR 1250, engine ADR 1396)", () => {
  test("two documents open side by side, and each is edited alone", async () => {
    const { ed, a } = await oneEngine();
    const { client: b, handle } = await openDocument(ed.client, textDocument());
    expect(handle.docId).not.toBe(a.docId);
    const listed = await listDocuments(ed.client);
    expect(listed.docs.map((d) => d.docId)).toEqual([a.docId, b.docId]);
    expect(listed.active).toBe(a.docId);

    const aBefore = await dumpOf(a);
    const bBefore = await dumpOf(b);
    expect((await a.executeScript(insertFrame)).error).toBeNull();
    const aEdited = await dumpOf(a);
    expect(dumpDiff(aBefore, aEdited)).not.toEqual([]);
    expect(dumpDiff(bBefore, await dumpOf(b))).toEqual([]);

    expect((await b.executeScript(insertFrame)).error).toBeNull();
    const bEdited = await dumpOf(b);
    expect(dumpDiff(bBefore, bEdited)).not.toEqual([]);
    expect(dumpDiff(aEdited, await dumpOf(a))).toEqual([]);
    expect(ed.problems()).toEqual([]);
  });

  test("each undoes its own steps, whichever is active", async () => {
    const { ed, a } = await oneEngine();
    const { client: b } = await openDocument(ed.client, textDocument());
    const aBefore = await dumpOf(a);
    const bBefore = await dumpOf(b);
    await a.executeScript(insertFrame);
    await b.executeScript(insertFrame);
    const aEdited = await dumpOf(a);
    await b.activate();
    expect((await listDocuments(ed.client)).active).toBe(b.docId);

    await a.undo();
    expect(dumpDiff(aBefore, await dumpOf(a))).toEqual([]);
    expect(dumpDiff(bBefore, await dumpOf(b))).not.toEqual([]);
    // A has nothing left to undo: B's step is not A's.
    await a.undo().catch(() => undefined);
    expect(dumpDiff(bBefore, await dumpOf(b))).not.toEqual([]);
    await b.undo();
    expect(dumpDiff(bBefore, await dumpOf(b))).toEqual([]);
    await a.redo();
    expect(dumpDiff(aEdited, await dumpOf(a))).toEqual([]);
  });

  test("one document's export never reads the other", async () => {
    const { ed, a } = await oneEngine();
    const { client: b } = await openDocument(ed.client, textDocument());
    // B is active: what the screen shows is B, and A's export is A's.
    await b.activate();
    const begun = await a.beginPdfExport({});
    expect(begun.revision?.docId).toBe(a.docId);
    expect(begun.pageCount).toBe(2);
    await b.executeScript(insertFrame);
    for (let i = 0; i < begun.pageCount; i++)
      await a.exportPdfPage(begun.session);
    const pdf = await a.finishPdfExport(begun.session);
    expect(pdf.revision?.docId).toBe(a.docId);

    // A's package, opened again, is A: none of B's story.
    const bytes = await a.exportPaged();
    const { client: again } = await openDocument(ed.client, bytes);
    const reopened = await dumpOf(again);
    expect(Object.keys(reopened.stories)).not.toContain("mdstory");
    expect(Object.keys(reopened.elements).sort()).toEqual(
      Object.keys((await dumpOf(a)).elements).sort(),
    );
  });

  test("a late answer for a closed document is dropped", async () => {
    const { ed, a } = await oneEngine();
    const { client: c } = await openDocument(ed.client, textDocument());
    const heard: string[] = [];
    c.subscribe((m) => heard.push(m.kind));
    const inFlight = c.documentMeta();
    await c.close();
    expect(c.closed).toBe(true);
    expect(await outcome(inFlight)).toBe("rejected");
    expect(heard).not.toContain("documentMetaReply");
    expect(await outcome(c.documentMeta())).toBe("rejected");
    const listed = await listDocuments(ed.client);
    expect(listed.docs.map((d) => d.docId)).toEqual([a.docId]);
    // The document left open still answers.
    expect((await a.documentMeta()).pageCount).toBe(2);
  });

  test("two copies of one template, the same ids, stay apart", async () => {
    const ed = await editor(gestureFixture("targets"));
    const { client: one } = await openDocument(ed.client, textDocument());
    const { client: two } = await openDocument(ed.client, textDocument());
    expect(one.docId).not.toBe(two.docId);
    const twoBefore = await dumpOf(two);
    const pixelsBefore = await pixelsOf(two, "mdp1");
    expect(await pixelsOf(one, "mdp1")).toBe(pixelsBefore);

    // The same story id in both: the edit is one's alone.
    await one.mutate({
      op: "deleteRange",
      args: { storyId: "mdstory", start: 0, end: 12 },
    });
    const oneEdited = await dumpOf(one);
    expect(dumpDiff(twoBefore, oneEdited)).not.toEqual([]);
    expect(dumpDiff(twoBefore, await dumpOf(two))).toEqual([]);
    expect(await pixelsOf(two, "mdp1")).toBe(pixelsBefore);
    expect(await pixelsOf(one, "mdp1")).not.toBe(pixelsBefore);

    // Two's undo has nothing to take; one's takes its own step.
    await two.undo().catch(() => undefined);
    expect(dumpDiff(oneEdited, await dumpOf(one))).toEqual([]);
    await one.undo();
    expect(await pixelsOf(one, "mdp1")).toBe(pixelsBefore);
  });
});
