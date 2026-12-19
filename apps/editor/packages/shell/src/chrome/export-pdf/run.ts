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

// One run of the Export PDF dialog: its phases, the options it sends the
// engine, and how its result is told (a PDF is only reported when its
// bytes are one).

import type {
  ExportPdfWireOptions,
  PreflightFinding,
} from "@paged-media/client";
import type { Strings } from "@paged-media/strings";
import { customBleedPt } from "../../lib/export-readiness";
import type { PrintOutputFacts } from "../../lib/print-output";
import { EXPORT_PDF } from "../messages";
import type { PdfFormState } from "./options";

export type Phase =
  | { kind: "idle" }
  | {
      kind: "exporting";
      stage: "preparing" | "pages" | "finishing";
      done: number;
      total: number;
    }
  | { kind: "error"; message: string }
  | { kind: "canceled"; message: string };

/** Whether `bytes` are a PDF file (UXI-FIL-005: an artefact the export did
 *  not produce is never reported as one). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return (
    bytes.length > 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

/** What the export sends the engine for `form` and the pages `span`
 *  (0-based, inclusive): the whole document is sent as no range. */
export function pdfWireOptions(
  form: PdfFormState,
  span: { from: number; to: number },
  pageCount: number,
  print: Pick<PrintOutputFacts, "outputIntent">,
  title: string,
): ExportPdfWireOptions {
  const bleed = form.useDocumentBleed ? null : customBleedPt(form);
  const allPages = span.from === 0 && span.to === pageCount - 1;
  return {
    standard: form.standard,
    outputIntentProfile:
      form.outputIntentProfile === "" ? null : form.outputIntentProfile,
    outputCondition:
      form.standard === "pdfx4"
        ? ((form.outputIntentProfile || print.outputIntent) ?? null)
        : null,
    colorPolicy: form.colorPolicy,
    pageFrom: allPages ? null : span.from,
    pageTo: allPages ? null : span.to,
    cropMarks: form.cropMarks,
    registrationMarks: form.registrationMarks,
    colorBars: form.colorBars,
    pageInfo: false,
    bleedOverridePt: bleed === null ? null : [bleed, bleed, bleed, bleed],
    downsamplePpi: form.downsample === "off" ? null : Number(form.downsample),
    title,
    bookmarks: form.bookmarks,
    headingOutline: form.headingOutline,
    tagged: form.tagged,
    articlesReadingOrder: form.tagged && form.articlesReadingOrder,
    comments: form.comments,
  };
}

/** The result toast's detail lines: the findings, each with its page, else
 *  the engine's diagnostics. */
export function findingLines(
  findings: readonly PreflightFinding[],
  diagnostics: readonly string[],
): readonly string[] {
  return findings.length > 0
    ? findings.map((f) =>
        f.pageIndex != null
          ? `${f.severity} · p${f.pageIndex + 1} · ${f.message}`
          : `${f.severity} · ${f.message}`,
      )
    : diagnostics;
}

/** The dialog's `data-export-status`. */
export function exportStatus(phase: Phase): "exporting" | "error" | "idle" {
  return phase.kind === "exporting"
    ? "exporting"
    : phase.kind === "error"
      ? "error"
      : "idle";
}

/** The words for where an export is: empty when none runs. */
export function stageText(phase: Phase, strings: Pick<Strings, "t">): string {
  return phase.kind !== "exporting"
    ? ""
    : phase.stage === "preparing"
      ? strings.t(EXPORT_PDF.stagePreparing)
      : phase.stage === "finishing"
        ? strings.t(EXPORT_PDF.stageFinishing)
        : strings.t(EXPORT_PDF.progress, {
            done: phase.done,
            total: phase.total,
          });
}
