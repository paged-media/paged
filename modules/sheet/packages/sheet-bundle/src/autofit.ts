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

// AutoFit (sheet ADR 544): a column as wide as the widest text it shows, a
// row as high as its tallest. The engine says which texts count and in which
// font; the host's own text engine, the one that draws them, measures.

import type { BundleHost, TextMetrics } from "@paged-media/plugin-api";

import type { SheetEngine } from "./engine";
import type { FitRun, FitText, FitTrack } from "./engine-sheets";
import { maxOf, minOf } from "./lists";
import { measure } from "./page-reads";
import type { SessionResult } from "./session-state";

export type FitAxis = "col" | "row";

export interface AutoFit {
  /** Fit the columns or rows `first..=last` of the active sheet, one undo
   *  step; absent: those of the selection. */
  autoFit(axis: FitAxis, first?: number, last?: number): Promise<SessionResult>;
  /** Give the columns or rows `first..=last` of the active sheet a size in
   *  points, as dragging a heading's edge does. */
  sizeTracks(
    axis: FitAxis,
    first: number,
    last: number,
    pt: number,
  ): SessionResult;
}

/** A text in one font, measured. */
interface Box {
  width: number;
  height: number;
}

type Measure = (runs: readonly FitRun[]) => Promise<TextMetrics[]>;

/** What stands over and under the lines of a row, in points. */
const ROW_PAD_PT = 1.5;
/** A column is a whole number of these wide. */
const PX_PT = 0.75;
/** The widest digit of the font most workbooks start with, in pixels. */
const DIGIT_PX = 7;
/** Row heights are kept in quarter points. */
const quarter = (pt: number) => Math.ceil(pt * 4 - 0.01) / 4;

const styleOf = (r: FitRun) =>
  r.bold ? (r.italic ? "Bold Italic" : "Bold") : r.italic ? "Italic" : null;

/** Measures with the document's fonts. What is asked for at the same time is
 *  measured together, one call for each font. */
function measureWith(host: BundleHost): Measure {
  let asked: FitRun[] = [];
  let answer: Promise<TextMetrics[]> | null = null;
  const together = async () => {
    await null;
    const runs = asked;
    asked = [];
    answer = null;
    const sizes = await measure(
      host,
      runs.map((r) => ({
        family: r.fontName,
        style: styleOf(r),
        sizePt: r.fontSizePt,
        text: r.text,
      })),
    );
    return runs.map((r, i) => sizes[i] ?? roughly(r));
  };
  return async (runs) => {
    const from = asked.length;
    asked.push(...runs);
    answer ??= together();
    return (await answer).slice(from, from + runs.length);
  };
}

/** A text no font could be measured for. */
const roughly = (r: FitRun): TextMetrics => ({
  advance: r.text.length * r.fontSizePt * 0.55,
  ascender: r.fontSizePt * 0.95,
  descender: r.fontSizePt * -0.25,
});

/** The pieces a line may break between, each with the space after it. */
const wordsOf = (text: string) => text.match(/\S+\s*|\s+/g) ?? [text];

/** How many lines `widths` take in a column `room` wide. */
export function linesOf(widths: readonly number[], room: number): number {
  let lines = 1;
  let at = 0;
  for (const w of widths) {
    // A word wider than the column breaks inside.
    if (at > 0 && at + w > room) {
      lines += 1;
      at = 0;
    }
    at += w;
    if (at > room && room > 0) {
      lines += Math.floor(at / room);
      at %= room;
    }
  }
  return lines;
}

