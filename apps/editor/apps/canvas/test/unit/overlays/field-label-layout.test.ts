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

// Where a template field's label and Replace button stand
// (src/overlays/field-label-layout.ts): a label covers no other field and
// no other label, whatever the card; a button stays in its picture's frame.

import { describe, expect, test } from "bun:test";

import {
  LABEL_H,
  labelWidth,
  placeLabels,
  placeReplace,
  type Box,
} from "../../../src/overlays/field-label-layout";

const page: Box = { x: 40, y: 100, w: 340, h: 220 };
const field = (y: number, text: string, box: Partial<Box> = {}) => ({
  box: { x: 60, y, w: 160, h: 20, ...box },
  page,
  text,
});
const hits = (a: Box, b: Box) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe("a field's label", () => {
  test("stands above its field where that is free", () => {
    const [label] = placeLabels([field(140, "Name *")]);
    expect(label).toMatchObject({ side: "above", x: 60, text: "Name *" });
    expect(label!.y + LABEL_H).toBeLessThanOrEqual(140);
  });

  test("a card's lines under each other: every label is whole and covers nothing", () => {
    const card = [
      field(140, "Name *"),
      field(162, "Job title"),
      field(184, "Phone"),
      field(206, "Email"),
    ];
    const labels = placeLabels(card);
    expect(labels.map((l) => l?.side)).toEqual([
      "above",
      "right",
      "right",
      "below",
    ]);
    expect(labels.map((l) => l?.text)).toEqual(card.map((f) => f.text));
    for (const [i, a] of labels.entries()) {
      for (const f of card) expect(hits(a!, f.box)).toBe(false);
      for (const [j, b] of labels.entries())
        if (i !== j) expect(hits(a!, b!)).toBe(false);
    }
  });

  test("of a narrow field at the page's edge ends where the page does", () => {
    const [label] = placeLabels([
      field(200, "Show the stamp", { x: 350, w: 24 }),
    ]);
    expect(label).toMatchObject({ side: "above", text: "Show the stamp" });
    expect(label!.x + label!.w).toBe(page.x + page.w);
  });

  test("stands under its field before it stands beside it", () => {
    const labels = placeLabels([
      field(140, "Name"),
      field(162, "Job title", { x: 140 }),
      field(220, "Email"),
    ]);
    expect(labels.map((l) => l?.side)).toEqual(["above", "below", "above"]);
    expect(labels[1]).toMatchObject({ x: 140, text: "Job title" });
  });

  test("is shortened where only a part fits, and left out where nothing does", () => {
    // The lines leave 58 px at the page's right edge.
    const wide = { w: 260 };
    const [, middleOne] = placeLabels([
      field(140, "Name", wide),
      field(162, "Department and role", wide),
      field(184, "Phone", wide),
    ]);
    expect(middleOne).toMatchObject({ side: "right" });
    expect(middleOne!.text).toMatch(/^Depa.*…$/);
    expect(middleOne!.x + middleOne!.w).toBeLessThanOrEqual(page.x + page.w);
    // Lines across the whole page, one under the other: the middle one has
    // no free side.
    const full = { x: 40, w: 340 };
    const [first, middle, last] = placeLabels([
      field(140, "Name", full),
      field(162, "Job title", full),
      field(184, "Phone", full),
    ]);
    expect(first!.side).toBe("above");
    expect(middle).toBeNull();
    expect(last!.side).toBe("below");
  });
});

describe("a picture's Replace button", () => {
  const inside = (b: Box, f: Box) =>
    b.x >= f.x &&
    b.y >= f.y &&
    b.x + b.w <= f.x + f.w &&
    b.y + b.h <= f.y + f.h;

  test("has its words where the frame has room, the icon where it has not", () => {
    const frame = { x: 10, y: 20, w: 200, h: 120 };
    const button = placeReplace(frame, "Replace…", 28);
    expect(button).toMatchObject({ words: true, h: 28 });
    expect(button.w).toBeGreaterThan(labelWidth("Replace…"));
    expect(inside(button, frame)).toBe(true);

    const small = { x: 10, y: 20, w: 60, h: 40 };
    const icon = placeReplace(small, "Replace…", 28);
    expect(icon).toMatchObject({ words: false, w: 28, h: 28 });
    expect(inside(icon, small)).toBe(true);
    expect(placeReplace(small, "Replace…", 44)).toMatchObject({
      words: false,
      w: 44,
      h: 44,
    });
  });

  test("keeps its size over a frame smaller than itself, centred on it", () => {
    const tiny = { x: 100, y: 100, w: 20, h: 12 };
    const b = placeReplace(tiny, "Replace…", 28);
    expect([b.x + b.w / 2, b.y + b.h / 2]).toEqual([110, 106]);
  });
});
