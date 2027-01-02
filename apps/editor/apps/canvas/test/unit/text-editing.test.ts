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

// What the text editor decides before the engine is asked (editor ADR 1262):
// which step a key is, which undo step it joins, what a copy carries, and how
// far the view moves to show the caret.

import { describe, expect, test } from "bun:test";

import { docToViewport, type Camera } from "@paged-media/client";

import { cameraShowing } from "../../src/ui/camera-showing";
import { caretMoveOf, deletionOf } from "../../src/ui/text-editing/caret-keys";
import {
  textClipHtml,
  textClipOf,
  textIsSelected,
} from "../../src/ui/text-editing/text-clipboard";
import {
  createTypingRuns,
  TYPING_PAUSE_MS,
} from "../../src/ui/text-editing/typing-runs";

const key = (key: string, mods: Partial<KeyboardEvent> = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...mods,
});

describe("the caret's keys are InDesign's", () => {
  test("arrows, Home and End; with Cmd or Ctrl a word, a paragraph, the story", () => {
    const table = [
      ["ArrowLeft", "previousCharacter", "previousWord"],
      ["ArrowRight", "nextCharacter", "nextWord"],
      ["ArrowUp", "up", "previousParagraph"],
      ["ArrowDown", "down", "nextParagraph"],
      ["Home", "lineStart", "storyStart"],
      ["End", "lineEnd", "storyEnd"],
    ] as const;
    for (const [k, plain, chord] of table) {
      expect(caretMoveOf(key(k))?.to).toBe(plain);
      expect(caretMoveOf(key(k, { metaKey: true }))?.to).toBe(chord);
      expect(caretMoveOf(key(k, { ctrlKey: true }))?.to).toBe(chord);
    }
    expect(caretMoveOf(key("a"))).toBeNull();
    expect(caretMoveOf(key("toString"))).toBeNull();
  });

  test("a word processor on a Mac: Option is words, Cmd the line's ends", () => {
    const to = (k: string, mods: Partial<KeyboardEvent>) =>
      caretMoveOf(key(k, mods), true)?.to;
    expect(to("ArrowLeft", { altKey: true })).toBe("previousWord");
    expect(to("ArrowRight", { altKey: true })).toBe("nextWord");
    expect(to("ArrowUp", { altKey: true })).toBe("previousParagraph");
    expect(to("ArrowLeft", { metaKey: true })).toBe("lineStart");
    expect(to("ArrowRight", { metaKey: true })).toBe("lineEnd");
    expect(to("ArrowDown", { metaKey: true })).toBe("nextParagraph");
    expect(to("Home", { metaKey: true })).toBe("storyStart");
    expect(to("ArrowLeft", {})).toBe("previousCharacter");
  });

  test("Backspace and Delete take a character, with Cmd, Ctrl or Option a word", () => {
    expect(deletionOf(key("Backspace"))).toBe("previousCharacter");
    expect(deletionOf(key("Delete"))).toBe("nextCharacter");
    for (const mod of ["metaKey", "ctrlKey", "altKey"]) {
      expect(deletionOf(key("Backspace", { [mod]: true }))).toBe(
        "previousWord",
      );
      expect(deletionOf(key("Delete", { [mod]: true }))).toBe("nextWord");
    }
    expect(deletionOf(key("x"))).toBeNull();
  });
});

