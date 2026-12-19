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

// The control bar's allocator (editor ADR 1254) at the brief's reference
// widths, with the German labels: they are the longest the editor ships,
// and in a two-row bar a group is as wide as its label or its fields,
// whichever is wider. Widths are modelled (6.6 px a character of the
// 11 px label face); the real bar measures its entries.

import { describe, expect, test } from "bun:test";

import {
  allocateBar,
  barFrozen,
  type BarEntry,
  type BarLayout,
  type BarLayoutInput,
} from "../../../src/chrome/control-bar/bar-layout";

const text = (s: string) => Math.ceil(s.length * 6.6);
const PAD = 12;
const FIELD_GAP = 4;

/** A group as the bar measures it: its label over its fields. */
function group(
  id: string,
  label: string,
  fields: Array<[string, number]>,
  opts: Partial<BarEntry> & { summary?: string; sampleless?: number } = {},
): BarEntry {
  const across = (fs: Array<[string, number]>) =>
    fs.reduce((n, [, w]) => n + w, 0) + FIELD_GAP * Math.max(0, fs.length - 1);
  const hides = opts.hides ?? [];
  const kept = fields.filter(([f]) => !hides.includes(f));
  return {
    id,
    controls: fields.map(([f]) => f),
    full: Math.max(text(label), across(fields)) + PAD,
    ...(hides.length > 0
      ? { compact: Math.max(text(label), across(kept)) + PAD, hides }
      : {}),
    ...(opts.sampleless !== undefined ? { compact: opts.sampleless } : {}),
    ...(opts.summary !== undefined ? { label: text(opts.summary) + PAD } : {}),
    ...(opts.priority !== undefined ? { priority: opts.priority } : {}),
    ...(opts.collapse !== undefined ? { collapse: opts.collapse } : {}),
    ...(opts.pinned ? { pinned: true } : {}),
  };
}

/** The text bar of a four-word selection (study 07.05), in German. */
const TEXT_BAR: BarEntry[] = [
  group("paragraphStyle", "Absatzformat", [["paragraphStyle", 176]], {
    priority: 90,
    collapse: "never",
  }),
  group(
    "font",
    "Schriftfamilie und -schnitt",
    [
      ["fontFamily", 184],
      ["fontStyle", 112],
    ],
    { priority: 80 },
  ),
  group(
    "sizeLeading",
    "Schriftgrad und Zeilenabstand",
    [
      ["fontSize", 76],
      ["leading", 76],
    ],
    {
      priority: 85,
      collapse: "label",
      summary: "Größe / Abstand 112 / 106 pt",
    },
  ),
  group(
    "trackingKerning",
    "Laufweite und Kerning",
    [
      ["tracking", 72],
      ["kerning", 96],
    ],
    { priority: 60, hides: ["kerning"] },
  ),
  group(
    "alignment",
    "Ausrichtung",
    [
      ["alignLeft", 26],
      ["alignCenter", 26],
      ["alignRight", 26],
      ["justify", 26],
    ],
    { priority: 70, collapse: "label", summary: "Links" },
  ),
  // The swatch keeps its chip and drops its name ("Schwarz"): a sample.
  group("textFill", "Textfarbe", [["textFill", 92]], {
    priority: 40,
    sampleless: 72,
  }),
  group("openType", "OpenType", [["openType", 116]], { priority: 30 }),
];

/** The target chip with its Frame | Text switch, and Customize. */
const FIXED = text("Überschrift · 4 Wörter") + 84 + 8 + 32;
const MORE = text("Mehr · 12") + 16;
/** The bar spans the window less the tool rail and its own padding. */
const barAt = (windowWidth: number) => windowWidth - 54 - 16;

function at(
  windowWidth: number,
  extra: Partial<BarLayoutInput> = {},
): BarLayout {
  return allocateBar({
    width: barAt(windowWidth),
    entries: TEXT_BAR,
    fixed: FIXED,
    more: MORE,
    ...extra,
  });
}

