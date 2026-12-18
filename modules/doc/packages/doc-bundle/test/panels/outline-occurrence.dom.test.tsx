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

// Direct Layout 26.01 (in part) — the Document outline over the real
// engine: a Word document whose two "Fold tests" headings fall on pages 2
// and 6. Each is labelled by its occurrence; the second is found and shown
// on page 6; the line saying what Word export does stays beside the
// filename in the panel's sticky header. The study's own acceptance (the
// "keeps the original text" warning while navigating) cannot hold: that
// warning means the text was not captured, and then there is no story to
// navigate (doc ADR 602, amendment of 2026-12-18).

import { afterEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";

import { docxPresent, requireDocx } from "../conformance/harness";
import { docHost, drive, mount, settlePages, type DocHarness } from "./harness";

const PANEL = "media.paged.doc.panel.outline";
let d: DocHarness | null = null;

afterEach(() => {
  cleanup();
  d?.dispose();
  d = null;
});

requireDocx("doc component — the Document outline (26.01)");

describe.skipIf(!docxPresent)(
  "the Document outline (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("the second “Fold tests” heading is found by its occurrence and shown on page 6, the export line beside the filename", async () => {
      covers("panel:media.paged.doc.panel.outline");
      d = await docHost({ editor: true });
      await drive(() => d!.open("outline-occurrences.docx"));
      const pages = await settlePages(d.h);
      const view = mount(d.panel(PANEL));
      const q = <T extends HTMLElement>(sel: string) =>
        view.container.querySelector<T>(sel);
      await waitFor(() => expect(q('[data-doc-panel="ready"]')).not.toBeNull());

      // What export does sits in the sticky header, beside the filename.
      const header = q("[data-doc-header]")!;
      expect(header.style.position).toBe("sticky");
      expect(header.textContent).toContain("outline-occurrences.docx");
      expect(
        header.querySelector('[data-doc-readiness="live"]')!.textContent,
      ).toBe("Your edits are written back into the .docx when you export it.");

      // Find a heading: the two "Fold tests" are told apart.
      await drive(() =>
        fireEvent.change(q("[data-doc-outline-search]")!, {
          target: { value: "fold" },
        }),
      );
      const found = [
        ...view.container.querySelectorAll<HTMLButtonElement>(
          "[data-doc-outline-reveal]",
        ),
      ];
      expect(found.map((b) => b.getAttribute("aria-label"))).toEqual([
        "Fold tests · First occurrence",
        "Fold tests · Second occurrence",
      ]);

      // The second goes to its own text, on page 6.
      await drive(() => fireEvent.click(found[1]!));
      await waitFor(() =>
        expect(q("[data-doc-outline-landed]")!.textContent).toBe(
          " · shown on p. 6",
        ),
      );
      const hits = (
        await d.host.text.find({ find: "Fold tests", storyId: "docx_s0" })
      ).hits;
      expect(hits).toHaveLength(2);
      expect(d.editor!.reveals.at(-1)!.start).toBe(hits[1]!.start);
      expect(d.editor!.activePage).toBe(pages[5]!);
      // The header is still the panel's first child after the jump.
      expect(q("[data-doc-header] [data-doc-readiness]")).not.toBeNull();

      // Import details and Styles and colors are folds behind their
      // counts, opened by keyboard (native disclosure).
      expect(q("[data-doc-diagnostics]")!.tagName).toBe("DETAILS");
      expect(q("[data-doc-styles] summary")!.textContent).toMatch(
        /^Styles and colors · \d+ styles?$/,
      );
    }, 60000);
  },
);
