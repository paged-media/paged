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

// Export PDF's Review (Direct Layout 13.19; editor ADR 1221, amended
// 2026-12-18), over the real engine: Review repeats what Export will
// write, from the live form, and the file it names is the file that
// arrives. Switching from a 96-page print job with comments to the
// two-page screen proof and exporting once writes a two-page PDF with no
// comment annotations. Handed to the browser, the result says "Download
// started"; written to a file the user chose, "File written".

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { notifyExportPdfDialog, operationFeedbackOf } from "@paged-media/shell";

import {
  countingHandle,
  disposeFileShell,
  mountFileShell,
  settle,
} from "./support/file-shell";

afterEach(() => {
  disposeFileShell();
  cleanup();
});

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel);

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 1000; i++) {
    if (check()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error(`never: ${what}`);
}

/** Review's value for `row`. */
const review = (row: string) =>
  q(`[data-export-review="${row}"] dd`)?.textContent ?? "";

/** The PDF's page objects and comment annotations, read from its bytes
 *  (the engine writes its object dictionaries uncompressed). */
function pdfFacts(bytes: Uint8Array) {
  const text = new TextDecoder("latin1").decode(bytes);
  return {
    pages: text.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0,
    annots: /\/Annots/.test(text),
    comments: text.match(/\/Subtype\s*\/(Text|Popup)\b/g)?.length ?? 0,
  };
}

describe("Direct Layout 13.19: Export PDF", () => {
  test("DL-13.19 — from a 96-page print job to a two-page proof, exported once: two PDF pages, no comment annotations, and the file Review names", async () => {
    const s = await mountFileShell();
    await s.client.newBlankDocument(612, 792, undefined, { pages: 96 });
    const bytes = await s.client.exportPaged();
    await s.open(countingHandle("Fieldwork-04.paged", bytes));
    expect(await s.pageCount()).toBe(96);
    // A review comment on page 6: the print job carries it, the proof
    // does not.
    const pages = (await s.client.collection("pages")) as Array<{
      selfId: string;
    }>;
    const reply = await s.client.mutate({
      op: "insertCommentThread",
      args: {
        anchor: { kind: "page", page: pages[5]!.selfId, at: [16, 24] },
        comment: {
          author: "Reviewer",
          initials: "R",
          date: "2026-12-18T09:00:00Z",
          text: "Check the caption.",
        },
      },
    } as never);
    expect(reply.kind).toBe("mutationApplied");

    // What the browser is handed, by name and by bytes.
    const handed: Array<{ name: string; bytes: Promise<ArrayBuffer> }> = [];
    let lastBlob: Blob | null = null;
    const createObjectURL = URL.createObjectURL;
    const revokeObjectURL = URL.revokeObjectURL;
    const click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (b: Blob) => {
      lastBlob = b;
      return "blob:export";
    };
    URL.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      if (lastBlob)
        handed.push({ name: this.download, bytes: lastBlob.arrayBuffer() });
    };
    try {
      await act(async () => notifyExportPdfDialog(s.scope, "open"));
      await settle();
      // Review, Options, Checks name the dialog's sections.
      expect(
        [...document.querySelectorAll("[data-export-section]")].map(
          (b) => b.textContent,
        ),
      ).toEqual(["Review", "Options", "Checks"]);

      // The print job: every page, comments as annotations.
      await act(async () => {
        fireEvent.change(q("[data-export-preset]")!, {
          target: { value: "builtin:standard" },
        });
      });
      await act(async () => {
        fireEvent.click(q("[data-export-comments]")!);
      });
      expect(review("pages")).toBe("1–96 · 96 pages");
      expect(review("comments")).toBe("Included");

      // The two-page screen proof: the preset, then pages 6–7.
      await act(async () => {
        fireEvent.change(q("[data-export-preset]")!, {
          target: { value: "builtin:screen" },
        });
      });
      await act(async () => {
        fireEvent.click(q('[data-export-page-scope-option="range"]')!);
      });
      await act(async () => {
        fireEvent.change(q("[data-export-page-from]")!, {
          target: { value: "6" },
        });
      });
      await act(async () => {
        fireEvent.change(q("[data-export-page-to]")!, {
          target: { value: "7" },
        });
      });
      await until(
        () =>
          q("[data-export-dialog]")?.hasAttribute("data-export-ready") ?? false,
        "the export is ready",
      );
      // Review says what Export will write, from the form as it is now.
      expect(review("standard")).toBe("PDF 1.7");
      expect(review("pages")).toBe("6–7 · 2 pages");
      expect(review("images")).toBe("150 ppi");
      expect(review("tagged")).toBe("On");
      expect(review("comments")).toBe("Excluded");
      // The file is named after the document (a blank one: "document").
      expect(review("file")).toMatch(/^.+\.pdf$/);
      expect(review("destination")).toBe("Downloads");
      // Its check is the live one the Checks section shows.
      const blockers = Number(
        q("[data-export-step=readiness]")!.getAttribute("data-export-blockers"),
      );
      expect(blockers).toBe(0);
      expect(
        q("[data-export-review-check]")!.getAttribute(
          "data-export-review-check",
        ),
      ).toBe(
        Number(
          q("[data-export-step=readiness]")!.getAttribute(
            "data-export-warnings",
          ),
        ) > 0
          ? "warnings"
          : "passed",
      );
      const fileInReview = review("file");

      // Only Export starts writing: nothing was handed over before it.
      expect(handed).toHaveLength(0);
      await act(async () => {
        fireEvent.click(q("[data-export-confirm]")!);
      });
      await until(() => handed.length > 0, "the PDF is handed over");
      await until(
        () => q("[data-export-dialog]") === null,
        "the dialog closes",
      );
      expect(handed).toHaveLength(1);
      expect(handed[0]!.name).toBe(fileInReview);
      const pdf = pdfFacts(new Uint8Array(await handed[0]!.bytes));
      expect(pdf.pages).toBe(2);
      expect(pdf.comments).toBe(0);
      expect(pdf.annots).toBe(false);
      // A download is a request: the result says it started.
      expect(operationFeedbackOf(s.scope).snapshot().log.at(-1)?.title).toBe(
        `Download started: ${fileInReview} · 2 pages`,
      );

      // Where the platform can ask, Review offers a file; written, the
      // result says so.
      const target = countingHandle("Fieldwork-04-proof.pdf", new Uint8Array());
      s.answerSaveQuestion(async () => ({ kind: "picked", handle: target }));
      await act(async () => notifyExportPdfDialog(s.scope, "open"));
      await settle();
      await act(async () => {
        fireEvent.change(q("[data-export-destination]")!, {
          target: { value: "file" },
        });
      });
      await until(
        () =>
          q("[data-export-dialog]")?.hasAttribute("data-export-ready") ?? false,
        "the export is ready again",
      );
      await act(async () => {
        fireEvent.click(q("[data-export-confirm]")!);
      });
      await until(() => target.writes === 1, "the chosen file is written");
      await until(
        () => q("[data-export-dialog]") === null,
        "the dialog closes",
      );
      expect(handed).toHaveLength(1);
      expect(s.asked).toEqual([fileInReview]);
      const written = new Uint8Array(
        await (await target.getFile()).arrayBuffer(),
      );
      expect(pdfFacts(written).pages).toBe(2);
      expect(operationFeedbackOf(s.scope).snapshot().log.at(-1)?.title).toBe(
        "File written: Fieldwork-04-proof.pdf · 2 pages",
      );
    } finally {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
      HTMLAnchorElement.prototype.click = click;
    }
  });
});