const shown = (l: BarLayout) => l.shown.map((s) => `${s.id}:${s.mode}`);
const inMore = (l: BarLayout) =>
  l.more.map((m) => (m.whole ? m.id : `${m.id}~`));

describe("the text bar at the reference widths, German labels", () => {
  test("1680: every group, in full", () => {
    const l = at(1680);
    expect(shown(l)).toEqual(TEXT_BAR.map((e) => `${e.id}:full`));
    expect(l.more).toEqual([]);
    expect(l.moreCount).toBe(0);
    expect(l.overflow).toBe(false);
    expect(l.used).toBeLessThanOrEqual(barAt(1680));
  });

  test("1440 and 1366: tracking and kerning, text fill and OpenType go to More whole (07.05)", () => {
    for (const w of [1440, 1366]) {
      const l = at(w);
      expect(shown(l)).toEqual([
        "paragraphStyle:full",
        "font:full",
        "sizeLeading:full",
        "alignment:full",
      ]);
      // In the bar's order, not the order they left in.
      expect(inMore(l)).toEqual(["trackingKerning", "textFill", "openType"]);
      expect(l.moreCount).toBe(4);
      expect(l.overflow).toBe(false);
    }
  });

  test("1280: alignment shrinks to its label and value", () => {
    const l = at(1280);
    expect(shown(l)).toEqual([
      "paragraphStyle:full",
      "font:full",
      "sizeLeading:full",
      "alignment:label",
    ]);
    expect(inMore(l)).toEqual(["trackingKerning", "textFill", "openType"]);
    expect(l.used).toBeLessThanOrEqual(barAt(1280));
  });

  test("narrower: complete groups leave in a stable order; the style never does", () => {
    const l = at(800);
    expect(shown(l)).toEqual(["paragraphStyle:full"]);
    expect(l.moreCount).toBe(12);
    const tiny = at(400);
    expect(shown(tiny)).toEqual(["paragraphStyle:full"]);
    expect(tiny.overflow).toBe(true);
  });

  test("narrowing never brings a group back, and More keeps the bar's order", () => {
    let before = new Set(TEXT_BAR.map((e) => e.id));
    for (let w = 1700; w >= 400; w -= 2) {
      const l = at(w);
      const now = new Set(l.shown.map((s) => s.id));
      for (const id of now) expect(before.has(id)).toBe(true);
      before = now;
      const order = TEXT_BAR.map((e) => e.id);
      const idx = l.more.map((m) => order.indexOf(m.id));
      expect(idx).toEqual([...idx].sort((a, b) => a - b));
      expect(l.used <= barAt(w) || l.overflow).toBe(true);
    }
  });
});

