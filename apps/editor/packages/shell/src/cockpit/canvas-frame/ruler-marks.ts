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

// The ruler's labelled marks (UX audit F-31, ADR 263). InDesign thins
// its ruler numbers as you zoom out so they never run into each other:
// the labelled step grows until the widest number in view, plus a gap,
// fits between two marks. The steps are round in the unit the ruler
// counts in (ADR 263, amendment 2): 1-2-5 (1, 2, 5, 10, 20, 50, …) for
// points, pixels and centimetres, 25 in place of 20 for millimetres,
// halves down to eighths of an inch, and for picas the points and dozens
// they are made of.
//
// A ruler may restart: the vertical one counts from the top of every
// spread in view, so it is drawn as runs, one per spread, that share one
// step.

import type { LengthUnit } from "@paged-media/ui";

/** Width of one character of a ruler label, px: the labels are 10 px
 *  tabular figures, whose advance is 0.6 em. */
export const RULER_CHAR_PX = 6;
/** The label's inset from its mark, px. */
export const RULER_LABEL_INSET = 3;
/** The least free space between one label's end and the next mark, px. */
export const RULER_LABEL_GAP = 12;
/** The least distance between two labelled marks, px, whatever the
 *  labels: a ruler reads best with marks no closer than this. */
export const RULER_MIN_SPACING = 48;

/** What a ruler counts in: a length unit, or null for a unit of its own
 *  (an edit context's), counted in whole round numbers. */
export type RulerUnit = LengthUnit | null;

/** The text a mark is labelled with. A real minus sign keeps a
 *  negative label as wide as it reads; a part of a pica is its points
 *  ("1p6"), any other part a decimal with the reader's own mark. */
export function rulerLabel(
  value: number,
  unit: RulerUnit = null,
  decimal: "." | "," = ".",
): string {
  const abs = Math.abs(value);
  let text: string;
  if (unit === "pc" && Math.abs(abs - Math.round(abs)) > 1e-6) {
    const points = Math.round(abs * 12 * 100) / 100;
    text = `${Math.floor(points / 12)}p${Math.round((points % 12) * 100) / 100}`;
  } else {
    text = String(Math.round(abs * 1e6) / 1e6).replace(".", decimal);
  }
  return value < 0 ? `−${text}` : text;
}

/** Width in px of a label as drawn. */
export function rulerLabelWidth(value: number, unit: RulerUnit = null): number {
  return rulerLabel(value, unit).length * RULER_CHAR_PX;
}

/** One distance between labelled marks, and into how many round parts its
 *  minor ticks may divide it, finest first. */
interface RulerStep {
  step: number;
  parts: readonly number[];
  /** In the detail zoom tier. */
  fine: readonly number[];
}

const FIFTHS = [5];
const QUARTERS = [4];
const EIGHTHS = [8, 4, 2];

/** 1-2-5 from `first` upward, as long as the caller needs. */
function* decimalSteps(first: number): Generator<RulerStep> {
  for (let decade = first; ; decade *= 10) {
    yield { step: decade, parts: FIFTHS, fine: [10] };
    yield { step: 2 * decade, parts: QUARTERS, fine: QUARTERS };
    yield { step: 5 * decade, parts: FIFTHS, fine: FIFTHS };
  }
}

/** Millimetres count in quarters of a hundred: 1, 2, 5, 10, 25, 50, 100,
 *  250, … */
function* millimetreSteps(): Generator<RulerStep> {
  yield { step: 1, parts: FIFTHS, fine: [10] };
  yield { step: 2, parts: QUARTERS, fine: QUARTERS };
  yield { step: 5, parts: FIFTHS, fine: FIFTHS };
  for (let decade = 10; ; decade *= 10) {
    yield { step: decade, parts: FIFTHS, fine: [10] };
    yield { step: 2.5 * decade, parts: FIFTHS, fine: FIFTHS };
    yield { step: 5 * decade, parts: FIFTHS, fine: FIFTHS };
  }
}

