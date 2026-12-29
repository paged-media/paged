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

// The Export PDF dialog's presets: the engine's profiles, as the command
// line's `--profile` names them, and the user's named ones as stored
// (`paged.exportPdf.presets.v1`). A preset is what it sets, in the engine
// message's spelling; a user's leaves the editor as a profile file the
// command line reads too (engine ADR 1531).

import type { ExportPdfWireOptions } from "@paged-media/client";
import { PDF_PROFILES } from "@paged-media/helpers";
import { isPdfX, type PdfStandard } from "../../lib/print-output";
import { isRecord, readStoredShape } from "../../lib/stored-settings";
import type { EditorScope } from "../../state/editor-scope";
import { storedSetting } from "../../state/stored-setting";
import { EXPORT_PDF } from "../messages";
import {
  FORM_CHECKS,
  formStandardLabel,
  PDF_FORM_DEFAULTS,
  type PdfFormState,
} from "./options";
import { settingsOf } from "./run";

/** The user's named presets (ADR 247 shape check, entry by entry). */
const PRESETS_KEY = "paged.exportPdf.presets.v1";

/** The stored list; each entry is checked as it is read
 *  (`loadPdfPresets`). */
export const PDF_PRESETS_SETTING = storedSetting<unknown[]>(
  PRESETS_KEY,
  [],
  Array.isArray,
);

/** What a preset sets: everything but the pages and the title, which
 *  belong to the document at hand. */
export type PresetOptions = Partial<ExportPdfWireOptions>;

/** A user's preset as stored. */
export interface StoredPreset {
  name: string;
  options: PresetOptions;
}

/** A preset the dialog offers: one of the engine's profiles or a user's. */
export interface Preset extends StoredPreset {
  id: string;
}

/** The engine's profiles in the user's words; one without words goes by
 *  its name. */
const PROFILE_WORDS: Readonly<Record<string, string>> = {
  standard: EXPORT_PDF.presetStandard,
  print: EXPORT_PDF.presetPrint,
  "print-marks": EXPORT_PDF.presetPrintMarks,
  "print-coated": EXPORT_PDF.presetPrintCoated,
  "print-x1a": EXPORT_PDF.presetPrintX1a,
  "print-x3": EXPORT_PDF.presetPrintX3,
  press: EXPORT_PDF.presetPress,
  proof: EXPORT_PDF.presetProof,
  small: EXPORT_PDF.presetSmall,
  screen: EXPORT_PDF.presetScreen,
};

/** Every preset the dialog offers: the engine's profiles
 *  (`builtin:<name>`), then the user's (`user:<name>`). */
export function presetChoices(
  t: (key: string) => string,
  presets: readonly StoredPreset[],
): Preset[] {
  return [
    ...PDF_PROFILES.map(({ name, options }) => ({
      id: `builtin:${name}`,
      name: name in PROFILE_WORDS ? t(PROFILE_WORDS[name]!) : name,
      options: options as PresetOptions,
    })),
    ...presets.map((p) => ({ id: `user:${p.name}`, ...p })),
  ];
}

/** The standard a preset writes, in words. */
export function presetStandardLabel(preset: StoredPreset): string {
  return formStandardLabel(presetForm(preset.options));
}

/** The form's fields as `options` set them; what they leave out is off. */
function presetForm(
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

/** What a document's colours go to: whether it has an output intent of its
 *  own to write, and the profiles the engine holds. */
export interface OutputColour {
  readonly print: { readonly intentActive: boolean };
  readonly profiles: readonly string[];
}

/** A profile's name whichever way its file spells it ("PSO Coated v3",
 *  "PSOcoated_v3.icc"). */
const profileKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/\.ic[cm]$/, "")
    .replace(/[\s_-]/g, "");

/** The output intent of a document that declares none: the only profile
 *  there is, else sheet-fed offset on coated paper (the engine's
 *  `print-coated`). Among others none is chosen: a file for the wrong
 *  press looks right until it is printed. */
function defaultIntent(profiles: readonly string[]): string {
  const only = profiles.length === 1 ? profiles[0] : undefined;
  return (
    only ??
    profiles.find((p) => /psocoatedv3|fogra51/.test(profileKey(p))) ??
    ""
  );
}

/** `form` with a preset's settings. The output intent is the one the
 *  preset names, else the document's own. A PDF/X preset on a document that
 *  has none keeps the registered one the form names, else takes
 *  `defaultIntent`, so the print presets export a new blank document. With
 *  none to take, or the named one missing, the check says so. */
export function withPreset(
  form: PdfFormState,
  options: PresetOptions,
  { print, profiles }: OutputColour,
): PdfFormState {
  const next: PdfFormState = {
    ...form,
    ...presetForm(options),
    outputIntentProfile: "",
  };
  const named = options.outputIntentProfile;
  if (named)
    next.outputIntentProfile =
      profiles.find((p) => profileKey(p) === profileKey(named)) ?? named;
  else if (isPdfX(next.standard) && !print.intentActive)
    next.outputIntentProfile = profiles.includes(form.outputIntentProfile)
      ? form.outputIntentProfile
      : defaultIntent(profiles);
  return next;
}

/** The user's presets as stored: an entry without a name goes. One saved
 *  before a preset was a profile holds the form's fields: each that the
 *  dialog does not offer reads as its default (ADR 247). */
export function loadPdfPresets(scope: EditorScope): StoredPreset[] {
  const out: StoredPreset[] = [];
  for (const entry of PDF_PRESETS_SETTING.read(scope).slice(0, MAX_PRESETS)) {
    if (!isRecord(entry) || typeof entry.name !== "string") continue;
    const name = entry.name.trim();
    if (!name) continue;
    out.push({
      name,
      options: isRecord(entry.options)
        ? (entry.options as PresetOptions)
        : settingsOf({
            ...readStoredShape(entry.fields, PDF_FORM_DEFAULTS, FORM_CHECKS),
            outputIntentProfile: "",
          }),
    });
  }
  return out;
}

/** `presets` with `options` saved as `name`: a preset of the same name is
 *  replaced, and the oldest go past the most kept. */
export function withSavedPreset(
  presets: readonly StoredPreset[],
  name: string,
  options: PresetOptions,
): StoredPreset[] {
  return [...presets.filter((p) => p.name !== name), { name, options }].slice(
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
