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

// How a picture's colors were taken in, and what the panel says about it.

import { defineMessages, t } from "@paged-media/strings";

/** How the ingest lane treated the source's colour. `managed` means an
 *  embedded ICC profile compiled and the pixels were transformed into the
 *  working sRGB space; `assumed-srgb` / `profile-rejected` are honest
 *  pass-throughs. The two `cmyk-*` states say the source was CMYK and was
 *  CONVERTED to RGB at ingest — through its embedded profile, or through
 *  the device formula when it had none — so the session works in RGB. */
export type DisplayTreatment =
  | "managed"
  | "assumed-srgb"
  | "profile-rejected"
  | "cmyk-converted"
  | "cmyk-uncalibrated"
  | "hdr-clipped"
  /** A float source held as 32-bit float, linear light (image ADR 484). */
  | "float-32"
  /** An RGB PSD in a space of its own: the numbers are kept, and every
   *  file written from them carries the profile (image ADR 492). */
  | "profile-kept";

/** Map the wasm discriminant (image-js `display_code`) to the name. */
export function displayTreatmentOf(code: number | undefined): DisplayTreatment {
  switch (code) {
    case 0:
      return "managed";
    case 2:
      return "profile-rejected";
    case 3:
      return "cmyk-converted";
    case 4:
      return "cmyk-uncalibrated";
    case 5:
      return "hdr-clipped";
    case 6:
      return "float-32";
    case 7:
      return "profile-kept";
    default:
      return "assumed-srgb";
  }
}

/** A short phrase for the panel's colour row. */
const TREATMENT = defineMessages("image.colourTreatment", {
  managed: "ICC managed",
  profileRejected: "sRGB assumed (profile rejected)",
  cmykConverted: "CMYK, converted to sRGB",
  cmykUncalibrated: "CMYK, converted to sRGB without a profile",
  hdrClipped: "HDR, clipped to sRGB (no tone mapping)",
  float32: "32-bit float, linear light (shown at exposure 0)",
  profileKept: "Own RGB profile kept (shown as sRGB)",
  assumed: "sRGB assumed",
});

export function displayTreatmentLabel(treatment: DisplayTreatment): string {
  switch (treatment) {
    case "managed":
      return t(TREATMENT.managed);
    case "profile-rejected":
      return t(TREATMENT.profileRejected);
    case "cmyk-converted":
      return t(TREATMENT.cmykConverted);
    case "cmyk-uncalibrated":
      return t(TREATMENT.cmykUncalibrated);
    case "hdr-clipped":
      return t(TREATMENT.hdrClipped);
    case "float-32":
      return t(TREATMENT.float32);
    case "profile-kept":
      return t(TREATMENT.profileKept);
    default:
      return t(TREATMENT.assumed);
  }
}

/** The source was CMYK and its pixels are an RGB conversion of the ink. */
export function isCmykConversion(from: DisplayTreatment): boolean {
  return from === "cmyk-converted" || from === "cmyk-uncalibrated";
}
