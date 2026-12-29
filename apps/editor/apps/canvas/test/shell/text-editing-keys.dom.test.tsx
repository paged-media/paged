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

// Editing text with the keyboard, over the real engine (editor ADR 1262):
// letters that are more than one byte, the ends of the text, words and
// paragraphs, undo in useful steps, table cells and the clipboard. Each runs
// in the story's body and in a table cell, where offsets are the cell's own.

import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { ContentSelection } from "@paged-media/client";

import { TEXT_CLIPBOARD } from "../../src/ui/text-editing/text-clipboard";
import { keydown, mountTextEditor, typed } from "../support/text-editor";

type Cell = NonNullable<ContentSelection["cell"]>;

const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
afterEach(() => {
  cleanup();
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
});

/** The editor, its caret in an empty line of its own: the story's last
 *  paragraph, or the first cell of a table. */
async function open(where: "body" | "cell") {
  const t = await mountTextEditor();
  let cell: Cell | null = null;
  if (where === "cell") {
    const made = await t.client.mutate({
      op: "insertTable",
      args: { storyId: t.scene.storyId, rows: 2, cols: 2 },
    });
    if (made.kind !== "mutationApplied") throw new Error("no table");
    const id = made.payload.createdId as { id: { table_id: string } };
    cell = { tableId: id.id.table_id, row: 0, col: 0 };
  }
  const at = (start: number, end = start): ContentSelection => ({
    storyId: t.scene.storyId,
    start,
    end,
    affinity: false,
    ...(cell ? { cell } : {}),
  });
  const text = async (of: Cell | null = cell): Promise<string> => {
    const reply = await t.client.send({
      kind: "requestStoryContent",
      payload: { storyId: t.scene.storyId, cell: of },
    });
    if (reply.kind !== "storyContentResult" || !reply.payload.content)
      throw new Error("no text");
    return reply.payload.content.paragraphs
      .map((p) => p.runs.map((r) => r.text).join(""))
      .join("\n");
  };
  const select = async (start: number, end = start) => {
    await act(async () => t.probe.setSelection(at(start, end)));
    await t.settle();
  };
  // An empty text to work in.
  const all = new TextEncoder().encode(await text()).length;
  if (all > 0)
    await t.client.mutate({
      op: "deleteRange",
      args: {
        storyId: t.scene.storyId,
        start: 0,
        end: all,
        cell: cell ?? undefined,
      },
    });
  await select(0);
  const press = (key: string, mods: KeyboardEventInit = {}) =>
    t.dispatch(t.surface(), keydown({ key, ...mods }));
  const type = async (s: string) => {
    for (const c of s) await t.dispatch(t.surface(), typed("insertText", c));
  };
  const textIs = async (want: string) => {
    for (let i = 0; i < 40 && (await text()) !== want; i++) await t.settle();
    expect(await text()).toBe(want);
  };
  /** `[start, end]` of the selection. */
  const sel = () => {
    const s = t.probe.selection();
    return s && [s.start, s.end];
  };
  return { ...t, cell, text, textIs, select, press, type, sel };
}

/** Both places, one after the other. */
const inBoth = (
  name: string,
  run: (t: Awaited<ReturnType<typeof open>>) => Promise<void>,
) => {
  for (const where of ["body", "cell"] as const)
    test(`${name} (${where})`, async () => run(await open(where)));
};

describe("deleting and moving by whole characters", () => {
  inBoth("Backspace takes ü, ß, – and an emoji each at once", async (t) => {
    await t.type("a ü–ß😀");
    await t.textIs("a ü–ß😀");
    for (const left of ["a ü–ß", "a ü–", "a ü", "a "]) {
      await t.press("Backspace");
      await t.textIs(left);
    }
    await t.type("b");
    await t.textIs("a b");
  });

  inBoth("Delete takes the next one, and nothing at the end", async (t) => {
    await t.type("ü😀b");
    await t.press("Home", { metaKey: true });
    await t.press("Delete");
    await t.textIs("😀b");
    await t.press("Delete");
    await t.textIs("b");
    await t.press("Delete");
    await t.press("Delete");
    await t.textIs("");
  });

  inBoth("the arrows step over them and stop at both ends", async (t) => {
    await t.type("aü😀");
    expect(t.sel()).toEqual([7, 7]);
    for (const at of [3, 1, 0, 0]) {
      await t.press("ArrowLeft");
      expect(t.sel()).toEqual([at, at]);
    }
    for (const at of [1, 3, 7, 7, 7]) {
      await t.press("ArrowRight");
      expect(t.sel()).toEqual([at, at]);
    }
    // What is typed after pressing past the end is not lost.
    await t.type("!");
    await t.textIs("aü😀!");
  });
});

