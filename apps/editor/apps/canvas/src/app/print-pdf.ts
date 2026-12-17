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

// File ▸ Print… (Direct Layout DG; the menu row was a "soon" seam until
// now). The editor prints what it exports: the document becomes a PDF (the
// same export door as Export PDF), the PDF goes into a hidden, sandboxed
// iframe of the editor's own page, and that frame's print dialog opens.
// The sandbox admits only what printing needs: the parent may reach the
// frame (same origin, a blob URL of this page) and the frame may open the
// print dialog (modals); no scripts, forms, popups or navigation.
//
// A browser that will not show the PDF in such a frame, or whose frame
// will not open its print dialog, is told honestly: the PDF is handed over
// as a download, named as one, to print from a PDF reader. Nothing claims
// a print happened: the editor only knows that the dialog opened.

import {
  commandNeeds,
  operationFeedbackOf,
  scopeOf,
  whenNeeds,
  type CommandContribution,
  type PagedEditor,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { downloadBytes } from "../document/shell-file-saver";

const M = defineMessages("app.print", {
  command: "Print…",
  action: "Print",
  opened: "The print dialog opened",
  downloaded:
    "This browser did not open its print dialog for the PDF. Download started: {name}; print it from a PDF reader.",
  failed: "The PDF to print could not be made",
});

/** File ▸ Print…. */
export const PAGED_FILE_PRINT = "paged.file.print";

/** The PDF-to-print's frame: its sandbox tokens (see the header). */
export const PRINT_SANDBOX = "allow-same-origin allow-modals";

export type PrintOutcome = "opened" | "blocked";

/**
 * Open the print dialog for `bytes` (a PDF) in a hidden, sandboxed frame
 * of `doc`. Resolves "opened" once the frame's print dialog was asked for,
 * "blocked" when the frame did not load within `timeoutMs` or would not
 * print. The frame goes when the dialog closes (`afterprint`), or after a
 * minute.
 */
export function printPdf(
  bytes: Uint8Array,
  title: string,
  options: { doc?: Document; timeoutMs?: number } = {},
): Promise<PrintOutcome> {
  const doc = options.doc ?? document;
  const url = URL.createObjectURL(
    new Blob([bytes.slice()], { type: "application/pdf" }),
  );
  const frame = doc.createElement("iframe");
  frame.setAttribute("sandbox", PRINT_SANDBOX);
  frame.setAttribute("title", title);
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.dataset.pagedPrint = "";
  frame.style.cssText =
    "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    frame.remove();
    URL.revokeObjectURL(url);
  };
  return new Promise<PrintOutcome>((resolve) => {
    const timer = setTimeout(() => {
      remove();
      resolve("blocked");
    }, options.timeoutMs ?? 15_000);
    frame.addEventListener("load", () => {
      clearTimeout(timer);
      const view = frame.contentWindow;
      try {
        if (!view) throw new Error("no frame window");
        view.addEventListener("afterprint", remove, { once: true });
        view.focus();
        view.print();
      } catch {
        remove();
        resolve("blocked");
        return;
      }
      setTimeout(remove, 60_000);
      resolve("opened");
    });
    frame.src = url;
    doc.body.append(frame);
  });
}

/** The file name of the PDF handed over when the frame will not print. */
export function printFileName(sourceName: string | null): string {
  const base = (sourceName ?? "document").replace(/\.[a-z0-9]+$/i, "");
  return `${base || "document"} (print).pdf`;
}

export function buildPrintCommands(deps: {
  sourceName: () => string | null;
  print?: typeof printPdf;
  download?: (bytes: Uint8Array, name: string) => void;
}): CommandContribution[] {
  return [
    {
      id: PAGED_FILE_PRINT,
      get title() {
        return t(M.command);
      },
      category: "File",
      when: whenNeeds("document"),
      applicability: commandNeeds("document"),
      handler: async (paged) => {
        const editor = paged as PagedEditor;
        const feedback = operationFeedbackOf(scopeOf(paged));
        const name = printFileName(deps.sourceName());
        let bytes: Uint8Array;
        try {
          ({ bytes } = await editor.client.exportPdf({ standard: "pdf17" }));
        } catch (err) {
          feedback.report({
            action: t(M.action),
            outcome: "recoverable-failure",
            reason: t(M.failed),
            detail: err instanceof Error ? err.message : String(err),
            document: "unchanged",
            source: PAGED_FILE_PRINT,
          });
          return;
        }
        const outcome = await (deps.print ?? printPdf)(bytes, name);
        if (outcome === "opened") {
          feedback.report({
            action: t(M.action),
            outcome: "success",
            title: t(M.opened),
            document: "unchanged",
            source: PAGED_FILE_PRINT,
          });
          return;
        }
        (deps.download ?? ((b, n) => downloadBytes(b, n, "application/pdf")))(
          bytes,
          name,
        );
        feedback.report({
          action: t(M.action),
          outcome: "blocked",
          reason: t(M.downloaded, { name }),
          document: "unchanged",
          source: PAGED_FILE_PRINT,
        });
      },
    },
  ];
}
