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

// The Export PDF dialog's options: the form's shape and defaults, and the
// last-used options as stored (`paged.exportPdf.options.v1`).

import { isRecord, oneOf, parseStored } from "../../lib/stored-settings";
import type { Strings } from "@paged-media/strings";

import type { EditorScope } from "../../state/editor-scope";
import { CHECK } from "../checks/messages";
import { EXPORT_PDF } from "../messages";
import {
  bindStoredSetting,
  storedSetting,
  type SettingCodec,
} from "../../state/stored-setting";

/** Persisted last-used options (schema drift falls back to defaults). */
const OPTIONS_KEY = "paged.exportPdf.options.v1";

export interface PdfFormState {
  standard: "pdfx4" | "pdf17";
  outputIntentProfile: string; // "" = active working space
  colorPolicy: "preserveNumbers" | "convertToDestination";
  pageScope: "all" | "current" | "range";
  pageFrom: string; // 1-based in the UI
  pageTo: string;
  useDocumentBleed: boolean;
  bleedPt: string; // uniform custom bleed
  cropMarks: boolean;
  registrationMarks: boolean;
  colorBars: boolean;
  downsample: "off" | "300" | "150";
  bookmarks: boolean;
  headingOutline: boolean;
  tagged: boolean;
  /** A tagged PDF reads in the articles' order (engine ADR 1500). */
  articlesReadingOrder: boolean;
  /** Write the comments as PDF annotations (engine ADR 1055). */
  comments: boolean;
}

/** Set one field of the form (the dialog stores the result). */
export type SetPdfField = <K extends keyof PdfFormState>(
  key: K,
  value: PdfFormState[K],
) => void;

export const PDF_FORM_DEFAULTS: PdfFormState = {
  standard: "pdfx4",
  outputIntentProfile: "",
  colorPolicy: "preserveNumbers",
  pageScope: "all",
  pageFrom: "1",
  pageTo: "1",
  useDocumentBleed: true,
  bleedPt: "0",
  cropMarks: false,
  registrationMarks: false,
  colorBars: false,
  downsample: "off",
  bookmarks: false,
  headingOutline: false,
  tagged: false,
  articlesReadingOrder: false,
  comments: false,
};

/** The values each choice field may take (ADR 247's shape check). */
export const FORM_CHECKS = {
  standard: oneOf("pdf17", "pdfx4"),
  colorPolicy: oneOf("preserveNumbers", "convertToDestination"),
  pageScope: oneOf("all", "current", "range"),
  downsample: oneOf("off", "300", "150"),
} as const;

/** A form stored before the page scope existed (`allPages: false`) reads
 *  as a range. */
const FORM_CODEC: SettingCodec<PdfFormState> = {
  decode(raw) {
    const stored = parseStored(raw);
    if (
      isRecord(stored) &&
      !("pageScope" in stored) &&
      stored.allPages === false
    )
      return { ...stored, pageScope: "range" };
    return stored;
  },
  encode: (form) => JSON.stringify(form),
};

/** The last-used options, field by field: a value the dialog does not
 *  offer (`standard: "bogus"`) reads as the default rather than reaching
 *  the export (SH-103, ADR 247). */
export const PDF_OPTIONS_SETTING = storedSetting<PdfFormState>(
  OPTIONS_KEY,
  PDF_FORM_DEFAULTS,
  FORM_CHECKS,
  { codec: FORM_CODEC },
);

// Settings ▸ Stored choices lists it; a reset forgets it, and the dialog's
// next opening starts from the defaults.
bindStoredSetting(PDF_OPTIONS_SETTING);

/** `scope`'s stored form, or the defaults. */
export function loadPdfForm(scope: EditorScope): PdfFormState {
  return PDF_OPTIONS_SETTING.read(scope);
}

/** Store `form` as the last-used options. */
export function storePdfForm(scope: EditorScope, form: PdfFormState) {
  // A quota refusal drops it: last-used options are a convenience only.
  PDF_OPTIONS_SETTING.write(scope, form);
}

/** The pages a kept form exports, in words ("All pages", "Pages 2–5"). */
export function retainedPages(
  strings: Pick<Strings, "t">,
  form: PdfFormState,
): string {
  if (form.pageScope === "all") return strings.t(CHECK.pagesAll);
  if (form.pageScope === "current") return strings.t(EXPORT_PDF.currentPage);
  return form.pageFrom === form.pageTo
    ? strings.t(CHECK.pagesOne, { page: form.pageFrom })
    : strings.t(CHECK.pagesRange, { from: form.pageFrom, to: form.pageTo });
}