describe("words, paragraphs and the text's ends", () => {
  inBoth("Cmd and Ctrl with the arrows, Home and End", async (t) => {
    await t.type("eins zwei\ndrei");
    await t.textIs("eins zwei\ndrei");
    await t.press("Home", { metaKey: true });
    expect(t.sel()).toEqual([0, 0]);
    await t.press("ArrowRight", { metaKey: true });
    expect(t.sel()).toEqual([5, 5]);
    await t.press("ArrowDown", { ctrlKey: true });
    expect(t.sel()).toEqual([10, 10]);
    // A paragraph's end is a stop of its own, as in Word.
    await t.press("ArrowLeft", { ctrlKey: true });
    expect(t.sel()).toEqual([9, 9]);
    await t.press("ArrowLeft", { ctrlKey: true });
    expect(t.sel()).toEqual([5, 5]);
    await t.press("End", { ctrlKey: true });
    expect(t.sel()).toEqual([14, 14]);
    // With Shift the moved over text is selected, from where it began.
    await t.press("ArrowLeft", { metaKey: true, shiftKey: true });
    expect(t.sel()).toEqual([10, 14]);
    await t.press("Home", { metaKey: true, shiftKey: true });
    expect(t.sel()).toEqual([0, 14]);
  });

  inBoth("Option, Cmd or Ctrl and Backspace take a word", async (t) => {
    await t.type("eins zwei drei");
    await t.press("Backspace", { altKey: true });
    await t.textIs("eins zwei ");
    await t.press("Backspace", { metaKey: true });
    await t.textIs("eins ");
    await t.press("Backspace", { ctrlKey: true });
    await t.textIs("");
  });
});

describe("a selection", () => {
  inBoth("← and → leave it at its own edge", async (t) => {
    await t.type("hello");
    await t.select(1, 4);
    await t.press("ArrowLeft");
    expect(t.sel()).toEqual([1, 1]);
    await t.select(1, 4);
    await t.press("ArrowRight");
    expect(t.sel()).toEqual([4, 4]);
  });

  inBoth("Shift extends from the end that stays, not an old one", async (t) => {
    await t.type("hello world");
    await t.select(8);
    await t.press("ArrowLeft", { shiftKey: true });
    await t.press("ArrowLeft", { shiftKey: true });
    expect(t.sel()).toEqual([6, 8]);
    // A new caret: the next Shift+arrow starts there.
    await t.select(2);
    await t.press("ArrowRight", { shiftKey: true });
    expect(t.sel()).toEqual([2, 3]);
  });
});

describe("undo", () => {
  inBoth("takes back a word at a time, and typing goes on", async (t) => {
    await t.type("Grüße an 😀");
    await t.textIs("Grüße an 😀");
    await t.press("z", { metaKey: true });
    await t.textIs("Grüße an ");
    await t.press("z", { metaKey: true });
    await t.textIs("Grüße ");
    expect(t.sel()).toEqual([8, 8]);
    await t.type("ü");
    await t.textIs("Grüße ü");
    // The end of the text after an undo is a place to type at, always.
    await t.press("z", { metaKey: true });
    await t.press("z", { metaKey: true });
    await t.textIs("");
    await t.type("x");
    await t.textIs("x");
  });

  inBoth("redo brings the word back with the caret behind it", async (t) => {
    await t.type("eins zwei");
    await t.press("z", { metaKey: true });
    await t.textIs("eins ");
    await t.press("z", { metaKey: true, shiftKey: true });
    await t.textIs("eins zwei");
    expect(t.sel()).toEqual([9, 9]);
  });
});

