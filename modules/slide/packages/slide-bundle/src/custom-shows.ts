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
// Custom shows (slide ADR 720): PowerPoint's named subsets of a deck's
// slides, each in its own order (Slide Show ▸ Custom Slide Show). They
// belong to the deck as a whole and are kept on the document's label by
// page, so a slide that moves stays in them; the deck's model reads and
// edits them by slide number (slide ADR 729).

import type { BundleHost } from "@paged-media/plugin-api";

import type { DeckModel } from "./model.js";

export interface CustomShow {
  /** PowerPoint's `id`, unique among the deck's shows. */
  id: number;
  name: string;
  /** The numbers of the slides it plays, in order (one may play twice). */
  slides: number[];
}

/** The shows of the open deck, or of the one `here` is kept on; none in a
 *  document that is no deck. */
export async function customShows(
  model: DeckModel,
  here?: BundleHost,
): Promise<CustomShow[]> {
  const out = await model
    .run<{ shows: CustomShow[] }>("customShows", {}, here)
    .catch(() => null);
  return out?.shows ?? [];
}