/** The box `line` stands in once turned as `textRotation` says. */
export function turned(line: Box, rotation: number | undefined): Box {
  if (!rotation) return line;
  const angle = ((rotation > 90 ? rotation - 90 : rotation) * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  return {
    width: line.width * cos + line.height * sin,
    height: line.width * sin + line.height * cos,
  };
}

/** What a text takes, its indent included. */
async function boxOf(t: FitText, size: Measure): Promise<Box> {
  const runs = t.runs && t.runs.length > 0 ? t.runs : [t];
  // Letters under each other.
  if (t.rotation === 255) {
    const letters = [...t.text].map((text) => ({ ...t, text }));
    const sizes = await size(letters);
    return {
      width: Math.max(0, ...sizes.map((m) => m.advance)) + t.indentPt,
      height: sizes.reduce((sum, m) => sum + m.ascender - m.descender, 0),
    };
  }
  if (t.wrapPt !== undefined) {
    const room = t.wrapPt - t.indentPt;
    const boxes = await Promise.all(
      paragraphsOf(runs).map(async (paragraph): Promise<Box> => {
        const words = paragraph.flatMap((r) =>
          wordsOf(r.text).map((text) => ({ ...r, text })),
        );
        const sizes = await size(words);
        const widths = sizes.map((m) => m.advance);
        const line = Math.max(...sizes.map((m) => m.ascender - m.descender));
        return {
          width: Math.max(...widths),
          height: line * linesOf(widths, room),
        };
      }),
    );
    return {
      width: Math.max(...boxes.map((b) => b.width)) + t.indentPt,
      height: boxes.reduce((sum, b) => sum + b.height, 0),
    };
  }
  const sizes = await size(runs);
  const line = {
    width: sizes.reduce((sum, m) => sum + m.advance, 0) + t.indentPt,
    height: Math.max(...sizes.map((m) => m.ascender - m.descender)),
  };
  return turned(line, t.rotation);
}

/** The runs between a text's own line breaks. */
function paragraphsOf(runs: readonly FitRun[]): FitRun[][] {
  const out: FitRun[][] = [[]];
  for (const r of runs)
    r.text.split(/\r\n|\r|\n/).forEach((text, i) => {
      if (i > 0) out.push([]);
      out.at(-1)!.push({ ...r, text });
    });
  return out;
}

/** What every track must be to show its texts: the widest or the highest. */
async function sizesOf(
  tracks: readonly FitTrack[],
  axis: FitAxis,
  size: Measure,
): Promise<Map<number, number>> {
  // All asked for at once, so that each font is asked once.
  const sizes = await Promise.all(
    tracks.map(async (track): Promise<[number, number]> => {
      const boxes = await Promise.all(
        track.texts.map((text) => boxOf(text, size)),
      );
      const along = boxes.map((b) => (axis === "col" ? b.width : b.height));
      return [track.index, Math.max(0, ...along)];
    }),
  );
  return new Map(sizes);
}

export interface AutoFitDeps {
  host: BundleHost;
  /** The workbook and its sheet; null without one. */
  on(): { engine: SheetEngine; sheet: number } | null;
  /** The tracks of the selection. */
  selected(axis: FitAxis): { first: number; last: number } | null;
  /** Give each track its size, as one undo step (null: the default). */
  resize(
    axis: FitAxis,
    first: number,
    last: number,
    size: number | ((track: number) => number | null),
  ): SessionResult;
}

export function autoFit(deps: AutoFitDeps): AutoFit {
  const size = measureWith(deps.host);
  return {
    sizeTracks(axis, first, last, pt) {
      const on = deps.on();
      if (!on) return { ok: false, message: "no workbook open" };
      const px = Math.max(1, Math.round(pt / PX_PT));
      const to =
        axis === "row"
          ? Math.round(pt * 4) / 4
          : (on.engine.colWidthOfPt?.(px * PX_PT) ?? px / DIGIT_PX);
      return deps.resize(axis, first, last, to);
    },

    async autoFit(axis, first, last) {
      const on = deps.on();
      const span =
        first === undefined
          ? deps.selected(axis)
          : { first, last: last ?? first };
      if (!on || !span) return { ok: false, message: "no cells to fit" };
      const { engine, sheet } = on;
      const texts = axis === "col" ? engine.columnTexts : engine.rowTexts;
      if (!texts || !engine.fitColWidth)
        return { ok: false, message: "the engine cannot fit" };
      const tracks = texts(sheet, span.first, span.last);
      const sizes = await sizesOf(tracks, axis, size);
      // Measured while the workbook or the sheet went: nothing to fit.
      const now = deps.on();
      if (now?.engine !== engine || now.sheet !== sheet)
        return { ok: false, message: "the workbook changed" };
      // A column without text keeps its width, a row without any has the
      // default height: Excel's rule.
      const layout = engine.getLayout?.(sheet);
      const had = new Map(
        axis === "col" ? layout?.colWidths : layout?.rowHeights,
      );
      const changed = [...sizes.keys()];
      if (axis === "row")
        for (const row of had.keys())
          if (row >= span.first && row <= span.last) changed.push(row);
      if (changed.length === 0) return { ok: true };
      return deps.resize(axis, minOf(changed), maxOf(changed), (track) => {
        const pt = sizes.get(track);
        if (axis === "row")
          return pt === undefined ? null : quarter(pt + ROW_PAD_PT);
        return pt === undefined
          ? (had.get(track) ?? null)
          : engine.fitColWidth!(pt);
      });
    },
  };
}
