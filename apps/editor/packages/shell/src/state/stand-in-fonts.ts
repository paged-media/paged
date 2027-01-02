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

// The free families the editor ships to stand in for Calibri and Arial
// (engine ADR 1585). Which family stands in for which is the engine's
// table; here is only where the files are. Nothing is fetched until the
// engine asks for a face, and no file twice.

import type { DefaultFontFace } from "@paged-media/client";
import { fetchFont, fontUrl } from "./document-loader";

/** A family's files by the style each serves, the regular under "". Another
 *  style is set in the italic or the regular, as the engine resolves it. */
const FILES: Record<string, Record<string, string>> = {
  Carlito: {
    "": "Carlito-Regular.ttf",
    Bold: "Carlito-Bold.ttf",
    Italic: "Carlito-Italic.ttf",
    "Bold Italic": "Carlito-BoldItalic.ttf",
  },
  // Variable: each file has every weight.
  Arimo: { "": "Arimo.ttf", Italic: "Arimo-Italic.ttf" },
};

/** The face that serves `style` of a stand-in family, as it is registered;
 *  null for a family the editor does not ship or a file it could not get. */
export async function standInFace(
  family: string,
  style: string,
): Promise<DefaultFontFace | null> {
  const files = FILES[family];
  if (!files) return null;
  const served =
    style in files ? style : /italic|oblique/i.test(style) ? "Italic" : "";
  const bytes = await fetchFont(fontUrl(files[served]!));
  if (!bytes) return null;
  forFields(family, served, bytes);
  return { family, style: served || null, bytes };
}

/** The face as the page's own fields can use it: text being typed over a
 *  drawing stands in the face the drawing has. */
function forFields(family: string, style: string, bytes: Uint8Array): void {
  if (typeof FontFace === "undefined" || typeof document === "undefined")
    return;
  const face = new FontFace(family, Uint8Array.from(bytes), {
    style: /italic/i.test(style) ? "italic" : "normal",
    weight:
      family === "Arimo" ? "400 700" : /bold/i.test(style) ? "bold" : "normal",
  });
  document.fonts?.add(face);
}
