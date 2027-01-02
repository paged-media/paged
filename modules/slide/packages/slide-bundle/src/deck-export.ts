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

// PPTX export (slide ADR 728): the engine writes the deck from the
// document's `.paged` serialization alone. This file asks the host for it
// and turns what an export could not carry into its diagnostics.

import type { BundleHost, Diagnostic } from "@paged-media/plugin-api";

import { t } from "@paged-media/strings";

import type { ExportedDeck } from "./engine.js";
import { slideLossDiagnostics } from "./losses.js";
import { DECK } from "./messages.js";

const OOXML = "application/vnd.openxmlformats-officedocument.presentationml";
export const PPTX_MIME = `${OOXML}.presentation`;
export const PPSX_MIME = `${OOXML}.slideshow`;
export const POTX_MIME = `${OOXML}.template`;

/** The document as `.paged` bytes for the exporter, or why there are none. */
export async function documentBytes(
  host: BundleHost,
): Promise<Uint8Array | string> {
  if (!host.supports("documents.exportPaged@1")) return t(DECK.cannotWrite);
  try {
    return await host.documents.exportPaged();
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** What an export could not carry, as the export's diagnostics: the
 *  package's own, then each thing on a slide that could not round-trip. */
export function exportDiagnostics(out: ExportedDeck): Diagnostic[] {
  return slideLossDiagnostics([...out.diagnostics, ...out.notExported]);
}
