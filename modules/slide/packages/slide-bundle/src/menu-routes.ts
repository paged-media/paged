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

// paged.slide's menu routes (editor ADR 1248; the design brief's chapter
// 33). The deck's own verbs are ONE directory, Presentations, which the bar
// folds into Plugins ▸ Presentations and also shows as the contextual menu
// while a deck is active. Its four sections are headings inside the menu,
// not four flyouts: Slide editing, Themes, Animations, Presenting. They
// were four top-level menus (Slide, Design, Animations, Slide Show).
//
// The rows come from several tables (menu.ts and each feature's own), so
// each section owns a hundred of orders and keeps its place whichever
// table registers a row: Slide editing 100–199, Themes 200–299,
// Animations 300–399, Presenting 400–499.

/** A menu row: `[path, command, group, order, formerPaths]`. A row the
 *  Direct Layout menus moved names the address it had. */
export type SlideMenuRow = [
  path: string,
  command: string,
  group: string,
  order: number,
  formerPaths?: readonly string[],
];

/** The directory's segment. */
export const PRESENTATIONS = "Presentations";

/** The heading of each section, by the group of its first rows. The
 *  groups after a section's first divide it without a heading. */
export const PRESENTATIONS_SECTIONS: Readonly<Record<string, string>> = {
  slide: "Slide editing",
  themes: "Themes",
  animations: "Animations",
  start: "Presenting",
};

/** The four top-level menus the directory replaced: their names stay
 *  words search finds a moved row by. */
const FORMER_DIRECTORIES = ["Slide", "Slide Show", "Design", "Animations"];

/** What a row adds to its path, command, group and order: the heading of
 *  its section (a Presentations row of a section's first group) and its
 *  old directory's name as a search word (a moved row). */
export function routeExtras(
  path: string,
  group: string,
  formerPaths?: readonly string[],
): { groupLabel?: string; aliases?: string[] } {
  const groupLabel = path.startsWith(`${PRESENTATIONS}/`)
    ? PRESENTATIONS_SECTIONS[group]
    : undefined;
  const aliases = [
    ...new Set(
      (formerPaths ?? [])
        .map((p) => p.split("/")[0])
        .filter((d) => FORMER_DIRECTORIES.includes(d)),
    ),
  ];
  return {
    ...(groupLabel ? { groupLabel } : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
  };
}
