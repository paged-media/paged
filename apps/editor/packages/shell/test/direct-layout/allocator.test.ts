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

// The responsive allocator (layout/direct/allocator.ts; the brief, ch03
// "What changes on a laptop"; ADR 1208, amendment of 2026-12-17), over
// the laptop table's rows in English and in German.
//
// The bar is a fixture: the reference study's text bar ("Headline · 4
// words", its style, font, size and leading, tracking, alignment, fill,
// OpenType, kerning, Customize), each group as wide as its control plus its
// label in the locale at 7 px a character, and a stand-in for the bar's own
// allocation (CB-1's bar-layout.ts) that moves whole groups to More, the
// lowest priority first, with a 36 px More button. The fixture is tuned to
// the English mockup; German follows from its longer labels.

import { describe, expect, test } from "bun:test";

import {
  allocateWorkspace,
  CANVAS_FLOOR_PX,
  DOCK_STRIP_PX,
  groupMinHeight,
  NOTHING_HIDDEN,
  type AllocatorDock,
  type AllocatorInput,
} from "../../src/layout/direct/allocator";
import { groupRoom } from "../../src/layout/direct/composition";

type Locale = "en" | "de";

const BAR_GROUPS: readonly {
  id: string;
  priority: number;
  label: Record<Locale, string>;
  control: number;
}[] = [
  {
    id: "target",
    priority: 100,
    label: { en: "Headline · 4 words", de: "Überschrift · 4 Wörter" },
    control: 24,
  },
  {
    id: "style",
    priority: 90,
    label: { en: "Feature title", de: "Feature title" },
    control: 56,
  },
  {
    id: "font",
    priority: 80,
    label: { en: "IBM Plex Serif · Semibold", de: "IBM Plex Serif · Halbfett" },
    control: 64,
  },
  {
    id: "size",
    priority: 70,
    label: { en: "Size Leading", de: "Größe Zeilenabstand" },
    control: 100,
  },
  {
    id: "tracking",
    priority: 60,
    label: { en: "Tracking", de: "Laufweite" },
    control: 40,
  },
  {
    id: "align",
    priority: 50,
    label: { en: "Align", de: "Ausrichtung" },
    control: 70,
  },
  {
    id: "fill",
    priority: 30,
    label: { en: "Fill", de: "Fläche" },
    control: 64,
  },
  {
    id: "opentype",
    priority: 20,
    label: { en: "OpenType", de: "OpenType" },
    control: 70,
  },
  {
    id: "kerning",
    priority: 10,
    label: { en: "Kerning", de: "Unterschneidung" },
    control: 60,
  },
  {
    id: "customize",
    priority: 100,
    label: { en: "Customize", de: "Anpassen" },
    control: 28,
  },
];
const CHAR = 7;
const PAD = 16;
const GAP = 8;
const MORE = 36;

const groupWidth = (g: (typeof BAR_GROUPS)[number], locale: Locale) =>
  g.control + g.label[locale].length * CHAR + PAD;

/** The bar's stand-in allocation: whole groups to More, lowest first. */
function bar(locale: Locale): NonNullable<AllocatorInput["bar"]> {
  const full =
    BAR_GROUPS.reduce((s, g) => s + groupWidth(g, locale), 0) +
    GAP * (BAR_GROUPS.length - 1);
  return {
    required: full,
    samples: [],
    allocate: (width) => {
      const order = BAR_GROUPS.filter((g) => g.priority < 100).sort(
        (a, b) => a.priority - b.priority,
      );
      let total = full;
      const more: string[] = [];
      for (const g of order) {
        if (total + (more.length > 0 ? MORE + GAP : 0) <= width) break;
        more.push(g.id);
        total -= groupWidth(g, locale) + GAP;
      }
      return { more };
    },
  };
}

/** The document row: the save state, Undo and Redo and Proof, and a file
 *  switcher of the reference scene's two documents. */