/** An inch halves: eighths, quarters and halves of it, then 1-2-5. */
function* inchSteps(): Generator<RulerStep> {
  yield { step: 1 / 8, parts: [2], fine: [4, 2] };
  yield { step: 1 / 4, parts: [4, 2], fine: EIGHTHS };
  yield { step: 1 / 2, parts: [4, 2], fine: EIGHTHS };
  yield { step: 1, parts: EIGHTHS, fine: [16, 8, 4, 2] };
  yield { step: 2, parts: EIGHTHS, fine: [16, 8, 4, 2] };
  yield { step: 5, parts: [10, 5], fine: [10, 5] };
  yield* decimalSteps(10);
}

/** A pica is twelve points, and picas are counted in dozens. */
function* picaSteps(): Generator<RulerStep> {
  yield { step: 1 / 4, parts: [3], fine: [3] };
  yield { step: 1 / 2, parts: [6, 2], fine: [6, 2] };
  yield { step: 1, parts: [4, 2], fine: [12, 4, 2] };
  yield { step: 3, parts: [3], fine: [12, 6, 3] };
  yield { step: 6, parts: [6, 2], fine: [12, 6, 2] };
  for (let dozens = 12; ; dozens *= 10) {
    yield { step: dozens, parts: [12, 4, 2], fine: [12, 4, 2] };
    yield { step: 2.5 * dozens, parts: [10, 5], fine: [10, 5] };
    yield { step: 5 * dozens, parts: [10, 5], fine: [10, 5] };
  }
}

function stepsOf(unit: RulerUnit): Generator<RulerStep> {
  if (unit === "in") return inchSteps();
  if (unit === "pc") return picaSteps();
  if (unit === "mm") return millimetreSteps();
  // A centimetre is long enough on screen for tenths of it.
  return decimalSteps(unit === "cm" ? 0.1 : 1);
}

function fittingStep(
  scale: number,
  start: number,
  end: number,
  unit: RulerUnit,
): RulerStep {
  const one = { step: 1, parts: FIFTHS, fine: [10] };
  if (!(scale > 0) || !Number.isFinite(scale)) return one;
  for (const s of stepsOf(unit)) {
    const lo = Math.floor(start / s.step) * s.step;
    const hi = Math.ceil(end / s.step) * s.step;
    const widest = Math.max(
      rulerLabelWidth(lo, unit),
      rulerLabelWidth(hi, unit),
      // A part is written longer than the round number beside it.
      s.step < 1 ? rulerLabelWidth(lo + s.step, unit) : 0,
    );
    const need = Math.max(
      RULER_MIN_SPACING,
      RULER_LABEL_INSET + widest + RULER_LABEL_GAP,
    );
    if (s.step * scale >= need || s.step > 1e9) return s;
  }
  return one;
}

/**
 * The step between labelled marks at `scale` (px per unit), for a ruler
 * showing coordinates `[start, end]`: the smallest round step of `unit`
 * whose marks leave room for the widest label in view plus a gap.
 */
export function rulerStep(
  scale: number,
  start: number,
  end: number,
  unit: RulerUnit = null,
): number {
  return fittingStep(scale, start, end, unit).step;
}

/** A stretch of a ruler that counts from one zero, px along the ruler. */
export interface RulerRun {
  /** Where it counts from (before `from` when the zero is out of view). */
  zero: number;
  from: number;
  to: number;
}

/** The round step that fits every run of a ruler. */
function stepOfRuns(
  scale: number,
  runs: readonly RulerRun[],
  unit: RulerUnit,
): RulerStep {
  return fittingStep(
    scale,
    Math.min(...runs.map((r) => (r.from - r.zero) / scale)),
    Math.max(...runs.map((r) => (r.to - r.zero) / scale)),
    unit,
  );
}

export interface RulerMark {
  /** Position along the ruler, px from its start. */
  px: number;
  /** What the mark stands for, in the ruler's unit. */
  value: number;
  /** The label, or null when it would be cut by the ruler's start or run
   *  into the next run's zero. */
  label: string | null;
  /** Which run it belongs to. */
  run: number;
}

/**
 * The labelled marks of a ruler drawn as `runs`, at `scale` px per unit. A
 * mark whose label would start before the ruler (a number half scrolled
 * out of view, which read "300" for −300) keeps its tick but not its
 * label, and so does the last one before a run restarts when its label
 * has no room.
 */
