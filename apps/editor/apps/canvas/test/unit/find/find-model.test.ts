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

// Editor ADR 303 — the pure half of Find & Replace (find-model.ts) and the
// commands over a fake editor: the spec the options make, where Find next
// goes, a replacement's specials and groups, a hit's context, and what each
// command opens or selects.

import { describe, expect, test } from "bun:test";

import { createEditorScope } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  FIND_COMMANDS,
  FIND_KEYBINDINGS,
} from "../../../src/find/find-commands";
import {
  contextParts,
  DEFAULT_FIND_OPTIONS,
  findReplaceOf,
  findSpecOf,
  nextHitIndex,
  goToMatches,
  pageIndexOf,
} from "../../../src/find/find-model";
import { findStoreOf, setFindOptions } from "../../../src/find/find-state";

const hit = (storyId: string, start: number, end: number, text = "x") => ({
  storyId,
  start,
  end,
  charStart: start,
  charEnd: end,
  paragraph: 0,
  text,
  context: text,
  contextOffset: 0,
});

describe("find-model", () => {
  test("the spec carries the replacement and what differs from the wire defaults", () => {
    expect(findSpecOf({ ...DEFAULT_FIND_OPTIONS, find: "a" })).toEqual({
      find: "a",
      replace: "",
    });
    expect(
      findSpecOf(
        {
          ...DEFAULT_FIND_OPTIONS,
          find: "a",
          replace: "b^p",
          mode: "wildcards",
          matchCase: true,
          wholeWord: true,
          paragraphStyle: "ParagraphStyle/H",
          characterStyle: "CharacterStyle/E",
          scope: "story",
        },
        "u1",
      ),
    ).toEqual({
      find: "a",
      replace: "b^p",
      mode: "wildcards",
      matchCase: true,
      wholeWord: true,
      paragraphStyle: "ParagraphStyle/H",
      characterStyle: "CharacterStyle/E",
      storyId: "u1",
    });
  });

  test("the scope: the publication, the caret's story, or the kept selection; nothing to search is null", () => {
    const o = { ...DEFAULT_FIND_OPTIONS, find: "fold" };
    expect(findSpecOf(o, "u1")).toEqual({ find: "fold", replace: "" });
    expect(findSpecOf({ ...o, scope: "story" }, "u1")).toEqual({
      find: "fold",
      replace: "",
      storyId: "u1",
    });
    expect(findSpecOf({ ...o, scope: "story" }, null)).toBeNull();
    const kept = { storyId: "u2", start: 4, end: 40 };
    // The kept range, not the caret's story (going to a hit moves it).
    expect(
      findSpecOf({ ...o, scope: "selection", scopeRange: kept }, "u1"),
    ).toEqual({ find: "fold", replace: "", storyId: "u2", range: [4, 40] });
    expect(findSpecOf({ ...o, scope: "selection" }, "u1")).toBeNull();
    expect(
      findSpecOf(
        { ...o, scope: "selection", scopeRange: { ...kept, end: 4 } },
        "u1",
      ),
    ).toBeNull();
  });

  test("find next goes on from the selection, across stories, wrapping", () => {
    const hits = [hit("a", 0, 1), hit("a", 5, 6), hit("b", 2, 3)];
    expect(nextHitIndex(hits, null)).toBe(0);
    expect(nextHitIndex(hits, { storyId: "a", start: 0, end: 1 })).toBe(1);
    expect(nextHitIndex(hits, { storyId: "a", start: 5, end: 6 })).toBe(2);
    expect(nextHitIndex(hits, { storyId: "b", start: 2, end: 3 })).toBe(0);
    expect(nextHitIndex(hits, { storyId: "a", start: 3, end: 3 })).toBe(1);
    expect(nextHitIndex(hits, { storyId: "a", start: 5, end: 6 }, true)).toBe(
      0,
    );
    expect(nextHitIndex(hits, { storyId: "a", start: 0, end: 1 }, true)).toBe(
      2,
    );
    expect(nextHitIndex([], null)).toBe(-1);
  });

  test("a replace is one engine operation: every hit a change takes, or the one named", () => {
    const o = {
      ...DEFAULT_FIND_OPTIONS,
      find: "a",
      replace: "$0b",
      replaceCharacterStyle: "CharacterStyle/E",
    };
    const spec = findSpecOf(o)!;
    const args = {
      spec,
      replace: "$0b",
      paragraphStyle: null,
      characterStyle: "CharacterStyle/E",
    };
    expect(findReplaceOf(o, spec)).toEqual({
      op: "findReplace",
      args: { ...args, replaceAll: true, eligibleOnly: true },
    });
    expect(findReplaceOf(o, spec, hit("u1", 4, 5))).toEqual({
      op: "findReplace",
      args: { ...args, replaceAll: false, at: { storyId: "u1", start: 4 } },
    });
  });

  test("a hit's context splits around the match, counting bytes", () => {
    expect(
      contextParts({ context: "Grüße an alle", contextOffset: 8, text: "an" }),
    ).toEqual({ before: "Grüße ", match: "an", after: " alle" });
  });

  test("Go To takes a page within the document", () => {
    expect(pageIndexOf("2", 3)).toBe(1);
    expect(pageIndexOf("0", 3)).toBeNull();
    expect(pageIndexOf("4", 3)).toBeNull();
    expect(pageIndexOf("x", 3)).toBeNull();
  });

  test("Go To reads a printed label first, by section, and +N by position", () => {
    // Front matter i–iv, then a body that numbers from 1 again.
    const pages = ["i", "ii", "iii", "iv", "1", "2", "3", "4"].map(
      (name, i) => ({ selfId: `p${i + 1}`, index: i + 1, name }),
    );
    const sections = [
      { prefix: "", labelStyle: "lowerRoman", startPageIndex: 0 },
      { prefix: "", labelStyle: "arabic", startPageIndex: 4 },
    ];
    const iv = goToMatches("iv", pages, sections);
    expect(iv.map((m) => [m.pageId, m.section?.order])).toEqual([["p4", 1]]);
    // "1" is a label in the body, not page 1.
    expect(goToMatches("1", pages, sections).map((m) => m.pageId)).toEqual([
      "p5",
    ]);
    // "+1" is the first page, whatever it is labelled.
    expect(goToMatches("+1", pages, sections)[0]).toMatchObject({
      pageId: "p1",
      label: "i",
      position: 1,
    });
    // A number no page is labelled with is a position.
    expect(goToMatches("7", pages, sections)[0]!.pageId).toBe("p7");
    expect(goToMatches("IV", pages, sections)[0]!.pageId).toBe("p4");
    expect(goToMatches("9", pages, sections)).toEqual([]);
    expect(goToMatches(" ", pages, sections)).toEqual([]);
    // Two sections that both start at 1: both pages, each with its section.
    const twice = ["1", "2", "1", "2"].map((name, i) => ({
      selfId: `q${i + 1}`,
      index: i + 1,
      name,
    }));
    const two = [
      { prefix: "", labelStyle: "arabic", startPageIndex: 0 },
      { prefix: "B-", labelStyle: "arabic", startPageIndex: 2 },
    ];
    expect(
      goToMatches("1", twice, two).map((m) => [m.pageId, m.section]),
    ).toEqual([
      ["q1", { order: 1, prefix: "", labelStyle: "arabic" }],
      ["q3", { order: 2, prefix: "B-", labelStyle: "arabic" }],
    ]);
    // Pages before the first named section are the document's first.
    expect(
      goToMatches("1", twice, [two[1]!]).map((m) => m.section?.order),
    ).toEqual([1, 2]);
    // No sections: no section named.
    expect(goToMatches("2", twice, [])[0]!.section).toBeNull();
  });
});

