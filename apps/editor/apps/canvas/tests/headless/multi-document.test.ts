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

import { afterEach, describe, expect, test } from "bun:test";

import {
  buildFixtureIdml,
  gestureFixture,
  rect,
  textFrame,
  GESTURE_TARGETS as T,
} from "@paged-media/test-kit";
import { dumpDiff } from "@paged-media/test-kit/headless";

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
