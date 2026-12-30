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

import type { ExportPdfWireOptions } from "@paged-media/client";
import { PDF_PROFILES } from "@paged-media/helpers";
import {
  isRecord,
  oneOf,
  parseStored,
  type FieldCheck,
} from "../../lib/stored-settings";
import { printStandardLabel, type PdfStandard } from "../../lib/print-output";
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
  standard: PdfStandard;
  outputIntentProfile: string; // "" = active working space
  colorPolicy: PdfColorPolicy;
  pageScope: "all" | "current" | "range";
  pageFrom: string; // 1-based in the UI
  pageTo: string;
  useDocumentBleed: boolean;
  /** A custom bleed: one length for every side, or four (top, inside,
   *  bottom, outside). */
  bleedPt: string;
  cropMarks: boolean;
  registrationMarks: boolean;
  colorBars: boolean;
  pageInfo: boolean;
  /** The resolution finer pictures are resampled to, in ppi, or "off". */
  downsample: string;
  bookmarks: boolean;
  headingOutline: boolean;
  tagged: boolean;
  /** A tagged PDF reads in the articles' order (engine ADR 1500). */
  articlesReadingOrder: boolean;
  /** Write the comments as PDF annotations (engine ADR 1055). */
  comments: boolean;
  /** What the preset sets beyond the fields above (its JPEG quality, the
   *  PDF version), as the engine's message spells it. */
  more: Partial<ExportPdfWireOptions>;
}

/** What becomes of the document's colours: numbers kept, converted to the
 *  output intent's CMYK, or converted to sRGB. */
export type PdfColorPolicy =
  "preserveNumbers" | "convertToDestination" | "convertToSrgb";

/** Set one field of the form (the dialog stores the result). */
export type SetPdfField = <K extends keyof PdfFormState>(
  key: K,
  value: PdfFormState[K],
) => void;

/** How a standard that allows no transparency flattens it: as the engine's
 *  profile for it does. */
function flatteningOf(standard: PdfStandard): Partial<ExportPdfWireOptions> {
  const profile = PDF_PROFILES.find((p) => p.options.standard === standard);
  const { flattener, flattenerPreset } = (profile?.options ??
    {}) as Partial<ExportPdfWireOptions>;
  return flattener ? { flattener, flattenerPreset } : {};
}

/** `form` with one field changed by hand. What the preset set along with
 *  the field goes: a resolution of one's own is not resampled at the
 *  preset's thresholds. */
export function withField<K extends keyof PdfFormState>(
  form: PdfFormState,
  key: K,
  value: PdfFormState[K],
): PdfFormState {
  const next = { ...form, [key]: value };
  if (key === "downsample") {
    const {
      downsampleAbovePpi: _above,
      grayDownsamplePpi: _gray,
      grayDownsampleAbovePpi: _grayAbove,
      monoDownsamplePpi: _mono,
      monoDownsampleAbovePpi: _monoAbove,
      ...more
    } = form.more;
    next.more = more;
  }
  if (key === "standard") {
    const {
      pdfVersion: _version,
      flattener: _flattener,
      flattenerPreset: _preset,
      flattenText: _text,
      ...more
    } = form.more;
    next.more = { ...more, ...flatteningOf(next.standard) };
  }
  return next;
}

/** The standard `form` writes, in words: a plain PDF's names its version. */
export function formStandardLabel(
  form: Pick<PdfFormState, "standard" | "more">,
): string {
  return printStandardLabel(form.standard, form.more.pdfVersion);
}

/** "off", or a resolution. */
const isDownsample: FieldCheck = (value) =>
  value === "off" || (typeof value === "string" && Number(value) > 0);

/** The values each choice field may take (ADR 247's shape check). */
export const FORM_CHECKS = {
  standard: oneOf("pdf17", "pdfx4", "pdfx1a", "pdfx3"),
  colorPolicy: oneOf(
    "preserveNumbers",
    "convertToDestination",
    "convertToSrgb",
  ),
  pageScope: oneOf("all", "current", "range"),
  downsample: isDownsample,
  more: isRecord,
} as const;

/** What a preset sets: everything but the pages and the title, which
 *  belong to the document at hand. */
export type PresetOptions = Partial<ExportPdfWireOptions>;

/** The form's fields as `options` set them; what they leave out is off. */
export function presetForm(
  options: PresetOptions,
): Omit<
  PdfFormState,
  "pageScope" | "pageFrom" | "pageTo" | "outputIntentProfile"
> {
  const {
    standard,
    colorPolicy,
    colorDestination,
    cropMarks,
    registrationMarks,
    colorBars,
    pageInfo,
    bleedOverridePt,
    downsamplePpi,
    bookmarks,
    headingOutline,
    tagged,
    articlesReadingOrder,
    comments,
    // The document's own, and the intent, which `withPreset` finds.
    title: _title,
    pageFrom: _from,
    pageTo: _to,
    outputIntentProfile: _intent,
    outputCondition: _condition,
    ...more
  } = options;
  const converts = colorPolicy === "convertToDestination";
  return {
    standard: FORM_CHECKS.standard(standard)
      ? (standard as PdfStandard)
      : "pdf17",
    colorPolicy: !converts
      ? "preserveNumbers"
      : colorDestination === "srgb"
        ? "convertToSrgb"
        : "convertToDestination",
    useDocumentBleed: !bleedOverridePt,
    bleedPt: bleedOverridePt ? bleedText(bleedOverridePt) : "0",
    cropMarks: cropMarks ?? false,
    registrationMarks: registrationMarks ?? false,
    colorBars: colorBars ?? false,
    pageInfo: pageInfo ?? false,
    downsample: downsamplePpi ? String(downsamplePpi) : "off",
    bookmarks: bookmarks ?? false,
    headingOutline: headingOutline ?? false,
    tagged: tagged ?? false,
    articlesReadingOrder: articlesReadingOrder ?? false,
    comments: comments ?? false,
    more,
  };
}

/** A bleed as the dialog shows it: one length when every side is the same.
 *  To 1/1000 pt, as the field takes it. */
function bleedText(sides: readonly number[]): string {
  const text = sides.map((n) => String(Math.round(n * 1000) / 1000));
  return text.every((side) => side === text[0]) ? text[0]! : text.join(" ");
}

/** The form as the engine's `print` profile fills it, over every page: what
 *  a first export starts from. */
export const PRINT_FORM: PdfFormState = {
  ...presetForm(
    PDF_PROFILES.find((p) => p.name === "print")!.options as PresetOptions,
  ),
  outputIntentProfile: "",
  pageScope: "all",
  pageFrom: "1",
  pageTo: "1",
};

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
  PRINT_FORM,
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