describe("Tab in a table", () => {
  test("goes to the next cell and back, and adds a row after the last", async () => {
    const t = await open("cell");
    const cellNow = () => {
      const c = t.probe.selection()?.cell;
      return c && [c.row, c.col];
    };
    await t.type("eins");
    await t.press("Tab");
    expect(cellNow()).toEqual([0, 1]);
    await t.type("zwei");
    await t.press("Tab", { shiftKey: true });
    expect(cellNow()).toEqual([0, 0]);
    expect(t.sel()).toEqual([4, 4]);
    // Before the first cell there is none.
    await t.press("Tab", { shiftKey: true });
    expect(cellNow()).toEqual([0, 0]);
    for (const at of [
      [0, 1],
      [1, 0],
      [1, 1],
      [2, 0],
    ]) {
      await t.press("Tab");
      for (let i = 0; i < 20 && cellNow()?.join() !== at.join(); i++)
        await t.settle();
      expect(cellNow()).toEqual(at);
    }
    await t.type("neu");
    const cell = t.probe.selection()!.cell!;
    for (let i = 0; i < 20 && (await t.text(cell)) !== "neu"; i++)
      await t.settle();
    expect(await t.text(cell)).toBe("neu");
  });
});

/** The system clipboard, in the page. */
function pageClipboard() {
  const held = { text: "", html: "" };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      async write([item]: ClipboardItem[]) {
        held.text = await (await item!.getType("text/plain")).text();
        held.html = await (await item!.getType("text/html")).text();
      },
      async writeText(text: string) {
        held.text = text;
        held.html = "";
      },
    },
  });
  return held;
}

const pasteOf = (held: { text: string; html: string }) => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (type: string) =>
        type === "text/plain"
          ? held.text
          : type === "text/html"
            ? held.html
            : "",
    },
  });
  return event;
};

describe("cut, copy and paste", () => {
  inBoth("text keeps its formatting; each is one undo step", async (t) => {
    const held = pageClipboard();
    await t.type("Größe 😀 fett");
    await t.textIs("Größe 😀 fett");
    // "Größe" bold.
    await t.client.mutate({
      op: "setElementProperty",
      args: {
        elementId: {
          kind: "storyRange",
          id: {
            story_id: t.scene.storyId,
            start: 0,
            end: 5,
            ...(t.cell ? { cell: t.cell } : {}),
          },
        },
        path: "characterFontStyle",
        value: { type: "text", value: "Bold" },
      },
    });
    const size = "Größe".length + 2;
    await t.select(0, size);
    await t.press("x", { metaKey: true });
    await t.textIs(" 😀 fett");
    expect(held.text).toBe("Größe");
    expect(t.sel()).toEqual([0, 0]);

    await t.press("End", { metaKey: true });
    await t.dispatch(t.surface(), pasteOf(held));
    await t.textIs(" 😀 fettGröße");
    const reply = await t.client.send({
      kind: "requestStoryContent",
      payload: { storyId: t.scene.storyId, cell: t.cell },
    });
    if (reply.kind !== "storyContentResult") throw new Error(reply.kind);
    const runs = reply.payload
      .content!.paragraphs.flatMap((p) => p.runs)
      .filter((r) => r.text !== "");
    expect(runs.at(-1)).toMatchObject({ text: "Größe", fontStyle: "Bold" });

    await t.press("z", { metaKey: true });
    await t.textIs(" 😀 fett");
    await t.press("z", { metaKey: true });
    await t.textIs("Größe 😀 fett");
  });

  test("the Edit menu's verbs are the keys': copy leaves the text, cut takes it", async () => {
    const t = await open("body");
    const held = pageClipboard();
    await t.type("eins zwei");
    await t.select(0, 4);
    const verbs = () => t.scope.get(TEXT_CLIPBOARD).verbs!;
    await act(async () => verbs().copy(false));
    await t.settle();
    expect(held.text).toBe("eins");
    await t.textIs("eins zwei");
    await act(async () => verbs().copy(true));
    await t.textIs(" zwei");
    await act(async () => verbs().paste({ text: "drei", formatting: null }));
    await t.textIs("drei zwei");
  });

  test("a cut the browser refused leaves the text where it is", async () => {
    const t = await open("body");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: () => Promise.reject(new Error("denied")),
        writeText: () => Promise.reject(new Error("denied")),
      },
    });
    await t.type("eins");
    await t.select(0, 4);
    await t.press("x", { metaKey: true });
    await t.textIs("eins");
    expect(t.sel()).toEqual([0, 4]);
  });
});
