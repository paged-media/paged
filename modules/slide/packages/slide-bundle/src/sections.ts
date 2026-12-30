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

// Sections (slide ADR 720): PowerPoint's named runs of slides. A section
// is kept on the label of the slide it starts at (`section: {id, name}`),
// so it moves, duplicates and undoes with that slide; the slides after it
// belong to it until the next start. The deck's model and the engine edit
// them (slide ADR 729, `setSlideSection`); this groups a list of slides.

import type { Slide } from "./slides-model.js";

/** A section as the deck reads it. */
export interface Section {
  id: string;
  name: string;
  /** Index of its first slide. */
  start: number;
  /** Its slides, in order. */
  pageIds: string[];
}

/** The deck's sections, in order. Slides before the first start belong to
 *  no section (export writes them as PowerPoint's "Default Section"); a
 *  start whose id repeats an earlier one (a duplicated first slide) does
 *  not open a second section. */
export function sectionsOf(slides: readonly Slide[]): Section[] {
  const out: Section[] = [];
  const seen = new Set<string>();
  slides.forEach((s, i) => {
    const start = s.state.section;
    if (start && !seen.has(start.id)) {
      seen.add(start.id);
      out.push({
        id: start.id,
        name: start.name,
        start: i,
        pageIds: [s.pageId],
      });
    } else if (out.length > 0) {
      out[out.length - 1]!.pageIds.push(s.pageId);
    }
  });
  return out;
}
