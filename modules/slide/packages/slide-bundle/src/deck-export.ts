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

import type { ExportedDeck } from "./engine.js";
import { slideLossDiagnostics } from "./losses.js";

/** The document as `.paged` bytes for the exporter, or null when the host
 *  cannot serialize it. */
export async function documentBytes(
  host: BundleHost,
): Promise<Uint8Array | null> {
  if (!host.supports("documents.exportPaged@1")) return null;
  try {
    return await host.documents.exportPaged();
  } catch {
    return null;
  }
}

/** What an export could not carry, as the export's diagnostics: the
 *  package's own, then each thing on a slide that could not round-trip. */
export function exportDiagnostics(out: ExportedDeck): Diagnostic[] {
  return slideLossDiagnostics([...out.diagnostics, ...out.notExported]);
}
