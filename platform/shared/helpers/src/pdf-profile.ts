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

// PDF profile files (engine ADR 1531): the JSON a command line's
// `--profile <file>`, an operator's `profiles/` folder and the editor's
// presets hold. The engine's reader is `PdfExportOptions` with
// `paged_host::profiles::resolve_pdf`; this one gives the same options, and
// `test/pdf-profile-files.json` holds both to it.

import { PDF_OPTION_NAMES, PDF_PROFILES } from "./host-tables.ts";

/** What a PDF export sets, in the engine message's spelling. */
export type PdfOptions = Record<string, unknown>;

/** The message's names whose file spelling differs. */
const FILE_NAMES: Readonly<Record<string, string>> = {
  outputIntentProfile: "outputIntent",
  marksOffsetPt: "marksOffset",
  bleedOverridePt: "bleed",
};
const MESSAGE_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(FILE_NAMES).map(([message, file]) => [file, message]),
);

/** What `marks` turns on. */
const MARKS = ["cropMarks", "registrationMarks", "colorBars", "pageInfo"];

/** The options for which `false` is a choice; for the others it is what they
 *  are when nothing is said. */
const FALSE_SAYS = ["hyperlinks", "richBlack"];

/** Whether `value` sets the option `name`: one at its default leaves what
 *  the base profile says, as the engine reads it. */
const says = (name: string, value: unknown) =>
  value !== null &&
  value !== undefined &&
  (value !== false || FALSE_SAYS.includes(name)) &&
  !(name === "standard" && value === "pdf17");

/** Why a file is no PDF profile. */
export type PdfProfileProblem =
  | { readonly kind: "notAProfile" }
  | { readonly kind: "unknownOption"; readonly option: string }
  | { readonly kind: "unknownProfile"; readonly profile: string };

/** The options the profile file `text` sets, or what is wrong with it: an
 *  option the engine does not know is refused, as the engine refuses it. */
export function readPdfProfile(
  text: string,
):
  | { readonly options: PdfOptions; readonly problem?: undefined }
  | { readonly options?: undefined; readonly problem: PdfProfileProblem } {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return { problem: { kind: "notAProfile" } };
  }
  if (typeof file !== "object" || file === null || Array.isArray(file))
    return { problem: { kind: "notAProfile" } };
  const { profile, marks, ...said } = file as PdfOptions;
  let options: PdfOptions = { standard: "pdf17" };
  if (profile !== null && profile !== undefined) {
    const base = PDF_PROFILES.find((p) => p.name === profile);
    if (!base)
      return {
        problem: { kind: "unknownProfile", profile: String(profile) },
      };
    options = { ...base.options };
  }
  if (marks === true) for (const mark of MARKS) options[mark] = true;
  for (const [key, value] of Object.entries(said)) {
    const name = MESSAGE_NAMES[key] ?? key;
    if (!PDF_OPTION_NAMES.includes(FILE_NAMES[name] ?? name))
      return { problem: { kind: "unknownOption", option: key } };
    if (says(name, value)) options[name] = value;
  }
  return { options };
}

/** `options` as a profile file. It names no base profile, so what it leaves
 *  out is off wherever the file is read. */
export function writePdfProfile(options: PdfOptions): string {
  const file: PdfOptions = {};
  for (const [name, value] of Object.entries(options))
    if (says(name, value) || name === "standard")
      file[FILE_NAMES[name] ?? name] = value;
  return `${JSON.stringify(file, null, 2)}\n`;
}
