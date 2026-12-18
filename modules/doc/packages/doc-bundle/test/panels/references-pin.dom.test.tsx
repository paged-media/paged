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

// Direct Layout 26.03 — the References panel over the real engine: a Word
// document in two sections, the first five pages long, the second with two
// footnotes. With the caret after "shape" on page 6, Footnote opens Notes
// with focus in the note's text and the insertion point pinned; visiting
// an existing note moves the caret, and the panel returns to the pinned
// point; Insert puts the marker at the original caret, and section 1 is
// untouched.

import { afterEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { CommandContribution } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { WORD_COMMAND } from "../../src/word/commands";
import { REFERENCES_PANEL } from "../../src/word/structure";
import { docxPresent, requireDocx } from "../conformance/harness";
import { docHost, drive, mount, settlePages, type DocHarness } from "./harness";

let d: DocHarness | null = null;

afterEach(() => {
  cleanup();
  d?.dispose();
  d = null;
});

requireDocx("doc component — the References panel (26.03)");

type Run = { text: string };
async function paragraphs(storyId: string) {
  const c = (await d!.host.document.storyContent(storyId)) as {
    paragraphs: Array<{ runs: Run[] }>;
  };
  return c.paragraphs.map((p) => p.runs.map((r) => r.text).join(""));
}

const NOTE = "\u{E01C}";

describe.skipIf(!docxPresent)(
  "the References panel (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("DL-26.03 — Footnote after “shape” on page 6 keeps the insertion point while an existing note is visited; the marker lands at the original caret and section 1 is untouched", async () => {
      covers("panel:media.paged.doc.panel.references");
      d = await docHost({ editor: true, picker: true });
      await drive(() => d!.open("references-sections.docx"));
      const pages = await settlePages(d.h);
      const sectionOne = await paragraphs("docx_s0");
      const sectionTwo = await paragraphs("docx_s1");
      expect(sectionTwo[1]).toBe("The crease holds its shape after folding.");

      // The caret after "shape", on the sixth page.
      const hit = (
        await d.host.text.find({ find: "shape", storyId: "docx_s1" })
      ).hits[0]!;
      await drive(() =>
        d!.host.viewport.revealText({
          storyId: "docx_s1",
          start: hit.start,
          end: hit.end,
        }),
      );
      expect(d.editor!.activePage).toBe(pages[5]!);
      const caret = { storyId: "docx_s1", start: hit.end, end: hit.end };
      await drive(() => d!.editor!.setSelection(caret));

      // Footnote opens References on Notes, focus in the note's text, the
      // insertion point pinned.
      const view = mount(d.panel(REFERENCES_PANEL));
      const q = <T extends HTMLElement>(sel: string) =>
        view.container.querySelector<T>(sel);
      await drive(() => fireEvent.click(q('[data-ref-tab="setup"]')!));
      const footnote = d.h.contributions.find(
        (c) => c.kind === "command" && c.id === WORD_COMMAND.footnote,
      )!.value as CommandContribution;
      await drive(() => footnote.handler(null));
      expect(d.opened).toContain(REFERENCES_PANEL);
      expect(q('[data-ref-tab="notes"]')!.getAttribute("aria-selected")).toBe(
        "true",
      );
      expect(document.activeElement).toBe(q('[data-ref-input="note"]'));
      await waitFor(() =>
        expect(q("[data-ref-pin]")!.textContent).toBe(
          "Insert at · after “shape”",
        ),
      );
      // Nothing was inserted yet.
      expect(await paragraphs("docx_s1")).toEqual(sectionTwo);

      // Visit an existing note: the caret goes to its marker.
      await waitFor(() =>
        expect(view.container.querySelectorAll("[data-ref-note]")).toHaveLength(
          2,
        ),
      );
      await drive(() => fireEvent.click(q("[data-ref-note]")!));
      expect(d.editor!.selection).not.toEqual(caret);
      expect(d.editor!.selection!.storyId).toBe("docx_s1");
      // The pinned point stays, and the panel returns to it.
      expect(q("[data-ref-pin]")!.textContent).toBe(
        "Insert at · after “shape”",
      );
      await drive(() => fireEvent.click(q('[data-ref-action="return"]')!));
      expect(d.editor!.selection).toEqual(caret);

      // Wander off once more, then insert: the marker lands at the
      // original caret.
      await drive(() => fireEvent.click(q("[data-ref-note]")!));
      const text = q<HTMLTextAreaElement>('[data-ref-input="note"]')!;
      await drive(() =>
        fireEvent.change(text, { target: { value: "Score before folding." } }),
      );
      await drive(() => fireEvent.click(q('[data-ref-action="footnote"]')!));
      await waitFor(async () =>
        expect((await paragraphs("docx_s1"))[1]).toBe(
          `The crease holds its shape${NOTE} after folding.`,
        ),
      );
      const after = await paragraphs("docx_s1");
      expect(after.filter((_, i) => i !== 1)).toEqual(
        sectionTwo.filter((_, i) => i !== 1),
      );
      const notes = await d.host.document.collection<{ text: string }>(
        "footnotes",
      );
      expect(notes.map((n) => n.text)).toContain("Score before folding.");
      // Section 1 is untouched.
      expect(await paragraphs("docx_s0")).toEqual(sectionOne);

      // Setup names the section's page range.
      await drive(() => fireEvent.click(q('[data-ref-tab="setup"]')!));
      await waitFor(() =>
        expect(q("[data-ref-range]")!.textContent).toBe(
          "Section 2 · pages 6–6",
        ),
      );
    }, 60000);
  },
);
