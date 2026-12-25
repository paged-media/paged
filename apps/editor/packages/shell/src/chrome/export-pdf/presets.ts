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

// The Export PDF dialog's presets: the built-in ones and the user's named
// ones as stored (`paged.exportPdf.presets.v1`).

import { EXPORT_PDF } from "../messages";
import { isRecord, readStoredShape } from "../../lib/stored-settings";
import type { EditorScope } from "../../state/editor-scope";
import { storedSetting } from "../../state/stored-setting";
import { FORM_CHECKS, PDF_FORM_DEFAULTS, type PdfFormState } from "./options";

/** The user's named presets (ADR 247 shape check, entry by entry). */
const PRESETS_KEY = "paged.exportPdf.presets.v1";

/** The stored list; each entry is checked as it is read
 *  (`loadPdfPresets`). */
export const PDF_PRESETS_SETTING = storedSetting<unknown[]>(
  PRESETS_KEY,
  [],
  Array.isArray,
);

/** The fields a preset sets: everything but the pages and the profile,
 *  which belong to the document at hand. */
export type PresetFields = Omit<
  PdfFormState,
  "pageScope" | "pageFrom" | "pageTo" | "outputIntentProfile"
>;
const PRESET_FIELDS = Object.keys(PDF_FORM_DEFAULTS).filter(
  (k) =>
    !["pageScope", "pageFrom", "pageTo", "outputIntentProfile"].includes(k),
) as (keyof PresetFields)[];

/** A user's preset as stored. */
export interface StoredPreset {
  name: string;
  fields: Partial<PresetFields>;
}

/** A preset the dialog offers: a built-in one or a user's. */
export interface Preset extends StoredPreset {
  id: string;
}

/** The built-in presets: press, coated paper, office print, screen. */
function builtInPresets(t: (key: string) => string): Preset[] {
  return [
    {
      id: "builtin:press",
      name: t(EXPORT_PDF.presetPress),
      fields: {
        standard: "pdfx4",
        colorPolicy: "preserveNumbers",
        useDocumentBleed: true,
        cropMarks: true,
        registrationMarks: true,
        colorBars: false,
        downsample: "off",
      },
    },
    // The engine's `print-coated` profile (engine ADR 1511), but for the
    // output intent: the document's own, else `defaultIntent`.
    {
      id: "builtin:coated",
      name: t(EXPORT_PDF.presetCoated),
      fields: {
        standard: "pdfx4",
        colorPolicy: "preserveNumbers",
        useDocumentBleed: false,
        bleedPt: "8.504",
        cropMarks: false,
        registrationMarks: false,
        colorBars: false,
        downsample: "300",
      },
    },
    {
      id: "builtin:print",
      name: t(EXPORT_PDF.presetPrint),
      fields: {
        standard: "pdf17",
        colorPolicy: "preserveNumbers",
        useDocumentBleed: true,
        cropMarks: false,
        registrationMarks: false,
        colorBars: false,
        downsample: "300",
      },
    },
    {
      id: "builtin:screen",
      name: t(EXPORT_PDF.presetScreen),
      fields: {
        standard: "pdf17",
        colorPolicy: "preserveNumbers",
        useDocumentBleed: false,
        bleedPt: "0",
        cropMarks: false,
        registrationMarks: false,
        colorBars: false,
        downsample: "150",
        bookmarks: true,
        tagged: true,
        // A proof for the screen carries no review comments (Direct
        // Layout 13.19).
        comments: false,
      },
    },
  ];
}

/** Every preset the dialog offers: the built-in ones, then the user's
 *  (`user:<name>`). */
export function presetChoices(
  t: (key: string) => string,
  presets: readonly StoredPreset[],
): Preset[] {
  return [
    ...builtInPresets(t),
    ...presets.map((p) => ({ id: `user:${p.name}`, ...p })),
  ];
}

/** The output intent of a document that declares none: the only profile
 *  there is, else sheet-fed offset on coated paper (the engine's
 *  `print-coated`). Among others none is chosen: a file for the wrong
 *  press looks right until it is printed. */
function defaultIntent(profiles: readonly string[]): string | undefined {
  return profiles.length === 1
    ? profiles[0]
    : profiles.find((p) => /pso ?coated[ _]v3|fogra ?51/i.test(p));
}

/** `form` with a preset's fields. A preset that asks for PDF/X-4 needs an
 *  output intent: when the document has none to write and the form names no
 *  registered one, it takes `defaultIntent`, so the press preset exports a
 *  new blank document. With none to take the check says what is missing. */
export function withPreset(
  form: PdfFormState,
  fields: Partial<PresetFields>,
  print: { readonly intentActive: boolean },
  profiles: readonly string[],
): PdfFormState {
  const next = { ...form, ...fields };
  if (
    next.standard === "pdfx4" &&
    !print.intentActive &&
    !profiles.includes(next.outputIntentProfile)
  )
    next.outputIntentProfile = defaultIntent(profiles) ?? "";
  return next;
}

/** The user's presets as stored: an entry without a name, or with a field
 *  the dialog does not offer, keeps only what it may (ADR 247). */
export function loadPdfPresets(scope: EditorScope): StoredPreset[] {
  const out: StoredPreset[] = [];
  for (const entry of PDF_PRESETS_SETTING.read(scope).slice(0, MAX_PRESETS)) {
    if (!isRecord(entry) || typeof entry.name !== "string") continue;
    const name = entry.name.trim();
    if (!name) continue;
    const full = readStoredShape(entry.fields, PDF_FORM_DEFAULTS, FORM_CHECKS);
    const fields: Partial<PresetFields> = {};
    for (const k of PRESET_FIELDS)
      (fields as Record<string, unknown>)[k] = full[k];
    out.push({ name, fields });
  }
  return out;
}

/** `presets` with `form`'s preset fields saved as `name`: a preset of the
 *  same name is replaced, and the oldest go past the most kept. */
export function withSavedPreset(
  presets: readonly StoredPreset[],
  name: string,
  form: PdfFormState,
): StoredPreset[] {
  const fields: Partial<PresetFields> = {};
  for (const k of PRESET_FIELDS)
    (fields as Record<string, unknown>)[k] = form[k];
  return [...presets.filter((p) => p.name !== name), { name, fields }].slice(
    -MAX_PRESETS,
  );
}

/** Store the user's presets. */
export function storePdfPresets(
  scope: EditorScope,
  presets: readonly StoredPreset[],
) {
  // A quota refusal drops it: a preset is a convenience only.
  PDF_PRESETS_SETTING.write(scope, [...presets]);
}

const MAX_PRESETS = 20;
