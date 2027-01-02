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
//
// An application whose document is its module's (a workbook) shows how it
// comes onto paper first (its kind's `print`, editor ADR 1266), and prints
// the PDF it made through the same door, `host.shell.printPdf`.

import type { PrintPdfOptions, PrintPdfOutcome } from "@paged-media/plugin-api";
import {
  commandNeeds,
  documentKindOf,
  documentTitleOf,
  operationFeedbackOf,
  scopeOf,
  whenNeeds,
  type CommandContribution,
  type EditorScope,
  type PagedEditor,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { downloadBytes, safeDownloadName } from "../document/shell-file-saver";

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
  return `${documentTitleOf(null, sourceName)} (print).pdf`;
}

interface PrintDoors {
  print?: typeof printPdf;
  download?: (bytes: Uint8Array, name: string) => void;
}

/** Print a PDF and say what became of it: the dialog, or the file to print
 *  where the browser shows none. */
export async function printAndSay(
  scope: EditorScope,
  { bytes, suggestedName }: PrintPdfOptions,
  doors: PrintDoors = {},
): Promise<PrintPdfOutcome> {
  const feedback = operationFeedbackOf(scope);
  const of = {
    action: t(M.action),
    document: "unchanged",
    source: PAGED_FILE_PRINT,
  } as const;
  if ((await (doors.print ?? printPdf)(bytes, suggestedName)) === "opened") {
    feedback.report({ ...of, outcome: "success", title: t(M.opened) });
    return "opened";
  }
  const name = safeDownloadName(suggestedName);
  (doors.download ?? ((b, n) => downloadBytes(b, n, "application/pdf")))(
    bytes,
    name,
  );
  feedback.report({
    ...of,
    outcome: "blocked",
    reason: t(M.downloaded, { name }),
  });
  return "downloaded";
}

export function buildPrintCommands(
  deps: { sourceName: () => string | null } & PrintDoors,
): CommandContribution[] {
  return [
    {
      id: PAGED_FILE_PRINT,
      get title() {
        return t(M.command);
      },
      category: "File",
      when: whenNeeds("file"),
      applicability: commandNeeds("file"),
      handler: async (paged) => {
        const editor = paged as PagedEditor;
        const scope = scopeOf(paged);
        const kind = editor.registries && documentKindOf(editor);
        if (kind?.print) return kind.print();
        let bytes: Uint8Array;
        try {
          ({ bytes } = await editor.client.exportPdf({ standard: "pdf17" }));
        } catch (err) {
          operationFeedbackOf(scope).report({
            action: t(M.action),
            outcome: "recoverable-failure",
            reason: t(M.failed),
            detail: err instanceof Error ? err.message : String(err),
            document: "unchanged",
            source: PAGED_FILE_PRINT,
          });
          return;
        }
        const suggestedName = printFileName(deps.sourceName());
        await printAndSay(scope, { bytes, suggestedName }, deps);
      },
    },
  ];
}
