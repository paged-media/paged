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

// The responsive allocator of the Direct Layout workspace (the brief, ch03
// "What changes on a laptop"; editor ADR 1208, amendment of 2026-12-17).
// Pure: it takes what the editor ROOT measures (never the window: an editor
// embedded in a column of a wide page is narrow) and what each region needs,
// and says what to hide for want of room. Nothing it hides is the user's
// choice: the caller holds the answer in memory (`autoCollapsed`), never in
// the stored layout, and what it stops hiding comes back by itself. What the
// user closed stays closed (it is not the allocator's to restore).
//
// The required sizes come from the real interface: the root's width and
// height in CSS px (the browser's zoom is in them), its font size over the
// reference 16 px (large interface text needs taller rows and wider
// controls), the density's factor, and widths the bar measures with its own
// fonts and labels in the editor's locale (a German bar is wider).
//
// The order (the brief: "First remove optional samples and secondary
// readouts. Next move complete low-priority groups to More. Then collapse
// the least essential unpinned panel, leaving a named entry"):
//
//   1. optional samples and readouts of the bar, in the order given, while
//      the bar does not fit its width;
//   2. the bar's own groups to More: the bar's allocation decides which
//      (CB-1's `chrome/control-bar/bar-layout.ts`, handed in as `bar`);
//   3. the least essential open group of a dock whose groups do not fit
//      its height becomes a labelled row: the lowest one first, never a
//      group whose shown panel is pinned, holds the focus or was opened by
//      the user over the allocator's wish (`keep`); at least one group of
//      a dock stays open;
//   4. the document row's file switcher condenses when the row's controls
//      and the full tabs do not fit its width;
//   5. when the canvas would be narrower than its working minimum beside
//      the docks, a dock becomes a drawer over the canvas: the left first.
//
// Steps 1 and 2 share the bar's width, step 3 a dock's height, steps 4 and
// 5 the root's width; each step runs only while its resource is short.

import type { DockSide } from "./composition";

/** A group's header at Standard density (CSS px; `--density-panel-header-h`). */
export const GROUP_HEADER_PX = 38;

/** The content a group needs to be worth showing open at Standard density:
 *  six rows of 25 px (a short list of styles or swatches, a few fields). */
export const GROUP_CONTENT_MIN_PX = 150;

/** The dock bed's gutter at Standard density (`--density-dock-gutter`). */
export const DOCK_GUTTER_PX = 6;

/** The canvas's working minimum width beside the docks (ADR 1208). */
export const CANVAS_WORKING_MIN_PX = 640;

/** A collapsed dock's strip (the drawer's button). */
export const DOCK_STRIP_PX = 32;

/** The working minimum height of an open group (header and content). */
export function groupMinHeight(density = 1, fontScale = 1): number {
  return Math.round(
    GROUP_HEADER_PX * density + GROUP_CONTENT_MIN_PX * density * fontScale,
  );
}

/** What the bar's own allocation answers for a width: the ids of its
 *  groups that go to More (CB-1's bar-layout, frozen while a pointer is
 *  down, typing or a picker is open: that is the bar's to decide). */
export type BarAllocation = (width: number) => {
  readonly more: readonly string[];
};

export interface AllocatorGroup {
  readonly id: string;
  /** Its shown panel is pinned (the user's "keep open"). */
  readonly pinned: boolean;
  /** It holds the focus or the active edit, or the user opened it over the
   *  allocator's wish: it never collapses for want of room. */
  readonly keep: boolean;
}

export interface AllocatorDock {
  readonly side: DockSide;
  /** Its width (CSS px). */
  readonly width: number;
  /** Its open groups, top to bottom (what the user collapsed is out). */
  readonly groups: readonly AllocatorGroup[];
  /** The user opened it over the allocator's wish: never a drawer. */
  readonly keep?: boolean;
}

export interface AllocatorInput {
  /** The editor root (CSS px). */
  readonly width: number;
  readonly height: number;
  /** The root's font size over 16 px. */
  readonly fontScale: number;
  /** The density's factor: Standard 1, Compact 7/8, Comfortable 9/8. */
  readonly density: number;
  /** The fixed rows' heights, as drawn (0 for a row the profile hides). */
  readonly rows: {
    readonly header: number;
    readonly bar: number;
    readonly documentRow: number;
    readonly shelf: number;
  };
  /** The tool rail's width (0 when hidden). */
  readonly railWidth: number;
  readonly docks: readonly AllocatorDock[];
  /** The bar: what its controls need at full width (its samples apart),
   *  its optional samples and readouts (each with its width, in the order
   *  they go), and its own allocation; null while the bar has none. */
  readonly bar: {
    readonly required: number;
    readonly samples: readonly {
      readonly id: string;
      readonly width: number;
    }[];
    readonly allocate: BarAllocation | null;
  } | null;
  /** The document row: what its own controls need, and its file
   *  switcher's full and condensed widths (0 and 0 with one document). */
  readonly documentRow: {
    readonly controls: number;
    readonly tabsFull: number;
    readonly tabsCondensed: number;
  };
}