function documentRow(locale: Locale): AllocatorInput["documentRow"] {
  const words = {
    en: ["Saved in this browser", "Proof"],
    de: ["In diesem Browser gespeichert", "Proof"],
  }[locale];
  const controls =
    words.reduce((s, w) => s + w.length * CHAR + 24, 0) + 64 + 3 * GAP;
  const names = ["Issue 04.paged", "Cover studies.paged"];
  return {
    controls,
    tabsFull: names.reduce((s, n) => s + n.length * CHAR + 72, 0),
    tabsCondensed: 180,
  };
}

const open = (id: string) => ({
  id,
  pinned: false,
  keep: false,
  min: groupRoom(id).min,
});
const DOCKS: readonly AllocatorDock[] = [
  {
    side: "left",
    width: 246,
    groups: [open("left.pages"), open("left.layers")],
  },
  {
    side: "right",
    width: 314,
    groups: [
      open("right.styles"),
      open("right.paragraph"),
      open("right.swatches"),
    ],
  },
];

function input(
  width: number,
  height: number,
  locale: Locale = "en",
  over: Partial<AllocatorInput> = {},
): AllocatorInput {
  return {
    width,
    height,
    fontScale: 1,
    density: 1,
    rows: { header: 48, bar: 76, shelf: 40 },
    railWidth: 54,
    docks: DOCKS,
    bar: bar(locale),
    documentRow: documentRow(locale),
    ...over,
  };
}

describe("the ch03 laptop table, in English", () => {
  test("1680 × 1050: all five groups and the full type bar", () => {
    const a = allocateWorkspace(input(1680, 1050));
    expect(a.barMore).toEqual([]);
    expect(a.collapsedGroups).toEqual([]);
    expect(a.drawerDocks).toEqual([]);
    expect(a.documentTabs).toBe("full");
    expect(a.autoCollapsed).toEqual([]);
  });

  test("1440 × 900: Kerning and OpenType move into More", () => {
    const a = allocateWorkspace(input(1440, 900));
    expect(a.barMore).toEqual(["kerning", "opentype"]);
    expect(a.collapsedGroups).toEqual([]);
    expect(a.documentTabs).toBe("full");
  });

  test("1366 × 768: Swatches collapses to a labelled row", () => {
    const a = allocateWorkspace(input(1366, 768));
    expect(a.barMore).toEqual(["kerning", "opentype"]);
    expect(a.collapsedGroups).toEqual(["right.swatches"]);
    expect(a.drawerDocks).toEqual([]);
    expect(a.documentTabs).toBe("full");
    expect(a.autoCollapsed).toEqual(["right.swatches"]);
  });

  test("1280 × 800: Swatches collapses, so that Styles keeps its list", () => {
    const a = allocateWorkspace(input(1280, 800));
    expect(a.collapsedGroups).toEqual(["right.swatches"]);
    // Groups any of which is worth showing at the common least fit.
    const docks = DOCKS.map((d) => ({
      ...d,
      groups: d.groups.map((g) => ({ ...g, min: undefined })),
    }));
    expect(
      allocateWorkspace(input(1280, 800, "en", { docks })).collapsedGroups,
    ).toEqual([]);
  });

  // The study condenses the file switcher here and keeps both docks; the
  // canvas's working minimum makes the left dock a drawer instead (ADR 1208,
  // amendment of 2026-12-24), and the row then has room for the tabs.
  test("1280 × 720: Fill joins More and the left dock becomes a drawer", () => {
    const a = allocateWorkspace(input(1280, 720));
    expect(a.barMore).toEqual(["kerning", "opentype", "fill"]);
    expect(a.collapsedGroups).toEqual(["right.swatches"]);
    expect(a.drawerDocks).toEqual(["left"]);
    expect(a.documentTabs).toBe("full");
  });

  test("as measured in the browser (76 px of rail and gutters): both docks at 1366 and 1440, the left a drawer at 1280", () => {
    const drawers = (width: number) =>
      allocateWorkspace(input(width, 900, "en", { railWidth: 76 })).drawerDocks;
    expect(drawers(1440)).toEqual([]);
    expect(drawers(1366)).toEqual([]);
    expect(drawers(1280)).toEqual(["left"]);
  });
});

