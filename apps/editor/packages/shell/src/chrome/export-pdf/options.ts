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

import {
  isRecord,
  oneOf,
  parseStored,
  readStoredShape,
} from "../../lib/stored-settings";
import type { StorageAdapter } from "../../state/storage";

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
  comments: false,
};

/** The values each choice field may take (ADR 247's shape check). */
export const FORM_CHECKS = {
  standard: oneOf("pdf17", "pdfx4"),
  colorPolicy: oneOf("preserveNumbers", "convertToDestination"),
  pageScope: oneOf("all", "current", "range"),
  downsample: oneOf("off", "300", "150"),
} as const;

/** The stored form, field by field: a value the dialog does not offer
 *  (`standard: "bogus"`) reads as the default rather than reaching the
 *  export (SH-103, ADR 247). A form stored before the page scope existed
 *  (`allPages: false`) reads as a range. */
export function loadPdfForm(storage: StorageAdapter): PdfFormState {
  let raw: string | null = null;
  try {
    raw = storage.getItem(OPTIONS_KEY);
  } catch {
    return PDF_FORM_DEFAULTS;
  }
  const stored = parseStored(raw);
  const form = readStoredShape(stored, PDF_FORM_DEFAULTS, FORM_CHECKS);
  if (isRecord(stored) && !("pageScope" in stored) && stored.allPages === false)
    return { ...form, pageScope: "range" };
  return form;
}

/** Store `form` as the last-used options. */
export function storePdfForm(storage: StorageAdapter, form: PdfFormState) {
  try {
    storage.setItem(OPTIONS_KEY, JSON.stringify(form));
  } catch {
    /* quota — last-used options are a convenience only */
  }
}
