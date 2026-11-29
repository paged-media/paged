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

// Doc ADR 611 on the real engine: section breaks in a row land where Word
// puts them. Each case opens `structure.docx`, makes Word's edits at the
// start of a paragraph (Enter, then section breaks, the caret put back at
// the paragraph's start before each, as Word leaves it) and holds the start
// rule of every paragraph of the first section's story against the
// sections Word made of the same edits (test/fixtures/
// section-breaks.word.json): a paragraph that opens a Word section starts
// as that section does (next page, odd page, even page; continuous: no
// rule), and nothing else changes. Empty paragraphs share one character
// offset, so the breaks must name their paragraph by its index.

import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import type { CommandContribution } from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  type HeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";

import { docBundle } from "../../src";
import { WORD_COMMAND } from "../../src/word/commands";
import {
  docxPresent,
  ENGINE_ANCHOR,
  fixture,
  requireDocx,
} from "../conformance/harness";

requireDocx("doc headless — section breaks in a row");

const STORY = "docx_s0";

type Edit =
  | "enter"
  | "sectionNextPage"
  | "sectionOddPage"
  | "sectionEvenPage"
  | "sectionContinuous";

const WORD = JSON.parse(
  readFileSync(
    new URL("../fixtures/section-breaks.word.json", import.meta.url),
    "utf8",
  ),
) as {
  cases: Array<{
    label: string;
    at: string;
    edits: Edit[];
    /** `[text, the w:type of the section break the mark carries | null]`. */
    paragraphs: Array<[string, string | null]>;
  }>;
};

/** How a Word section starts, as the engine's start rule says it. */
const RULE: Record<string, string> = {
  nextPage: "NextPage",
  oddPage: "NextOddPage",
  evenPage: "NextEvenPage",
  continuous: "",
};

/** The text a paragraph shows: the engine's marks of note references
 *  (private-use characters) and other control characters left out, its
 *  tabs kept. */
const shown = (t: string) => t.replace(/[^\P{C}\t]/gu, "");

describe.skipIf(!docxPresent)(
  "doc headless — section breaks in a row @feat:doc-word-fields",
  () => {
    let h: HeadlessHost | undefined;
    afterEach(() => {
      h?.dispose();
      h = undefined;
    });

    const open = async () => {
      const host = await createHeadlessHost({
        resolveFrom: ENGINE_ANCHOR,
        console: silent,
      });
      host.loadBundle(docBundle);
      const importer = host
        .importersContributed()
        .find((c) => c.id === "media.paged.doc.importer.docx")!;
      await host.newBlank(300, 300);
      await importer.import({
        name: "structure.docx",
        bytes: fixture("structure.docx"),
        mimeType: "",
        newDocument: true,
      });
      return host;
    };

    /** Every paragraph of the story: its text and its start rule, read by
     *  the paragraph's index (a caret that names its paragraph). */
    const read = async (host: HeadlessHost) => {
      const content = (await host.host.document.storyContent(STORY))!;
      const out: Array<{ text: string; rule: string }> = [];
      let chars = 0;
      for (const [i, p] of content.paragraphs.entries()) {
        const text = p.runs.map((r) => r.text).join("");
        const address = `storyRange:${STORY}@${chars}..${chars}#${i}`;
        const r = await host.runScript(
          `paged.get(${JSON.stringify(address)}, "paragraphStartParagraph")`,
        );
        expect(r.error).toBeNull();
        const value = JSON.parse(String(r.output[0])) as { value: string };
        out.push({ text: shown(text), rule: value.value });
        chars += [...text].length;
      }
      return out;
    };

    const edit = async (host: HeadlessHost, at: string, e: Edit) => {
      const found = await host.host.text.find({ find: at, storyId: STORY });
      const hit = found.hits[0]!;
      const caret = { storyId: STORY, start: hit.start, end: hit.start };
      if (e === "enter") {
        const r = await host.host.document.mutate({
          op: "insertText",
          args: { storyId: STORY, offset: caret.start, text: "\n", cell: null },
        });
        expect(r.applied).toBe(true);
        return;
      }
      host.setTextSelection(caret);
      const command = host.contributions.find(
        (c) => c.kind === "command" && c.id === WORD_COMMAND[e],
      )!.value as CommandContribution;
      expect(await command.handler(null)).toEqual({ applied: true });
    };

    for (const c of WORD.cases) {
      it(`${c.label}: the sections Word makes (${c.edits.join(", ")})`, async () => {
        h = await open();
        const before = await read(h);
        const at = before.findIndex((p) => p.text.startsWith(c.at));
        expect(at).toBeGreaterThanOrEqual(0);
        // The paragraph at the caret has no rule of its own, so a paragraph
        // that opens no Word section has none either.
        expect(before[at]!.rule).toBe("");
        for (const e of c.edits) await edit(h, c.at, e);
        const after = await read(h);
        const added = c.edits.length;
        expect(after.length).toBe(before.length + added);

        // Word's paragraphs of the same section (the story ends where the
        // first section's own break is).
        const word = c.paragraphs.slice(0, after.length);
        expect(word.at(-1)?.[1]).not.toBeNull();
        const opensSection = (i: number) => i > 0 && word[i - 1]![1] !== null;
        const sectionStart = (i: number) => {
          const end = word.findIndex((p, k) => k >= i && p[1] !== null);
          return RULE[word[end]![1]!]!;
        };
        const want = after.map((_, i) => {
          if (i < at) return before[i]!;
          if (i > at + added) return before[i - added]!;
          return {
            text: shown(word[i]![0]),
            rule: opensSection(i) ? sectionStart(i) : "",
          };
        });
        expect(after).toEqual(want);
      });
    }
  },
);
