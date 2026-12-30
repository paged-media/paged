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

// The print-output facts (ADR 266): ONE derivation from the document
// meta that every surface naming the working CMYK profile, the output
// intent or the print PDF's standard reads — the Prepress bar, the
// PDF/X-4 checklist, Publication health, the Document Map, the Export
// Center and its inspector, and the export dialog's default. Each surface
// used to read `cmykProfileName` / `cmykProfileActive` on its own and
// word the result its own way, so the bar named a profile the checklist
// said was not active, and Health warned about PDF/X-4 while Export read
// "Ready · PDF 1.7".

import { t } from "@paged-media/strings";
import { PRINT } from "./messages";
import type { DocumentMeta } from "@paged-media/client";

/** The standard the Print PDF target exports by default. */
export type PrintStandard = "pdfx4" | "pdf17";

/** The standards the engine writes. */
export type PdfStandard = PrintStandard | "pdfx1a" | "pdfx3";

/** Whether `standard` is a PDF/X level: each needs an output intent. */
export function isPdfX(standard: PdfStandard): boolean {
  return standard !== "pdf17";
}

export interface PrintOutputFacts {
  /** The working CMYK profile the document names: set in Color
   *  settings, else declared by the file (the designmap's
   *  `CMYKProfile`). A name alone may have no profile bytes behind it. */
  profileName: string | null;
  /** True only when real ICC bytes back the working space (a profile
   *  given at load, a registry hit for the declared name, or one chosen
   *  in Color settings). THE fact for "CMYK working space active". */
  profileActive: boolean;
  /** The document's own output intent (Publication setup ▸ Color ▸
   *  Output), by name; null when it is the working space. */
  documentIntent: string | null;
  /** True when there is a profile to embed as the output intent: the
   *  document's own when it names one, else the working space's. */
  intentActive: boolean;
  /** What a Print PDF embeds as its output intent unless the export
   *  dialog picks another registered profile: the document's own, else the
   *  active working space, else nothing. Proofing never changes it. */
  outputIntent: string | null;
  /** The strictest standard the document can meet, which is what the
   *  Print PDF exports by default (finding PN-305): PDF/X-4 with an
   *  output intent, PDF 1.7 without one. */
  standard: PrintStandard;
}

type MetaFacts = Pick<DocumentMeta, "cmykProfileName" | "cmykProfileActive"> &
  Partial<Pick<DocumentMeta, "outputIntentProfileName" | "outputIntentActive">>;

/** Derive the facts. `null` meta (no document) reads as no profile. */
export function printOutputFacts(
  meta: MetaFacts | null | undefined,
): PrintOutputFacts {
  const profileName = meta?.cmykProfileName ?? null;
  const profileActive = meta?.cmykProfileActive ?? false;
  // A named one whose profile is missing is never replaced by another
  // (engine ADR 1398).
  const documentIntent = meta?.outputIntentProfileName || null;
  const intentActive =
    documentIntent === null
      ? profileActive
      : (meta?.outputIntentActive ?? false);
  return {
    profileName,
    profileActive,
    documentIntent,
    intentActive,
    outputIntent: intentActive ? (documentIntent ?? profileName) : null,
    standard: intentActive ? "pdfx4" : "pdf17",
  };
}

/** The output intent in words: the document's own, marked "not loaded"
 *  when its profile is missing, else the working profile. */
export function outputIntentLabel(facts: PrintOutputFacts): string {
  if (facts.documentIntent === null) return workingProfileLabel(facts);
  return facts.intentActive
    ? facts.documentIntent
    : t(PRINT.notLoaded, { profile: facts.documentIntent });
}

/** The working profile in words: the name when it is active, the name
 *  marked "not loaded" when the document only declares it, and "No CMYK
 *  profile" when there is none. Never the bare name of a profile whose
 *  bytes the editor does not have. */
export function workingProfileLabel(facts: PrintOutputFacts): string {
  if (facts.profileName == null) return t(PRINT.noProfile);
  return facts.profileActive
    ? facts.profileName
    : t(PRINT.notLoaded, { profile: facts.profileName });
}

const STANDARD_NAMES: Record<PdfStandard, string> = {
  pdfx4: "PDF/X-4",
  pdfx1a: "PDF/X-1a",
  pdfx3: "PDF/X-3",
  pdf17: "PDF 1.7",
};

/** The standard's display name; a plain PDF's names its `version`. */
export function printStandardLabel(
  standard: PdfStandard,
  version?: string | null,
): string {
  return standard === "pdf17" && version
    ? `PDF ${version}`
    : STANDARD_NAMES[standard];
}

/** The Print PDF readiness pill (Export Center, its inspector, Health,
 *  the Document Map): either standard exports, so both read ready. */
export function printReadinessLabel(facts: PrintOutputFacts): string {
  return facts.standard === "pdfx4" ? t(PRINT.readyX4) : t(PRINT.readyPdf17);
}

/** Why the print PDF is not PDF/X-4, for a tooltip; `null` when it is. */
export function printStandardReason(facts: PrintOutputFacts): string | null {
  if (facts.standard === "pdfx4") return null;
  const missing = facts.documentIntent ?? facts.profileName;
  return missing == null
    ? t(PRINT.noIntentNoProfile)
    : t(PRINT.noIntentNotLoaded, { profile: missing });
}
