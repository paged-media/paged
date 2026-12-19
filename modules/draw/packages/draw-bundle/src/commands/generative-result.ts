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

// What follows a generative run (Direct Layout 24.12). When the picture
// route placed its picture and Image Trace made nothing, the picture is
// already in the document: Retry trace traces THAT picture again (no
// second generation, no second placed source), Remove placed image
// deletes its frame, Keep image leaves it. And before Generative recolor
// sends anything, the panel discloses what it would send: the colors of
// the selection, each with its swatch id, name, value and use count.

import type { BundleHost, ElementId, Mutation } from "@paged-media/plugin-api";
import { rgbToHex } from "@paged-media/vector-geometry";

import type { GenerativeOutcome } from "./generative";
import { applyImageTrace } from "./image-trace";
import { readArtworkColors } from "./recolor";
import { hostHere } from "../open-document";

/** Trace the placed picture again, with the route's own preset. */
export async function retryPlacedTrace(
  host: BundleHost,
  placed: { id: ElementId; pageId: string },
  tracePayload: unknown = { preset: "colors16" },
): Promise<GenerativeOutcome> {
  host = hostHere(host);
  await host.selection.set([placed.id]);
  const traced = await applyImageTrace(host, tracePayload);
  if (traced.length === 0) {
    return {
      applied: false,
      route: "image",
      ids: [placed.id],
      placed,
      reason: "Image Trace made nothing from the placed picture (see the log)",
    };
  }
  return { applied: true, route: "image", ids: traced };
}

/** Delete the placed picture's frame: one undo step. */
export async function removePlacedPicture(
  host: BundleHost,
  placed: { id: ElementId },
): Promise<boolean> {
  host = hostHere(host);
  const out = await host.document.mutate({
    op: "deleteFrame",
    args: { frameId: String(placed.id.id) },
  } as Mutation);
  if (!out.applied) {
    host.log.warn(
      `generative: the placed picture could not be removed: ${JSON.stringify(out.error)}`,
    );
    return false;
  }
  await host.selection.set([]);
  return true;
}

/** The page's name as the document numbers it ("7"), or null. */
export async function pageNameOf(
  host: BundleHost,
  pageId: string,
): Promise<string | null> {
  try {
    const pages = await host.document.collection<{
      selfId?: string;
      index?: number;
      name?: string;
    }>("pages");
    const page = pages.find((p) => p.selfId === pageId);
    if (!page) return null;
    return (
      page.name ?? (page.index !== undefined ? String(page.index + 1) : null)
    );
  } catch {
    return null;
  }
}

/** One row of what Generative recolor sends. */
export interface RecolorDisclosureRow {
  ref: string;
  name: string;
  hex: string;
  uses: number;
}

/** What Generative recolor would send for the current selection, besides
 *  the prompt: the colors `recolorPromptFor` lists. */
export async function recolorDisclosure(
  host: BundleHost,
): Promise<RecolorDisclosureRow[]> {
  const read = await readArtworkColors(host);
  return read.colors.map((c) => ({
    ref: c.ref,
    name: c.name,
    hex: rgbToHex(c.rgb),
    uses: c.weight,
  }));
}