export interface Allocation {
  /** The bar's samples and readouts hidden, in the order they went. */
  readonly samplesHidden: readonly string[];
  /** The bar's groups in More. */
  readonly barMore: readonly string[];
  /** Groups shown as labelled rows. */
  readonly collapsedGroups: readonly string[];
  /** Docks shown as drawers. */
  readonly drawerDocks: readonly DockSide[];
  readonly documentTabs: "full" | "condensed";
  /** Every dock and group id hidden, for `autoCollapsed` (memory only). */
  readonly autoCollapsed: readonly string[];
  /** What it would hide if the user kept nothing open: a keep that is not
   *  in it is no longer needed (the room came back) and lapses. */
  readonly wanted: readonly string[];
}

/** Nothing hidden: an unmeasured root (0 × 0) gets this too, so a first
 *  render or a DOM test without layout changes nothing. */
export const NOTHING_HIDDEN: Allocation = {
  samplesHidden: [],
  barMore: [],
  collapsedGroups: [],
  drawerDocks: [],
  documentTabs: "full",
  autoCollapsed: [],
  wanted: [],
};

export function allocateWorkspace(input: AllocatorInput): Allocation {
  if (!(input.width > 0 && input.height > 0)) return NOTHING_HIDDEN;
  const kept = allocate(input);
  const free = allocate({
    ...input,
    docks: input.docks.map((d) => ({
      ...d,
      keep: false,
      groups: d.groups.map((g) => ({ ...g, keep: false })),
    })),
  });
  return { ...kept, wanted: free.autoCollapsed };
}

function allocate(input: AllocatorInput): Omit<Allocation, "wanted"> {
  // 1 and 2: the bar's width. Its samples go first, in order; then, if its
  // controls still do not fit, the bar moves whole groups to More.
  const samplesHidden: string[] = [];
  let barMore: readonly string[] = [];
  if (input.bar) {
    let need =
      input.bar.required + input.bar.samples.reduce((s, x) => s + x.width, 0);
    for (const s of input.bar.samples) {
      if (need <= input.width) break;
      samplesHidden.push(s.id);
      need -= s.width;
    }
    if (input.bar.required > input.width && input.bar.allocate)
      barMore = input.bar.allocate(input.width).more;
  }

  // 3: each dock's height.
  const collapsedGroups: string[] = [];
  const { rows } = input;
  const column =
    input.height - rows.header - rows.bar - rows.documentRow - rows.shelf;
  const gutter = DOCK_GUTTER_PX * input.density;
  const open = groupMinHeight(input.density, input.fontScale);
  const row = Math.round(GROUP_HEADER_PX * input.density);
  for (const dock of input.docks) {
    const groups = [...dock.groups];
    const need = (collapsed: number) =>
      (groups.length - collapsed) * open +
      collapsed * row +
      (groups.length + 1) * gutter;
    let collapsed = 0;
    // The lowest group yields first; a pinned or kept one never does.
    for (let i = groups.length - 1; i >= 0; i--) {
      if (need(collapsed) <= column) break;
      if (groups.length - collapsed <= 1) break;
      const g = groups[i]!;
      if (g.pinned || g.keep) continue;
      collapsedGroups.push(g.id);
      collapsed += 1;
    }
  }

  // 4: the document row's width.
  const dr = input.documentRow;
  const documentTabs =
    dr.tabsFull > dr.tabsCondensed && dr.controls + dr.tabsFull > input.width
      ? "condensed"
      : "full";

  // 5: the canvas's width beside the docks.
  const drawerDocks: DockSide[] = [];
  const canvasMin = CANVAS_WORKING_MIN_PX * input.fontScale;
  const docked = new Map(input.docks.map((d) => [d.side, d]));
  const canvasWidth = () =>
    input.width -
    input.railWidth -
    [...docked.values()].reduce((sum, d) => sum + d.width, 0) -
    drawerDocks.length * DOCK_STRIP_PX * input.density;
  for (const side of ["left", "right"] as const) {
    if (canvasWidth() >= canvasMin) break;
    const dock = docked.get(side);
    if (!dock || dock.keep) continue;
    docked.delete(side);
    drawerDocks.push(side);
  }

  return {
    samplesHidden,
    barMore,
    collapsedGroups,
    drawerDocks,
    documentTabs,
    autoCollapsed: [
      ...drawerDocks.map((side) => `dock.${side}`),
      ...collapsedGroups,
    ],
  };
}

/** Two allocations that hide the same things. */
export function sameAllocation(a: Allocation, b: Allocation): boolean {
  const same = (x: readonly unknown[], y: readonly unknown[]) =>
    x.length === y.length && x.every((v, i) => v === y[i]);
  return (
    same(a.samplesHidden, b.samplesHidden) &&
    same(a.barMore, b.barMore) &&
    same(a.collapsedGroups, b.collapsedGroups) &&
    same(a.drawerDocks, b.drawerDocks) &&
    a.documentTabs === b.documentTabs
  );
}
