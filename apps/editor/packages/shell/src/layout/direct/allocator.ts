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
//      its height (each with what it needs to be worth showing) becomes a labelled row: the lowest one first, never a
//      group whose shown panel is pinned, holds the focus or was opened by
//      the user over the allocator's wish (`keep`); at least one group of
//      a dock stays open;
//   4. when the canvas would be narrower than its working minimum beside
//      the docks, a dock becomes a drawer over the canvas: the least
//      essential first (no pinned group and no focus before a pinned one,
//      before the one that holds the focus; the left before the right
//      between equals), never one the user keeps docked;
//   5. the document row's file switcher condenses when the row's controls
//      and the full tabs do not fit the canvas's width, which the docks of
//      step 4 leave it (the row stands over the canvas).
//
// Steps 1 and 2 share the bar's width, step 3 a dock's height, steps 4 and
// 5 the root's width; each step runs only while its resource is short.
// The left dock reaches the root's foot; the right one ends at the shelf.
//
// "Adapt the workspace to the window" off hides none of these, and the
// canvas still keeps its floor (CANVAS_FLOOR_PX): a canvas squeezed to no
// width is no arrangement anyone chose, so step 4 runs against the floor.

import type { DockSide } from "./composition";

/** A group's header at Standard density (CSS px; `--density-panel-header-h`). */
export const GROUP_HEADER_PX = 38;

/** The content a group needs to be worth showing open at Standard density:
 *  five rows of 32 px (a short list of styles or swatches, a few fields). */
export const GROUP_CONTENT_MIN_PX = 160;

/** The least an open group needs at Standard density, header and content. */
export const GROUP_MIN_PX = GROUP_HEADER_PX + GROUP_CONTENT_MIN_PX;

/** The dock bed's gutter at Standard density (`--density-dock-gutter`). */
export const DOCK_GUTTER_PX = 6;

/** The canvas's working minimum width beside the docks (ADR 1208, amendment
 *  of 2026-12-24): over the 644 px a 1280 px window leaves beside both docks,
 *  so the left one becomes a drawer there, and under the 730 px of a 1366 px
 *  window, which keeps both. */
export const CANVAS_WORKING_MIN_PX = 700;

/** The least the canvas keeps beside the docks with the adaptation off
 *  (ADR 1208, amendment of 2026-12-18): enough for a page to be seen and a
 *  caret placed. */
export const CANVAS_FLOOR_PX = 320;

/** A collapsed dock's strip (the drawer's button). */
export const DOCK_STRIP_PX = 32;

/** The working minimum height of an open group (header and content), of one
 *  that needs `min` CSS px at Standard density. */
