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

// The Document outline over the real engine, on a Word document whose
// second "Fold tests" heading opens its second section
// (`outline-sections.docx`: `outline-occurrences.docx` with a section break
// after page 5). A standalone document has one story per section, and the
// outline counts a heading's occurrences across all of them: the second
// is found in the second section's story and shown on page 6. Not a claim
// of DL-26.01 (doc ADR 602, amendment of 2026-12-18).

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

requireDocx("doc component — the Document outline across sections");

describe.skipIf(!docxPresent)(
  "the Document outline across sections (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("a repeated heading in a later section is found in that section's story and shown on its page", async () => {
      covers("panel:media.paged.doc.panel.outline");
      d = await docHost({ editor: true });
      await drive(() => d!.open("outline-sections.docx"));
      const pages = await settlePages(d.h);
      const view = mount(d.panel(PANEL));
      const q = <T extends HTMLElement>(sel: string) =>
        view.container.querySelector<T>(sel);
      await waitFor(() => expect(q('[data-doc-panel="ready"]')).not.toBeNull());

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

      await drive(() => fireEvent.click(found[1]!));
      await waitFor(() =>
        expect(q("[data-doc-outline-landed]")!.textContent).toBe(
          " · shown on p. 6",
        ),
      );
      const hits = (
        await d.host.text.find({ find: "Fold tests", storyId: "docx_s1" })
      ).hits;
      expect(hits).toHaveLength(1);
      const shown = d.editor!.reveals.at(-1)!;
      expect(shown.storyId).toBe("docx_s1");
      expect(shown.start).toBe(hits[0]!.start);
      expect(d.editor!.activePage).toBe(pages[5]!);

      // The first is still the first section's.
      await drive(() => fireEvent.click(found[0]!));
      await waitFor(() =>
        expect(q("[data-doc-outline-landed]")!.textContent).toBe(
          " · shown on p. 2",
        ),
      );
      expect(d.editor!.reveals.at(-1)!.storyId).toBe("docx_s0");
    }, 60000);
  },
);
