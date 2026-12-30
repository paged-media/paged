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

// The fonts a Word document embeds (doc ADR 626). A document opened or placed
// now carries the faces its licences allow (engine ADR 1535), so its text is
// set in them wherever it is opened. One saved before that has them only in
// the Word file it keeps: this gives them to it through the host's
// document-font door (`host.assets.registerDocumentFont`, plugin-sdk ADR
// 328), which fills a gap and never replaces a face the document has. A face
// given so lives as long as the document is open (plugin-sdk ADR 330).

import type { BundleHost } from "@paged-media/plugin-api";
import { giveEmbeddedFonts } from "@paged-media/helpers";

import { t } from "@paged-media/strings";

import type { DocFonts } from "./engine.js";
import { DOC } from "./messages.js";

/** The diagnostics lane of the embedded fonts. */
export const FONT_DIAGNOSTICS = "media.paged.doc/embedded-fonts";

/**
 * Give the open document the faces of the Word file it keeps, and report what
 * the host refused (a face over its budget): the text set in such a face is
 * drawn in a substitute.
 */
export async function giveDocumentEmbeddedFonts(
  host: BundleHost,
  { faces, data }: DocFonts,
): Promise<void> {
  if (faces.length === 0) return;
  const refused = await giveEmbeddedFonts(
    host.assets,
    faces.map((f) => ({ ...f, use: "editable" })),
    data,
  );
  host.diagnostics.set(
    FONT_DIAGNOSTICS,
    refused.map((r) => ({
      severity: "warning" as const,
      message: t(DOC.fontRefused, {
        family: r.family,
        style: r.style,
        reason: r.reason,
      }),
      source: "docx",
    })),
  );
}