export function groupMinHeight(
  density = 1,
  fontScale = 1,
  min = GROUP_MIN_PX,
): number {
  return Math.round(
    GROUP_HEADER_PX * density + (min - GROUP_HEADER_PX) * density * fontScale,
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
  /** What it needs to be worth showing open, header and content (CSS px at
   *  Standard density; GROUP_MIN_PX without one). */
  readonly min?: number;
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
  /** "Adapt the workspace to the window" (default on). Off, only the
   *  canvas's floor is kept (step 4 against CANVAS_FLOOR_PX). */
  readonly adaptive?: boolean;
  /** The editor root (CSS px). */
  readonly width: number;
  readonly height: number;
  /** The root's font size over 16 px. */
  readonly fontScale: number;
  /** The density's factor: Standard 1, Compact 7/8, Comfortable 9/8. */
  readonly density: number;
  /** The heights of the rows a dock stands under or over, as drawn (0 for
   *  a row the profile hides). */
  readonly rows: {
    readonly header: number;
    readonly bar: number;
    readonly shelf: number;
  };
  /** The tool rail's width, with the form column's of a fill profile (0
   *  without them): what stays beside the canvas before any dock. */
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
   *  switcher's full and condensed widths (0 and 0 with one document).
   *  Full is every tab at its least width (`tab`); condensed is one tab
   *  and the button that lists them all. */
  readonly documentRow: {
    readonly controls: number;
    readonly tabsFull: number;
    readonly tabsCondensed: number;
    readonly tab?: number;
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
  /** How many tabs a condensed switcher draws (the list has them all). */
  readonly documentTabsShown: number;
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
  documentTabsShown: 1,
  autoCollapsed: [],
  wanted: [],
};

export function allocateWorkspace(input: AllocatorInput): Allocation {
  if (!(input.width > 0 && input.height > 0)) return NOTHING_HIDDEN;
  if (input.adaptive === false) {
    // Nothing but the canvas's floor: docks only, and only while the
    // canvas would be narrower than it.
    const floor = drawers(input, CANVAS_FLOOR_PX).out;
    const free = drawers(
      { ...input, docks: input.docks.map((d) => ({ ...d, keep: false })) },
      CANVAS_FLOOR_PX,
    ).out;
    return {
      ...NOTHING_HIDDEN,
      drawerDocks: floor,
      autoCollapsed: floor.map((side) => `dock.${side}`),
      wanted: free.map((side) => `dock.${side}`),
    };
  }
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
  const gutter = DOCK_GUTTER_PX * input.density;
  const row = Math.round(GROUP_HEADER_PX * input.density);
  for (const dock of input.docks) {
    const groups = [...dock.groups];
    const column =
      input.height -
      rows.header -
      rows.bar -
      (dock.side === "right" ? rows.shelf : 0);
    const open = groups.map((g) =>
      groupMinHeight(input.density, input.fontScale, g.min),
    );
    let need =
      open.reduce((sum, h) => sum + h, 0) + (groups.length + 1) * gutter;
    let collapsed = 0;
    // The lowest group yields first; a pinned or kept one never does.
    for (let i = groups.length - 1; i >= 0; i--) {
      if (need <= column) break;
      if (groups.length - collapsed <= 1) break;
      const g = groups[i]!;
      if (g.pinned || g.keep) continue;
      collapsedGroups.push(g.id);
      collapsed += 1;
      need += row - open[i]!;
    }
  }

  // 4: the canvas's width beside the docks.
  const { out: drawerDocks, canvas } = drawers(input, CANVAS_WORKING_MIN_PX);

  // 5: the document row's width, the canvas's.
  const dr = input.documentRow;
  const documentTabs =
    dr.tabsFull > dr.tabsCondensed && dr.controls + dr.tabsFull > canvas
      ? "condensed"
      : "full";
  const spare = canvas - dr.controls - dr.tabsCondensed;
  const documentTabsShown =
    documentTabs === "condensed" && dr.tab
      ? 1 + Math.max(0, Math.floor(spare / dr.tab))
      : 1;

  return {
    samplesHidden,
    barMore,
    collapsedGroups,
    drawerDocks,
    documentTabs,
    documentTabsShown,
    autoCollapsed: [
      ...drawerDocks.map((side) => `dock.${side}`),
      ...collapsedGroups,
    ],
  };
}

/** How essential a dock is to what the user is doing: one that holds the
 *  focus or the active edit (a kept group) most, then one with a pinned
 *  group, then the rest. */
function essential(dock: AllocatorDock): number {
  if (dock.groups.some((g) => g.keep)) return 2;
  if (dock.groups.some((g) => g.pinned)) return 1;
  return 0;
}

/** Step 4: the docks that become drawers, the least essential first (the
 *  left before the right between equals), while the canvas beside the
 *  rest is narrower than `minimum` (times the font scale), and the width
 *  the canvas then has. A dock the user keeps docked stays. */
function drawers(
  input: AllocatorInput,
  minimum: number,
): { out: DockSide[]; canvas: number } {
  const out: DockSide[] = [];
  const canvasMin = minimum * input.fontScale;
  const docked = new Map(input.docks.map((d) => [d.side, d]));
  const canvasWidth = () =>
    input.width -
    input.railWidth -
    [...docked.values()].reduce((sum, d) => sum + d.width, 0) -
    out.length * DOCK_STRIP_PX * input.density;
  const order = input.docks
    .filter((d) => !d.keep)
    .map((d, i) => ({ d, i }))
    .sort(
      (a, b) =>
        essential(a.d) - essential(b.d) ||
        (a.d.side === b.d.side ? 0 : a.d.side === "left" ? -1 : 1) ||
        a.i - b.i,
    );
  for (const { d } of order) {
    if (canvasWidth() >= canvasMin) break;
    docked.delete(d.side);
    out.push(d.side);
  }
  return { out, canvas: canvasWidth() };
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
    a.documentTabs === b.documentTabs &&
    a.documentTabsShown === b.documentTabsShown
  );
}