describe("the same table in German: longer words, earlier collapse", () => {
  const rows: [number, number][] = [
    [1680, 1050],
    [1440, 900],
    [1366, 768],
    [1280, 720],
  ];
  test("each row hides at least what English hides, and more at some", () => {
    let more = 0;
    for (const [w, h] of rows) {
      const en = allocateWorkspace(input(w, h, "en"));
      const de = allocateWorkspace(input(w, h, "de"));
      for (const id of en.barMore) expect(de.barMore).toContain(id);
      for (const id of en.collapsedGroups)
        expect(de.collapsedGroups).toContain(id);
      if (de.barMore.length > en.barMore.length) more += 1;
    }
    expect(more).toBeGreaterThan(0);
  });

  test("German rows as they fall", () => {
    const at = (w: number, h: number) => allocateWorkspace(input(w, h, "de"));
    expect(at(1680, 1050).barMore).toEqual(["kerning"]);
    expect(at(1440, 900).barMore).toEqual(["kerning", "opentype", "fill"]);
    expect(at(1366, 768).documentTabs).toBe("full");
    expect(at(1280, 720).drawerDocks).toEqual(["left"]);
    expect(at(1280, 720).documentTabs).toBe("full");
    expect(at(1280, 720).barMore).toEqual([
      "kerning",
      "opentype",
      "fill",
      "align",
    ]);
    expect(at(1366, 768).collapsedGroups).toEqual(["right.swatches"]);
  });
});