export function rulerRunMarks(
  scale: number,
  runs: readonly RulerRun[],
  unit: RulerUnit = null,
  decimal: "." | "," = ".",
): RulerMark[] {
  if (!(scale > 0) || runs.length === 0) return [];
  const { step } = stepOfRuns(scale, runs, unit);
  const marks: RulerMark[] = [];
  runs.forEach((run, index) => {
    const start = (run.from - run.zero) / scale / step;
    // The first run begins at the ruler's start, under a mark cut by it.
    const first = index === 0 ? Math.floor(start) : Math.ceil(start - 1e-9);
    for (let k = first; ; k++) {
      const value = Object.is(k, -0) ? 0 : k * step;
      const px = value * scale + run.zero;
      if (px >= run.to) break;
      const end = px + RULER_LABEL_INSET + rulerLabelWidth(value, unit);
      const room = index === runs.length - 1 || end < run.to;
      marks.push({
        px,
        value,
        label:
          px + RULER_LABEL_INSET >= 0 && room
            ? rulerLabel(value, unit, decimal)
            : null,
        run: index,
      });
    }
  });
  return marks;
}

/**
 * The labelled marks of a ruler `length` px long that counts from one
 * zero, `translate` px in, at `scale` px per unit.
 */
export function rulerMarks(
  scale: number,
  translate: number,
  length: number,
  unit: RulerUnit = null,
): RulerMark[] {
  if (!(length > 0)) return [];
  return rulerRunMarks(scale, [{ zero: translate, from: 0, to: length }], unit);
}

/** The least distance between two minor ticks, px. */
export const RULER_MINOR_MIN_SPACING = 4;

/** The finest round parts of a step that leave the ticks apart, or null. */
function minorParts(s: RulerStep, scale: number, fine: boolean): number | null {
  const parts = (fine ? s.fine : s.parts).find(
    (n) => (s.step / n) * scale >= RULER_MINOR_MIN_SPACING,
  );
  return parts ?? null;
}

/**
 * The minor ticks between the labelled marks of a ruler drawn as `runs`:
 * round parts of the step (a fifth of a step of 1 or 5, a quarter of a
 * step of 2, eighths of an inch, the points of a pica), finer with `fine`
 * (editor ADR "Page lenses and semantic zoom": the detail tier's precision
 * aid); none when they would be closer than `RULER_MINOR_MIN_SPACING`.
 * Positions in px from the ruler's start, the labelled marks' own
 * positions left out.
 */
export function rulerRunTicks(
  scale: number,
  runs: readonly RulerRun[],
  fine = true,
  unit: RulerUnit = null,
): number[] {
  if (!(scale > 0) || runs.length === 0) return [];
  const s = stepOfRuns(scale, runs, unit);
  const parts = minorParts(s, scale, fine);
  if (parts === null) return [];
  const minor = s.step / parts;
  const out: number[] = [];
  for (const run of runs) {
    const first = Math.floor((run.from - run.zero) / scale / s.step) * parts;
    for (let k = first; ; k++) {
      const px = k * minor * scale + run.zero;
      if (px >= run.to) break;
      if (k % parts !== 0 && px >= run.from) out.push(px);
    }
  }
  return out;
}

/** The minor ticks of a ruler that counts from one zero (`rulerMarks`). */
export function rulerMinorTicks(
  scale: number,
  translate: number,
  length: number,
  fine = true,
  unit: RulerUnit = null,
): number[] {
  if (!(length > 0)) return [];
  return rulerRunTicks(
    scale,
    [{ zero: translate, from: 0, to: length }],
    fine,
    unit,
  );
}

/** The coarsest a guide dragged out of a ruler lands, in the unit: whole
 *  points, pixels and millimetres, a sixteenth of an inch. */
const GUIDE_STEP: Record<LengthUnit, number> = {
  pt: 1,
  px: 1,
  mm: 1,
  cm: 0.1,
  in: 1 / 16,
  pc: 1 / 12,
};

/** The distance between the places a guide may land on, in `unit`: the
 *  ruler's own ticks, where they are finer than `GUIDE_STEP`. */
export function rulerGuideStep(
  scale: number,
  runs: readonly RulerRun[],
  fine: boolean,
  unit: LengthUnit,
): number {
  const s = stepOfRuns(scale, runs, unit);
  const parts = minorParts(s, scale, fine);
  return Math.min(GUIDE_STEP[unit], s.step / (parts ?? 1));
}