describe("what one undo takes back of typing", () => {
  const setup = () => {
    let now = 0;
    let at = 0;
    const runs = createTypingRuns(() => now);
    const place = (offset: number) => ({
      storyId: "s1",
      start: offset,
      end: offset,
    });
    return {
      runs,
      place,
      wait: (ms: number) => (now += ms),
      moveTo: (offset: number) => (at = offset),
      type(text: string) {
        now += 50;
        const run = runs.typed(place(at), text, at + text.length);
        at += text.length;
        return run;
      },
      erase() {
        now += 50;
        const run = runs.erased(place(at), at - 1);
        at -= 1;
        return run;
      },
    };
  };
  const type = (t: ReturnType<typeof setup>, text: string) =>
    [...text].map((c) => t.type(c));

  test("a word and the spaces after it are one step; the next word is the next", () => {
    const [a, b, space, spaces, c, d] = type(setup(), "ab  cd");
    expect(new Set([a, b, space, spaces]).size).toBe(1);
    expect(c).not.toBe(b);
    expect(d).toBe(c);
  });

  test("a paragraph break, a pause, a moved caret and an undo each start a step", () => {
    const t = setup();
    const word = t.type("a");
    const line = t.type("\n");
    expect(line).not.toBe(word);
    const next = t.type("b");
    t.wait(TYPING_PAUSE_MS);
    const later = t.type("c");
    expect(later).not.toBe(next);
    t.moveTo(1);
    const elsewhere = t.type("d");
    expect(elsewhere).not.toBe(later);
    t.runs.end();
    expect(t.type("e")).not.toBe(elsewhere);
  });

  test("deleting is not the typing before it, and its own keys belong together", () => {
    const t = setup();
    const [, , typed] = type(t, "abc");
    const first = t.erase();
    expect(first).not.toBe(typed);
    expect(t.erase()).toBe(first);
    expect(t.type("x")).not.toBe(first);
  });

  test("text typed over a selection is a step of its own, in a cell as in the body", () => {
    const t = setup();
    const before = t.type("a");
    const cell = { tableId: "t1", row: 0, col: 0 };
    expect(t.runs.typed({ storyId: "s1", start: 0, end: 1 }, "b", 1)).not.toBe(
      before,
    );
    const body = t.runs.typed(t.place(1), "c", 2);
    expect(t.runs.typed({ ...t.place(2), cell }, "d", 3)).not.toBe(body);
  });
});

describe("the text clipboard", () => {
  const formatting = JSON.stringify({ runs: [{ text: 'Grüße "😀" <b>' }] });

  test("a copy carries its formatting, and reads back as it was", () => {
    const text = 'Grüße "😀" <b>\nZeile';
    const html = textClipHtml({ text, formatting });
    expect(html).toContain("Zeile");
    expect(html).not.toContain("<b>");
    expect(textClipOf({ text, html })).toEqual({ text, formatting });
  });

  test("another application's text is plain, each of its line ends one break", () => {
    expect(
      textClipOf({ text: "a\r\nb\rc\nd", html: "<p>a</p><p>b</p>" }),
    ).toEqual({ text: "a\nb\nc\nd", formatting: null });
    expect(
      textClipOf({ text: "a", html: '<span data-paged-text="%%%">a</span>' }),
    ).toEqual({ text: "a", formatting: null });
  });

  test("Cut and Copy need a range, Paste a caret", () => {
    const at = (start: number, end: number) => ({
      contentSelection: { contentSelection: { start, end } },
    });
    expect(textIsSelected(at(2, 5), true)).toBe(true);
    expect(textIsSelected(at(2, 2), true)).toBe(false);
    expect(textIsSelected(at(2, 2), false)).toBe(true);
    expect(textIsSelected({ contentSelection: null }, false)).toBe(false);
    expect(textIsSelected(null, false)).toBe(false);
  });
});

describe("the view follows the caret", () => {
  const camera: Camera = { scale: 2, tx: 0, ty: 0 };
  const size = [800, 600] as const;
  const caret = (x: number, y: number) =>
    [
      [x, y],
      [x, y + 10],
    ] as const;

  test("a caret in the window leaves the view alone", () => {
    expect(cameraShowing(camera, size, caret(100, 100))).toBe(camera);
  });

  test("a caret past an edge comes just inside it, at the same zoom", () => {
    const below = cameraShowing(camera, size, caret(100, 400));
    expect(below).toEqual({ ...camera, ty: 600 - 32 - 820 });
    const left = cameraShowing(camera, size, caret(-50, 100));
    expect(left).toEqual({ ...camera, tx: 32 + 100 });
  });

  test("the view's rotation is kept, and the caret is inside after it", () => {
    const turned: Camera = { ...camera, rotation: Math.PI / 2 };
    const to = cameraShowing(turned, size, caret(900, 100));
    expect(to.rotation).toBe(turned.rotation!);
    for (const [x, y] of caret(900, 100)) {
      const [sx, sy] = docToViewport(to, x, y);
      expect(sx).toBeGreaterThanOrEqual(31.9);
      expect(sx).toBeLessThanOrEqual(768.1);
      expect(sy).toBeGreaterThanOrEqual(31.9);
      expect(sy).toBeLessThanOrEqual(568.1);
    }
  });

  test("a caret taller than the window shows its top", () => {
    const tall = cameraShowing(camera, size, [
      [100, 500],
      [100, 1200],
    ]);
    expect(docToViewport(tall, 100, 500)[1]).toBe(32);
  });
});
