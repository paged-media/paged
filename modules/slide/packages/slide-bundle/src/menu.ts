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

// paged.slide — the menu bar entries (`contribute.menu()`).
//
// The two file verbs go in the host's File menu beside the formats it opens
// and exports (File ▸ Open by format ▸ PowerPoint deck…, File ▸ Other
// formats ▸ PowerPoint deck…): opening a deck REPLACES the document, which
// is what File ▸ Open means, and the export writes a file. The slide verbs
// go in the plugin's own Presentations menu (menu-routes.ts), which the bar
// folds into Plugins ▸ Presentations beside the panels.
//
// An entry is greyed where its command does not apply (the command's
// `when`, which the SDK's menu scope consults): the slide verbs outside a
// deck, Delete on the last slide, Move up on the first, Move down on the
// last. Every entry also needs an open document (the SDK's scope).

import type { BundleHost, Disposable } from "@paged-media/plugin-api";

import { COMMAND_PREFIX } from "./commands.js";
import { routeExtras, type SlideMenuRow } from "./menu-routes.js";

/** `[path, command suffix, group, order, formerPaths]`; the File entries
 *  sit in the host's open (16.5, after Open by format ▸ PDF…) and produce
 *  (55.1) sections, Shapes… first among Insert ▸ Slide media (60). */
const ENTRIES: SlideMenuRow[] = [
  [
    "File/Open by format/PowerPoint deck…",
    "importPptx",
    "open",
    16.5,
    ["File/Open PowerPoint deck…"],
  ],
  [
    "File/Other formats/PowerPoint deck…",
    "exportPptx",
    "produce",
    55.1,
    ["File/Export PowerPoint deck…"],
  ],
  ["Presentations/New slide", "newSlide", "slide", 110, ["Slide/New slide"]],
  [
    "Presentations/Duplicate slide",
    "duplicateSlide",
    "slide",
    120,
    ["Slide/Duplicate slide"],
  ],
  [
    "Presentations/Delete slide",
    "deleteSlide",
    "slide",
    130,
    ["Slide/Delete slide"],
  ],
  [
    "Presentations/Move slide up",
    "moveSlideUp",
    "order",
    140,
    ["Slide/Move slide up"],
  ],
  [
    "Presentations/Move slide down",
    "moveSlideDown",
    "order",
    145,
    ["Slide/Move slide down"],
  ],
  [
    "Presentations/Previous slide",
    "previousSlide",
    "navigate",
    150,
    ["Slide/Previous slide"],
  ],
  [
    "Presentations/Next slide",
    "nextSlide",
    "navigate",
    155,
    ["Slide/Next slide"],
  ],
  [
    "Presentations/New comment",
    "addComment",
    "comment",
    185,
    ["Slide/New comment"],
  ],
  // Insert is the host's menu: Insert ▸ Slide media ▸ Shapes… opens the
  // Shapes panel.
  [
    "Insert/Slide media/Shapes…",
    "insertShapes",
    "content",
    60,
    ["Insert/Shapes…"],
  ],
];

/** Register an entry for each of `registered` (the command ids the bundle
 *  registered on this host); one Disposable drops them all. */
export function contributeMenu(
  host: BundleHost,
  registered: (id: string) => boolean,
): Disposable {
  const handles: Disposable[] = [];
  for (const [path, suffix, group, order, formerPaths] of ENTRIES) {
    const command = `${COMMAND_PREFIX}.${suffix}`;
    if (!registered(command)) continue;
    handles.push(
      host.contribute.menu({
        path,
        command,
        group,
        order,
        formerPaths,
        ...routeExtras(path, group, formerPaths),
      }),
    );
  }
  host.log.info(`contributed ${handles.length} menu entries`);
  return {
    dispose() {
      for (const h of handles.splice(0)) h.dispose();
    },
  };
}

/** Exported for the bundle's own test. */
export const MENU_ENTRIES = ENTRIES;
