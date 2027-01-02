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

// Fitting columns and rows to what is in them (sheet ADR 544), with a text
// engine whose letters are half as wide as they are high.

import { expect, test } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { autoFit, linesOf, turned, type FitAxis } from "../src/autofit";
import type { SheetEngine } from "../src/engine";
import type { FitText, FitTrack } from "../src/engine-sheets";

const text = (words: string, more: Partial<FitText> = {}): FitText => ({
  text: words,
  fontName: "Carlito",
  fontSizePt: 10,
  bold: false,
  italic: false,
  indentPt: 0,
  ...more,
});

const track = (index: number, ...texts: FitText[]): FitTrack => ({
  index,
  texts,
  more: false,
});

/** Lines are as high as the font is large: 8 over the line, 2 under. */
function bench(tracks: FitTrack[], had: [number, number][] = []) {
  const asked: string[] = [];
  const resized: {
    axis: FitAxis;
    first: number;
    last: number;
    sizes: (number | null)[];
  }[] = [];
  const host = {
    log: { debug() {} },
    text: {
      async measureStrings(
        family: string,
        style: string | null,
        strings: string[],
        size: number,
      ) {
        asked.push(`${family} ${style ?? "Regular"} ${size}`);
        return strings.map((s) => ({
          advance: (s.length * size) / 2,
          ascender: size * 0.8,
          descender: size * -0.2,
        }));
      },
    },
  } as unknown as BundleHost;
  const engine = {
    columnTexts: () => tracks,
    rowTexts: () => tracks,
    fitColWidth: (pt: number) => pt + 5,
    getLayout: () => ({ colWidths: had, rowHeights: had }),
  } as unknown as SheetEngine;
  let on: { engine: SheetEngine; sheet: number } | null = { engine, sheet: 0 };
  const fit = autoFit({
    host,
    on: () => on,
    selected: () => ({ first: 0, last: 9 }),
    resize(axis, first, last, size) {
      const of = typeof size === "function" ? size : () => size;
      const sizes = Array.from({ length: last - first + 1 }, (_, i) =>
        of(first + i),
      );
      resized.push({ axis, first, last, sizes });
      return { ok: true };
    },
  });
  return { fit, asked, resized, leave: () => (on = null) };
}

test("a column is as wide as its widest text, in the font each is set in", async () => {
  const { fit, asked, resized } = bench(
    [
      track(1, text("four"), text("four", { fontSizePt: 20, bold: true })),
      track(3, text("ab", { indentPt: 9 })),
    ],
    [[2, 33]],
  );
  expect(await fit.autoFit("col")).toEqual({ ok: true });
  // The column between has no text and keeps the width it had.
  expect(resized).toEqual([
    { axis: "col", first: 1, last: 3, sizes: [45, 33, 24] },
  ]);
  // Each font is asked once, however many texts it sets.
  expect(asked.sort()).toEqual(["Carlito Bold 20", "Carlito Regular 10"]);
});

test("a text in several fonts is as wide as its pieces together", async () => {
  const { fit, resized } = bench([
    track(
      0,
      text("abcd", { runs: [text("ab"), text("cd", { italic: true })] }),
    ),
  ]);
  await fit.autoFit("col", 0);
  expect(resized[0]!.sizes).toEqual([25]);
});

test("a row is as high as the lines its texts break into", async () => {
  const { fit, resized } = bench(
    [
      track(0, text("one line")),
      track(1, text("aaaa bbbb cccc", { wrapPt: 50 })),
      track(2, text("first\nsecond", { wrapPt: 500 })),
    ],
    [[4, 60]],
  );
  await fit.autoFit("row");
  // 10 points a line and 1.5 around them; a row without text that had a
  // height goes back to the default one, the one before it has it still.
  expect(resized).toEqual([
    { axis: "row", first: 0, last: 4, sizes: [11.5, 21.5, 21.5, null, null] },
  ]);
});

test("turned texts and letters under each other take the room they stand in", async () => {
  const { fit, resized } = bench([
    track(0, text("abcd", { rotation: 90 }), text("abc", { rotation: 255 })),
  ]);
  await fit.autoFit("row");
  // Upright 20 points, three letters 30.
  expect(resized[0]!.sizes).toEqual([31.5]);
  const box = turned({ width: 20, height: 10 }, 180);
  expect(box.width).toBeCloseTo(10);
  expect(box.height).toBeCloseTo(20);
});

test("a word wider than its column breaks inside", () => {
  expect(linesOf([30], 20)).toBe(2);
  expect(linesOf([10, 10, 10], 20)).toBe(2);
  expect(linesOf([], 20)).toBe(1);
});

test("nothing is fitted where there is nothing, or once the workbook went", async () => {
  const empty = bench([]);
  expect(await empty.fit.autoFit("col")).toEqual({ ok: true });
  expect(empty.resized).toEqual([]);
  const gone = bench([track(0, text("a"))]);
  const fitting = gone.fit.autoFit("col");
  gone.leave();
  expect(await fitting).toEqual({ ok: false, message: "the workbook changed" });
  expect(gone.resized).toEqual([]);
});

test("a heading dragged to a width gives whole pixels, at least one", () => {
  const { fit, resized } = bench([]);
  fit.sizeTracks("col", 0, 0, 52.6);
  fit.sizeTracks("row", 2, 3, 15.1);
  fit.sizeTracks("col", 0, 0, 0);
  // 70 pixels of 7 a digit; quarter points for a row.
  expect(resized.map((r) => r.sizes)).toEqual([[10], [15, 15], [1 / 7]]);
});
