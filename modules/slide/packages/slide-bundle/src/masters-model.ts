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
// The deck's slide masters and layouts as the Slide Master view shows them
// (slide ADR 712): a master spread per slide master and one per layout,
// based on its master (engine ADR 1026). The deck's model reads them (slide
// ADR 729); what makes, fills and styles placeholders is the engine's.

import type { ElementId } from "@paged-media/plugin-api";

/** The placeholder types Insert Placeholder offers, PowerPoint's order (a
 *  type is spelt as PowerPoint's; `obj` and an absent one are `body`). */
export const PLACEHOLDER_TYPES = [
  "body",
  "title",
  "pic",
  "chart",
  "tbl",
  "media",
  "dt",
  "ftr",
  "sldNum",
] as const;

/** One placeholder of a master or a layout, whatever it is drawn as. */
export interface Placeholder {
  type: string;
  idx: number | null;
  name: string;
  /** The first item it is drawn as. */
  item: ElementId;
}

/** A slide master or a layout. */
export interface Master {
  /** Its master spread. */
  id: string;
  pageId: string;
  name: string;
  kind: "master" | "layout";
  preserve: boolean;
  sizePt: [number, number];
  /** How many slides are made from it. */
  slides: number;
  placeholders: Placeholder[];
  /** Why it cannot be deleted, or null. */
  needed: string | null;
}
