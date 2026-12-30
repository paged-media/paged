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

// Insert ▸ Pictures and icons (slide W4): any picture the engine reads,
// placed on the active slide as a picture frame in one undo step by the
// deck's model (`insertPicture`, `insertIcon`, slide ADR 729). An SVG
// (an icon) stays vector: the engine draws it as paths, and export writes
// it as PowerPoint does, an `asvg:svgBlip` beside a PNG fallback. A WebP,
// TGA, ICO or QOI picture is decoded by the exporter and written as a PNG
// of its own pixels (slide ADR 723). Any other format PowerPoint does not
// open (PSD, AVIF, JPEG XL, …) is written as a PNG of the frame. Export
// asks for those PNGs (`rastersNeeded`); the host renders them
// (`render.snapshot`) and the export runs again with them.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import {
  FRAME_PICTURE_FORMATS,
  pictureAccept,
  regionAround,
} from "@paged-media/plugin-sdk";
import { bytesToBase64 } from "@paged-media/helpers";

import type { RasterNeed } from "./engine.js";

/** What Insert ▸ Pictures asks the picker for: every picture the engine
 *  draws in a frame (engine ADR 1537) but a page of a PDF. */
export const PICTURE_ACCEPT: readonly string[] = pictureAccept(
  FRAME_PICTURE_FORMATS.filter((f) => f.name !== "pdf" && f.name !== "ai"),
);

/** PNGs of the pictures an export asked for, rendered by the host at the
 *  resolution asked, by element id (base64). Each is exactly its frame's
 *  box: PowerPoint stretches it over the frame, so an empty margin stays
 *  one. A picture the host cannot render is left out (the export then names
 *  it). */
export async function renderRasters(
  host: BundleHost,
  needs: readonly RasterNeed[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (needs.length === 0) return out;
  for (const n of needs) {
    try {
      const id = { kind: "rectangle", id: n.id } as ElementId;
      const [g] = await host.document.elementGeometry([id]);
      if (!g?.pageId) continue;
      const r = await host.render.snapshot(g.pageId, {
        dpi: n.dpi,
        only: [id],
        clip: regionAround([g], 0),
        format: "png",
        background: "transparent",
      });
      if (r && r.png.length > 0) out[n.id] = bytesToBase64(r.png);
    } catch (err) {
      host.log.warn(
        `paged.slide export: the picture ${n.id} could not be rendered (${String(err)})`,
      );
    }
  }
  return out;
}