describe("the Find & Replace commands", () => {
  const command = (id: string) => FIND_COMMANDS.find((c) => c.id === id)!;
  const withDoc = { document: { handle: { pageCount: 1 } } };

  test("apply with a document only, and open the panel, the dialog or Go To", async () => {
    covers("command:paged.edit.find");
    covers("command:paged.edit.replace");
    covers("command:paged.edit.goTo");
    for (const c of FIND_COMMANDS) {
      const when = c.when as (state: unknown) => boolean;
      expect(when({ document: { handle: null } })).toBe(false);
      expect(when(withDoc)).toBe(true);
    }
    const scope = createEditorScope();
    const paged = { scope } as never;
    await command("paged.edit.find").handler(paged);
    expect(findStoreOf(scope).get().focusSearch).toBe(1);
    await command("paged.edit.replace").handler(paged);
    expect(findStoreOf(scope).get().dialog).toBe(true);
    await command("paged.edit.goTo").handler(paged);
    expect(findStoreOf(scope).get()).toMatchObject({
      goTo: true,
      dialog: false,
    });
  });

  test("find next / previous select the engine's hits", async () => {
    covers("command:paged.edit.findNext");
    covers("command:paged.edit.findPrevious");
    const scope = createEditorScope();
    let selection: unknown = null;
    const paged = {
      scope,
      client: {
        send: async () => ({
          kind: "foundText",
          payload: { hits: [hit("u", 0, 3, "one"), hit("u", 8, 11, "one")] },
        }),
      },
      contentSelection: {
        contentSelectionRef: {
          get current() {
            return selection;
          },
        },
        setContentSelection: (s: unknown) => (selection = s),
      },
    } as never;
    setFindOptions(findStoreOf(scope), { find: "one" });
    await command("paged.edit.findNext").handler(paged);
    expect(selection).toEqual({ storyId: "u", start: 0, end: 3 });
    await command("paged.edit.findNext").handler(paged);
    expect(selection).toEqual({ storyId: "u", start: 8, end: 11 });
    await command("paged.edit.findPrevious").handler(paged);
    expect(selection).toEqual({ storyId: "u", start: 0, end: 3 });
  });

  test("the keys name the commands", () => {
    expect(FIND_KEYBINDINGS.map((k) => `${k.key}→${k.command}`)).toEqual([
      "cmd+f→paged.edit.find",
      "ctrl+f→paged.edit.find",
      "cmd+alt+f→paged.edit.replace",
      "ctrl+h→paged.edit.replace",
      "cmd+j→paged.edit.goTo",
      "ctrl+j→paged.edit.goTo",
    ]);
  });
});