describe("the rules", () => {
  test("the order: samples first, then the bar's groups, then a dock group", () => {
    const samples = [
      { id: "font-sample", width: 90 },
      { id: "readout", width: 50 },
    ];
    const withSamples = (w: number, h: number) =>
      allocateWorkspace(
        input(w, h, "en", {
          bar: { ...bar("en"), samples },
        }),
      );
    // At 1680 the samples go and the bar's groups stay.
    const wide = withSamples(1680, 1050);
    expect(wide.samplesHidden).toEqual(["font-sample"]);
    expect(wide.barMore).toEqual([]);
    // Narrower: both samples go before any group moves to More.
    const laptop = withSamples(1440, 900);
    expect(laptop.samplesHidden).toEqual(["font-sample", "readout"]);
    expect(laptop.barMore).toEqual(["kerning", "opentype"]);
  });

  test("a pinned group never collapses: the next one up yields", () => {
    const docks = DOCKS.map((d) =>
      d.side === "right"
        ? {
            ...d,
            groups: d.groups.map((g) =>
              g.id === "right.swatches" ? { ...g, pinned: true } : g,
            ),
          }
        : d,
    );
    expect(
      allocateWorkspace(input(1366, 768, "en", { docks })).collapsedGroups,
    ).toEqual(["right.paragraph"]);
  });

  test("a group with the focus, or one the user opened, is kept", () => {
    const docks = DOCKS.map((d) =>
      d.side === "right"
        ? {
            ...d,
            groups: d.groups.map((g) =>
              g.id !== "right.styles" ? { ...g, keep: true } : g,
            ),
          }
        : d,
    );
    expect(
      allocateWorkspace(input(1366, 768, "en", { docks })).collapsedGroups,
    ).toEqual(["right.styles"]);
  });

  test("a dock keeps one group open, however short", () => {
    const a = allocateWorkspace(input(1366, 420));
    expect(a.collapsedGroups).toEqual([
      "left.layers",
      "right.swatches",
      "right.paragraph",
    ]);
  });

  test("large interface text needs more room; Compact needs less", () => {
    expect(
      allocateWorkspace(input(1440, 900, "en", { fontScale: 1.25 }))
        .collapsedGroups,
    ).toEqual(["right.swatches"]);
    expect(
      allocateWorkspace(
        input(1366, 768, "en", {
          density: 7 / 8,
          rows: { header: 42, bar: 66.5, shelf: 35 },
        }),
      ).collapsedGroups,
    ).toEqual([]);
    expect(groupMinHeight(1, 1)).toBe(198);
    expect(groupMinHeight(1, 1.25)).toBe(238);
  });

  test("a canvas narrower than its working minimum turns the left dock into a drawer first", () => {
    const a = allocateWorkspace(input(1100, 900));
    expect(a.drawerDocks).toEqual(["left"]);
    expect(a.autoCollapsed).toContain("dock.left");
    const narrower = allocateWorkspace(input(800, 900));
    expect(narrower.drawerDocks).toEqual(["left", "right"]);
    // A dock the user keeps docked stays.
    const kept = allocateWorkspace(
      input(1100, 900, "en", {
        docks: DOCKS.map((d) => (d.side === "left" ? { ...d, keep: true } : d)),
      }),
    );
    expect(kept.drawerDocks).toEqual(["right"]);
  });

  test("the least essential dock goes first: one holding the focus or a pinned group stays longer", () => {
    // At 1100 px one dock must go: the left by default …
    expect(allocateWorkspace(input(1100, 900)).drawerDocks).toEqual(["left"]);
    // … the right when the left holds the focus (the active edit) …
    const focused = DOCKS.map((d) =>
      d.side === "left"
        ? {
            ...d,
            groups: d.groups.map((g, i) =>
              i === 0 ? { ...g, keep: true } : g,
            ),
          }
        : d,
    );
    expect(
      allocateWorkspace(input(1100, 900, "en", { docks: focused })).drawerDocks,
    ).toEqual(["right"]);
    // … or a pinned group, while the right has none.
    const pinned = DOCKS.map((d) =>
      d.side === "left"
        ? {
            ...d,
            groups: d.groups.map((g, i) =>
              i === 1 ? { ...g, pinned: true } : g,
            ),
          }
        : d,
    );
    expect(
      allocateWorkspace(input(1100, 900, "en", { docks: pinned })).drawerDocks,
    ).toEqual(["right"]);
    // Narrower still, both go, the more essential last.
    expect(
      allocateWorkspace(input(800, 900, "en", { docks: pinned })).drawerDocks,
    ).toEqual(["right", "left"]);
  });

  test("adaptation off hides nothing but keeps the canvas at its floor: at 640 px the docks become drawers, never a canvas of no width", () => {
    const wide = allocateWorkspace(input(1100, 900, "en", { adaptive: false }));
    // 1100 − 54 − 246 − 314 = 486 px of canvas: above the floor, so nothing.
    expect(wide).toEqual({ ...NOTHING_HIDDEN });
    // 640 × 360 (1280 × 720 at 200 %): the docks would leave 26 px.
    const narrow = allocateWorkspace(
      input(640, 360, "en", { adaptive: false }),
    );
    expect(narrow.drawerDocks).toEqual(["left", "right"]);
    expect(narrow.autoCollapsed).toEqual(["dock.left", "dock.right"]);
    // Nothing of the bar, the groups or the file switcher.
    expect(narrow.samplesHidden).toEqual([]);
    expect(narrow.barMore).toEqual([]);
    expect(narrow.collapsedGroups).toEqual([]);
    expect(narrow.documentTabs).toBe("full");
    const left = 640 - 54 - 2 * DOCK_STRIP_PX;
    expect(left).toBeGreaterThanOrEqual(CANVAS_FLOOR_PX);
    // One dock is enough at 900 px: 900 − 54 − 314 − 32 = 500.
    expect(
      allocateWorkspace(input(900, 720, "en", { adaptive: false })).drawerDocks,
    ).toEqual(["left"]);
  });

  test("restore only what was hidden: growing back returns nothing the user closed", () => {
    // The user closed Styles and Layers: not the allocator's (not in its
    // input).
    const closed = ["right.styles", "left.layers"];
    const docks = DOCKS.map((d) => ({
      ...d,
      groups: d.groups.filter((g) => !closed.includes(g.id)),
    }));
    const short = allocateWorkspace(input(1366, 520, "en", { docks }));
    expect(short.collapsedGroups).toEqual(["right.swatches"]);
    const tall = allocateWorkspace(input(1366, 900, "en", { docks }));
    expect(tall.collapsedGroups).toEqual([]);
    expect(tall.autoCollapsed).not.toContain("right.styles");
  });

  test("an unmeasured root hides nothing", () => {
    expect(allocateWorkspace(input(0, 0))).toEqual(NOTHING_HIDDEN);
  });
});
