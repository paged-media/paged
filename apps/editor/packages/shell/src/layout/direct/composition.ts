/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The Direct Layout brief's reference composition (§01, §03): which
// registered panels make up the five default groups of the two docks and
// the drawers of the bottom shelf. Names are the brief's; ids are the
// panels registered today (apps/canvas/src/panels/*/contributions.ts). A
// panel that is not registered (a profile leaves it out, a build omits it)
// is simply not in its group, and a group without a registered panel is
// not drawn: no placeholder stands in for a missing panel.

/** A side of the workspace that holds groups. */
export type DockSide = "left" | "right";

/** One default group: a stable id and its tabs, in order. */
export interface DefaultGroup {
  readonly id: string;
  readonly tabs: readonly string[];
  /** Its share of the dock's height while nobody sized it (1: even). The
   *  shares are the reference workspace's (§03): the pages and the styles
   *  get the height their rows need, the swatches what their grid does. */
  readonly share: number;
}

/** The brief's left dock: [Pages, Masters] over [Layers, Stories]. */
export const LEFT_GROUPS: readonly DefaultGroup[] = [
  // Pages: the Pages module (panels/pages/module, DL-15.01, 18.18, 18.21);
  // Masters: its masters with their usage and definition (DL-18.12, 18.13).
  {
    id: "left.pages",
    tabs: ["paged.pages", "paged.master-pages"],
    share: 1.25,
  },
  // Layers (DL-15.06), Stories (DL-15.02).
  { id: "left.layers", tabs: ["paged.layers", "paged.stories"], share: 1 },
];

/** The brief's right dock: [Styles, Library], [Paragraph, Text wrap] and
 *  [Swatches, Color, Stroke]. */
export const RIGHT_GROUPS: readonly DefaultGroup[] = [
  // Styles: the paragraph styles (DL-16.05); Library: the local library
  // of versions and documents (DL-15.08).
  {
    id: "right.styles",
    tabs: ["paged.paragraph-styles", "paged.library"],
    share: 1.75,
  },
  // Paragraph (DL-17.11), Text wrap (DL-18.23).
  {
    id: "right.paragraph",
    tabs: ["paged.paragraph", "paged.text-wrap"],
    share: 1.35,
  },
  // Swatches (DL-19.10), Color (DL-19.01), Stroke (DL-18.22).
  {
    id: "right.swatches",
    tabs: ["paged.swatches", "paged.color", "paged.stroke"],
    share: 1,
  },
];

/** The default groups by side. */
export const DEFAULT_GROUPS: Readonly<
  Record<DockSide, readonly DefaultGroup[]>
> = {
  left: LEFT_GROUPS,
  right: RIGHT_GROUPS,
};

const SHARES: ReadonlyMap<string, number> = new Map(
  [...LEFT_GROUPS, ...RIGHT_GROUPS].map((g) => [g.id, g.share]),
);

/** A group's share of its dock's height while nobody sized it. */
export function groupShare(id: string): number {
  return SHARES.get(id) ?? 1;
}

/** The columns a workspace keeps a width of: the docks, and the form of a
 *  fill profile (editor ADR 294), which holds no groups. */
export type ColumnId = DockSide | "form";

/** The columns' default widths (CSS px; the brief, §03: docks of about 246
 *  and 314; chapter 14: a form of 320 to 360). */
export const DEFAULT_DOCK_WIDTH: Readonly<Record<ColumnId, number>> = {
  left: 246,
  right: 314,
  form: 340,
};

/** The bottom shelf's status drawers, each an existing panel: Preflight
 *  (DL-21.09), Links (DL-15.05), Data (DL-22.06), Find results
 *  (DL-17.06). */
export const SHELF_DRAWERS = [
  { id: "preflight", panel: "paged.preflight" },
  { id: "links", panel: "paged.links" },
  { id: "data", panel: "paged.data" },
  { id: "find", panel: "paged.find-results" },
] as const;

export type ShelfDrawerId = (typeof SHELF_DRAWERS)[number]["id"];
