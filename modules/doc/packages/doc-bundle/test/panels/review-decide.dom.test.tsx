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

// Direct Layout 26.04 — the Review panel ("Word changes and comments") over
// the real engine: a Word document with five tracked changes by three
// reviewers. Filtered to Mina Cole, the second of her changes is shown in
// the text from the keyboard and rejected as the focused change; Undo
// restores exactly that change; switching the markup off and on keeps all
// five.

import { afterEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import { REVIEW_PANEL } from "../../src/word/review";
import { docxPresent, requireDocx } from "../conformance/harness";
import { docHost, drive, mount, type DocHarness } from "./harness";

let d: DocHarness | null = null;

afterEach(() => {
  cleanup();
  d?.dispose();
  d = null;
});

requireDocx("doc component — the Review panel (26.04)");

type Change = {
  id?: string | null;
  kind?: string | null;
  userName?: string | null;
  text?: string;
  offset: number;
  end?: number | null;
};

/** The document's tracked changes, as the engine lists them. */
async function changes() {
  const all = await d!.host.document.collection<Change>("trackedChanges");
  return all.map((c) => ({
    id: c.id,
    kind: c.kind,
    author: c.userName,
    text: c.text,
    offset: c.offset,
    end: c.end,
  }));
}

type Run = { text: string };
async function storyText() {
  const c = (await d!.host.document.storyContent("docx_s0")) as {
    paragraphs: Array<{ runs: Run[] }>;
  };
  return c.paragraphs.map((p) => p.runs.map((r) => r.text).join(""));
}

describe.skipIf(!docxPresent)(
  "the Review panel (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("DL-26.04 — filtered to Mina, the second change is revealed and rejected; Undo restores exactly that change; markup off and on keeps all five", async () => {
      covers("panel:media.paged.doc.panel.review");
      d = await docHost({ editor: true });
      await drive(() => d!.open("review-five.docx"));
      expect(d.panel(REVIEW_PANEL).title).toBe("Word changes and comments");
      // Search still finds it by its former title.
      expect(d.panel(REVIEW_PANEL).aliases).toContain("Review");
      const view = mount(d.panel(REVIEW_PANEL));
      const q = <T extends HTMLElement>(sel: string) =>
        view.container.querySelector<T>(sel);
      const rows = () =>
        [...view.container.querySelectorAll("[data-review-row]")].map((r) =>
          r.getAttribute("data-review-row"),
        );
      await waitFor(() => expect(rows()).toHaveLength(5), { timeout: 5000 });
      const before = await changes();
      const textBefore = await storyText();
      expect(before).toHaveLength(5);

      // Filter to Mina: the option names her count of the five.
      const filter = q<HTMLSelectElement>("[data-review-filter]")!;
      expect(
        [...filter.options].find((o) => o.value === "Mina Cole")!.textContent,
      ).toBe("Mina Cole · 2 of 5");
      await drive(() =>
        fireEvent.change(filter, { target: { value: "Mina Cole" } }),
      );
      expect(rows()).toEqual(["docx-r32", "docx-r34"]);
      expect(q('[data-review-row="docx-r34"]')!.textContent).toContain(
        "Deleted “rigid”",
      );
      // The bulk fold names the author and the count before deciding.
      expect(q("[data-review-bulk] summary")!.textContent).toBe(
        "Decide by author · 2 changes",
      );
      expect(q('[data-review-bulk-action="reject"]')!.textContent).toBe(
        "Reject 2 changes by Mina Cole",
      );

      // The second change, shown in the text from the keyboard: the first
      // row's Show in text, then the arrow key to the second.
      const show = (key: string) =>
        q<HTMLButtonElement>(`[data-review-show="${key}"]`)!;
      show("docx-r32").focus();
      await drive(() =>
        fireEvent.keyDown(show("docx-r32"), { key: "ArrowDown" }),
      );
      expect(document.activeElement).toBe(show("docx-r34"));
      expect(show("docx-r34").tagName).toBe("BUTTON");
      await drive(() => fireEvent.click(show("docx-r34")));
      // The text shown is the deleted word (content offsets: a paragraph
      // mark counts one; the document is ASCII).
      const reveal = d.editor!.reveals.at(-1)!;
      expect(reveal.storyId).toBe("docx_s0");
      expect(
        (await storyText()).join("\n").slice(reveal.start, reveal.end),
      ).toBe("rigid ");
      expect(q("[data-review-applies]")!.textContent).toBe(
        "Decision applies to · 1 change · Deleted “rigid”",
      );

      // Reject acts on the focused change, and on it only.
      await drive(() => fireEvent.click(q('[data-review-decide="reject"]')!));
      await waitFor(async () =>
        expect((await changes()).map((c) => c.id)).toEqual(
          before.filter((c) => c.id !== "docx-r34").map((c) => c.id),
        ),
      );
      await waitFor(() => expect(rows()).toEqual(["docx-r32"]));

      // Undo restores exactly that change: the same five, the same text.
      await drive(() => d!.host.document.undo());
      await waitFor(async () => expect(await changes()).toEqual(before));
      expect(await storyText()).toEqual(textBefore);
      await waitFor(() => expect(rows()).toEqual(["docx-r32", "docx-r34"]));

      // Markup off and on: the five revisions stay.
      const markup = q<HTMLSelectElement>("[data-review-view]")!;
      await drive(() =>
        fireEvent.change(markup, { target: { value: "none" } }),
      );
      expect(await changes()).toEqual(before);
      await drive(() => fireEvent.change(markup, { target: { value: "all" } }));
      expect(await changes()).toEqual(before);
      await drive(() => fireEvent.change(filter, { target: { value: "" } }));
      await waitFor(() => expect(rows()).toHaveLength(5));
    }, 60000);
  },
);