describe("what decides", () => {
  test("the entry being edited goes last, and then into More whole (07.05)", () => {
    const l = at(1440, { active: "trackingKerning" });
    // Kept whole ("reserve space for the active field and its controls"):
    // alignment shrinks to its label to make room.
    expect(shown(l)).toEqual([
      "paragraphStyle:full",
      "font:full",
      "sizeLeading:full",
      "trackingKerning:full",
      "alignment:label",
    ]);
    expect(inMore(l)).toEqual(["textFill", "openType"]);
    // Narrow enough and it goes too: its field and draft move with it.
    const narrow = at(700, { active: "trackingKerning" });
    expect(inMore(narrow)).toContain("trackingKerning");
  });

  test("an explicit order decides over priorities (07.06): Fractions pinned fourth outlasts tracking fifth", () => {
    const fractions = group("pin:fractions", "Brüche", [["fractions", 88]], {
      pinned: true,
      priority: 20,
    });
    const ordered = [
      TEXT_BAR[0]!,
      TEXT_BAR[1]!,
      TEXT_BAR[2]!,
      fractions,
      TEXT_BAR[3]!,
    ];
    const l = allocateBar({
      width: barAt(1280),
      entries: ordered,
      fixed: FIXED,
      more: MORE,
      ordered: true,
    });
    expect(l.shown.map((s) => s.id)).toEqual([
      "paragraphStyle",
      "font",
      "sizeLeading",
      "pin:fractions",
    ]);
    expect(inMore(l)).toEqual(["trackingKerning"]);
  });

  test("without an order, a pin outranks every unpinned group", () => {
    const pin = group("pin:fractions", "Brüche", [["fractions", 88]], {
      pinned: true,
      priority: 20,
    });
    const l = allocateBar({
      width: barAt(1280),
      entries: [...TEXT_BAR, pin],
      fixed: FIXED,
      more: MORE,
    });
    expect(l.shown.map((s) => s.id)).toContain("pin:fractions");
    expect(inMore(l)).toContain("trackingKerning");
  });

  test("optional samples give way before any group: the swatch drops its name", () => {
    // Just too narrow for everything in full.
    const all = at(1680);
    const l = allocateBar({
      width: all.used - 20,
      entries: TEXT_BAR,
      fixed: FIXED,
      more: MORE,
    });
    expect(shown(l)).toContain("textFill:compact");
    expect(l.shown).toHaveLength(TEXT_BAR.length);
    expect(l.more).toEqual([]);
  });

  test("the room a later collapse frees brings the highest rank back from More", () => {
    // `low` leaves and it is not enough; `wide` shrinks to its label and
    // that is more than enough: `low` has room again.
    const entries: BarEntry[] = [
      { id: "low", full: 200, priority: 70, controls: ["a"] },
      { id: "high", full: 600, priority: 90, controls: ["b"] },
      {
        id: "wide",
        full: 700,
        label: 100,
        collapse: "label",
        priority: 80,
        controls: ["c"],
      },
    ];
    const layout = allocateBar({
      width: 1150,
      entries,
      fixed: 100,
      more: 100,
      gap: 0,
    });
    expect(layout.shown).toEqual([
      { id: "low", mode: "full" },
      { id: "high", mode: "full" },
      { id: "wide", mode: "label" },
    ]);
    expect(layout.more).toEqual([]);
    expect(layout.used).toBeLessThanOrEqual(1150);
  });

  test("priority 0 is offered, not placed: it starts in More", () => {
    const offered = group("readout", "Wortzahl", [["words", 60]], {
      priority: 0,
    });
    const l = at(1680, { entries: [...TEXT_BAR, offered] });
    expect(inMore(l)).toContain("readout");
    expect(l.shown.map((s) => s.id)).not.toContain("readout");
  });
});

describe("frozen while the user works", () => {
  test("a pointer down, typing or an open picker holds the arrangement", () => {
    expect(
      barFrozen({ pointerDown: false, typing: false, pickerOpen: false }),
    ).toBe(false);
    expect(
      barFrozen({ pointerDown: true, typing: false, pickerOpen: false }),
    ).toBe(true);
    expect(
      barFrozen({ pointerDown: false, typing: true, pickerOpen: false }),
    ).toBe(true);
    expect(
      barFrozen({ pointerDown: false, typing: false, pickerOpen: true }),
    ).toBe(true);
  });

  test("held: a wider window does not reflow it; once released it does", () => {
    const narrow = at(1280);
    const held = at(1680, { freeze: true, previous: narrow });
    expect(held.frozen).toBe(true);
    expect(held.shown).toEqual(narrow.shown);
    const released = at(1680, { previous: narrow });
    expect(released.frozen).toBe(false);
    expect(released.shown).not.toEqual(narrow.shown);
  });

  test("a window narrowed past the held layout reflows it, the field being typed in going last", () => {
    const wide = at(1680);
    const l = at(1280, {
      freeze: true,
      previous: wide,
      active: "openType",
    });
    expect(l.frozen).toBe(false);
    expect(l.used).toBeLessThanOrEqual(barAt(1280));
    expect(l.shown.map((s) => s.id)).toContain("openType");
  });

  test("not held when the offer changed (another target, another context)", () => {
    const wide = at(1680);
    const l = allocateBar({
      width: barAt(1680),
      entries: TEXT_BAR.slice(0, 3),
      fixed: FIXED,
      more: MORE,
      freeze: true,
      previous: wide,
    });
    expect(l.frozen).toBe(false);
  });
});
