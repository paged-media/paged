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

// Direct Layout 26.01 — the Document outline over the real engine. The
// export limits sit beside the filename in the panel's sticky header: what
// Word export writes back and what it keeps from the original. Going to the
// second of two "Fold tests" headings lands on its page, page 6, with that
// line still in view after the panel scrolls; and where nothing on the
// canvas maps back (a placement the host refused), the same place and the
// export both say Word export keeps the original text. The study's
// "original-text warning" is read as this export-limits line: doc ADR 602,
// amendment of 2026-12-18.

import { afterEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type {
  ExporterContribution,
  Mutation,
  MutationOutcome,
} from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { docxPresent, fixture, requireDocx } from "../conformance/harness";
import { docHost, drive, settlePages, type DocHarness } from "./harness";

const PANEL = "media.paged.doc.panel.outline";
const KEEPS =
  "Word export keeps the original text. Save a Paged copy to keep your edits.";
const harnesses: DocHarness[] = [];

afterEach(() => {
  cleanup();
  for (const d of harnesses.splice(0)) d.dispose();
});

requireDocx("doc component — the Document outline's export line (26.01)");

/** The panel in a container that scrolls, as a dock tab does. */
function mountScrolling(d: DocHarness) {
  const Component = d.panel(PANEL).component;
  return render(
    <div data-test-dock style={{ height: 240, overflowY: "auto" }}>
      <Component paged={undefined as never} api={undefined as never} />
    </div>,
  );
}

/** The export line is in the sticky header, beside the filename. */
function expectExportLineBesideFilename(
  root: HTMLElement,
  fileName: string,
): HTMLElement {
  const header = root.querySelector<HTMLElement>("[data-doc-header]")!;
  expect(header.style.position).toBe("sticky");
  expect(header.style.top).toBe("0px");
  expect(header.textContent).toContain(fileName);
  const line = header.querySelector<HTMLElement>("[data-doc-export]")!;
  expect(line.getAttribute("aria-label")).toBe("Saving back to Word");
  return line;
}

describe.skipIf(!docxPresent)(
  "the Document outline's export line (unavailable without bin/docx_js_bg.wasm)",
  () => {
    it("DL-26.01 — going to the second “Fold tests” lands on page 6 with the export limits beside the filename after scrolling; where nothing maps back, the header and the export say Word export keeps the original text", async () => {
      covers("panel:media.paged.doc.panel.outline");

      // 1. The document opened whole: the second "Fold tests" is found by
      //    its occurrence and shown on its page, page 6.
      const d = await docHost({ editor: true });
      harnesses.push(d);
      await drive(() => d.open("outline-occurrences.docx"));
      const pages = await settlePages(d.h);
      const view = mountScrolling(d);
      const q = <T extends HTMLElement>(sel: string) =>
        view.container.querySelector<T>(sel);
      await waitFor(() => expect(q('[data-doc-panel="ready"]')).not.toBeNull());
      const line = expectExportLineBesideFilename(
        view.container,
        "outline-occurrences.docx",
      );
      expect(
        line.querySelector('[data-doc-readiness="live"]')!.textContent,
      ).toBe("Your edits are written back into the .docx when you export it.");
      const limits = line.querySelector("[data-doc-export-limits]")!;
      expect(limits.textContent).toBe(
        "Everything else is kept as in the original. An edit Word cannot take is named in Activity and errors when you export.",
      );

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
        await d.host.text.find({ find: "Fold tests", storyId: "docx_s0" })
      ).hits;
      expect(hits).toHaveLength(2);
      expect(d.editor!.reveals.at(-1)!.start).toBe(hits[1]!.start);
      expect(d.editor!.activePage).toBe(pages[5]!);

      // 2. The panel scrolls; the header holding the export line is the
      //    sticky first block of the scrolled content, so it stays in view
      //    (happy-dom lays nothing out: the sticky placement is the check).
      const dock = q<HTMLElement>("[data-test-dock]")!;
      dock.scrollTop = 600;
      fireEvent.scroll(dock);
      const after = expectExportLineBesideFilename(
        view.container,
        "outline-occurrences.docx",
      );
      expect(after).toBe(line);
      expect(after.querySelector("[data-doc-export-limits]")).toBe(limits);
      const panel = q<HTMLElement>('[data-doc-panel="ready"]')!;
      expect(panel.firstElementChild).toBe(q("[data-doc-header]"));

      // Import details sit behind their count.
      expect(q("[data-doc-diagnostics]")!.tagName).toBe("DETAILS");
      expect(q("[data-doc-diagnostics] summary")!.textContent).toMatch(
        /^Import details · \d+ notes?$/,
      );

      // 3. Where nothing on the canvas maps back: a placement the host
      //    refused leaves no frame and no story. The header says so where
      //    the export line is, and so does the export.
      const r = await docHost({ picker: true });
      harnesses.push(r);
      const doc = r.host.document as {
        mutate(m: Mutation): Promise<MutationOutcome>;
      };
      const mutate = doc.mutate.bind(doc);
      doc.mutate = (m) =>
        m.op === "batch" || m.op === "insertTextFrame"
          ? Promise.resolve({
              applied: false,
              error: { code: "refused", message: "refused by the test host" },
            } as unknown as MutationOutcome)
          : mutate(m);
      const refused = mountScrolling(r);
      const source = fixture("outline-occurrences.docx");
      r.nextPick.push({ name: "outline-occurrences.docx", bytes: source });
      await drive(() =>
        fireEvent.click(
          refused.container.querySelector<HTMLButtonElement>(
            "[data-doc-insert]",
          )!,
        ),
      );
      await waitFor(
        () =>
          expect(
            refused.container.querySelector('[data-doc-panel="ready"]'),
          ).not.toBeNull(),
        { timeout: 4000 },
      );
      const kept = expectExportLineBesideFilename(
        refused.container,
        "outline-occurrences.docx",
      );
      const warning = kept.querySelector<HTMLElement>(
        '[data-doc-readiness="verbatim"]',
      )!;
      expect(warning.getAttribute("role")).toBe("status");
      expect(warning.textContent).toBe(KEEPS);
      expect(kept.querySelector("[data-doc-export-limits]")).toBeNull();

      const exporter = r.h
        .exportersContributed()
        .find(
          (c) => c.id === "media.paged.doc.exporter.docx",
        ) as ExporterContribution;
      const out = (await exporter.export()) as {
        bytes: Uint8Array;
        fileName: string;
      };
      expect(out.fileName).toBe("outline-occurrences.docx");
      expect(out.bytes).toEqual(source);
      expect(r.notified.at(-1)).toMatchObject({
        outcome: "recoverable-failure",
        reason: KEEPS,
        documentChanged: false,
      });
    }, 90000);
  },
);
