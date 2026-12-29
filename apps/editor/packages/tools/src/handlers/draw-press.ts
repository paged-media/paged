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

// One press of a tool that pulls something out between two points: the
// Rectangle, Ellipse, Polygon and Line tools and the Type tool's frame
// (editor ADR 1260, DR-01 to DR-04, `UXI-SNP-001`).
//
// Both points snap as the Pen's do, through the engine. The shape is drawn
// at every pointer sample without waiting for the engine: a side that has
// snapped stays where it snapped while the pointer is within reach of it,
// and the engine's next answer corrects the rest. The release waits for the
// answer, so what is made lies exactly on the guide.
//
// Space carries the shape along with the pointer, its size kept, until it is
// let go (DR-04). The size is shown beside the pointer in the document's
// unit. A drawing tool may start on the pasteboard: what it makes belongs to
// the nearest page's spread.

import type { SnapPointResult } from "@paged-media/plugin-api";
import {
  documentUnitStore,
  scopeOf,
  type CanvasPointerEvent,
  type PagedEditor,
  type ToolPreviewShape,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";
import { formatLength } from "@paged-media/ui";
import type { Vec2 } from "@paged-media/vector-geometry";

import { endForRatio, frameRatio } from "./frame-options";
import { engineSnapPoint, snappingOn } from "./snapper";
import {
  beginPageDrag,
  CLICK_DRAG_THRESHOLD_PX,
  drawBoundsFor,
  endLocalFor,
  pxToPt,
  type Bounds,
  type PageDrag,
} from "./shared";

export const DRAW_READOUT = defineMessages("tools.drawReadout", {
  size: "W {w}  H {h}",
});

const READOUT_LAYER = "paged.tool.draw.readout";
/** Screen px from the pointer to the readout's text. */
const READOUT_OFFSET_PX = 16;

/** The two points of the press now, in the space of its page. */
export interface DrawSample {
  pageId: string;
  start: Vec2;
  end: Vec2;
  shift: boolean;
  alt: boolean;
}

/** The box a sample draws: Shift makes it square, Alt draws it from its
 *  centre. A frame tool's (`frame`) keeps the frame options' ratio, when one
 *  is set, in Shift's place. */
export function drawnBox(sample: DrawSample, frame: PagedEditor | null) {
  const start: [number, number] = [sample.start[0], sample.start[1]];
  const end: [number, number] = [sample.end[0], sample.end[1]];
  const ratio = frame ? frameRatio(frame.toolSettings) : null;
  return ratio
    ? drawBoundsFor(start, endForRatio(start, end, ratio), {
        shift: false,
        alt: sample.alt,
      })
    : drawBoundsFor(start, end, sample);
}

/** Width and height of a box. */
export const sizeOf = ([top, left, bottom, right]: Bounds) =>
  [right - left, bottom - top] as const;

export interface DrawPress {
  /** False when the press is not the primary button's. */
  down(e: CanvasPointerEvent): boolean;
  move(e: CanvasPointerEvent): void;
  /** What was drawn, both points snapped; null for a click. */
  up(e: CanvasPointerEvent): Promise<DrawSample | null>;
  /** Space, while the press is held. True when the key was taken. The event
   *  goes on: held past the release, the key is the Hand's (D-09). */
  key(e: KeyboardEvent): boolean;
  /** Is a press drawing (past the click distance)? */
  drawing(): boolean;
  repaint(): void;
  /** Take the drawing off the canvas and keep the press (a spring-load). */
  hide(): void;
  cancel(): void;
}

export interface DrawPressHost {
  paged(): PagedEditor | null;
  /** What the sample looks like. */
  shape(sample: DrawSample): ToolPreviewShape;
  /** Its width and height, for the readout. */
  size(sample: DrawSample): readonly [number, number];
}

/** Where a point snapped, for the samples until the next answer. */
interface Snapped {
  /** The point that was asked about. */
  asked: Vec2;
  answer: SnapPointResult | null;
}

interface Press {
  drag: PageDrag;
  start: Vec2;
  /** The pointer, unsnapped. */
  raw: Vec2;
  end: Vec2;
  shift: boolean;
  alt: boolean;
  drawing: boolean;
  /** The start's answer is in, and is used. */
  started: Promise<void>;
  snapped: Snapped | null;
  busy: boolean;
  waiting: CanvasPointerEvent | null;
  /** Space is held: the shape as it was, and where the pointer was. */
  carry: { from: Vec2; start: Vec2; end: Vec2 } | null;
}

const add = (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]];
const minus = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
const same = (a: Vec2, b: Vec2) => a[0] === b[0] && a[1] === b[1];

/** `raw` on the lines the last answer snapped to, on each axis while it is
 *  still within their reach. */
function held(raw: Vec2, snapped: Snapped | null): Vec2 {
  const answer = snapped?.answer;
  if (!answer?.snapped) return raw;
  const on = (axis: 0 | 1) =>
    answer.point[axis] !== snapped!.asked[axis] &&
    Math.abs(raw[axis] - answer.point[axis]) <= answer.tolerancePt
      ? answer.point[axis]
      : raw[axis];
  return [on(0), on(1)];
}

export function createDrawPress(host: DrawPressHost): DrawPress {
  let press: Press | null = null;

  const sampleOf = (p: Press): DrawSample => ({
    pageId: p.drag.pageId,
    start: p.start,
    end: p.end,
    shift: p.shift,
    alt: p.alt,
  });

  const ask = async (
    p: Press,
    point: Vec2,
    e: CanvasPointerEvent,
  ): Promise<SnapPointResult | null> => {
    const paged = host.paged();
    if (!paged || !snappingOn(scopeOf(paged), e.modifiers)) return null;
    return engineSnapPoint(paged.client.send.bind(paged.client), {
      pageId: p.drag.pageId,
      point: [point[0], point[1]],
      cameraScale: 1 / pxToPt(paged, 1),
      extraPoints: [],
    });
  };

  const clear = () => {
    const signals = host.paged()?.overlaySignals;
    signals?.setToolPreview(null);
    signals?.setSnapLines?.([]);
    signals?.removeOverlayLayer?.(READOUT_LAYER);
  };

  const paint = () => {
    const paged = host.paged();
    const p = press;
    if (!paged || !p?.drawing) return;
    const sample = sampleOf(p);
    const signals = paged.overlaySignals;
    signals.setToolPreview(host.shape(sample));
    const unit = paged.scope ? documentUnitStore(paged.scope).get() : "pt";
    const [w, h] = host.size(sample).map((v) => formatLength(v, unit));
    const off = pxToPt(paged, READOUT_OFFSET_PX);
    signals.setOverlayLayer?.(READOUT_LAYER, [
      {
        kind: "text",
        pageId: p.drag.pageId,
        x: p.raw[0] + off,
        y: p.raw[1] + off * 1.5,
        text: t(DRAW_READOUT.size, { w: w!, h: h! }),
        size: 11,
        background: true,
      },
    ]);
  };

  /** The end for the pointer where it is now: what is known of the snap at
   *  once, the engine's answer when it comes. */
  const place = (p: Press, e: CanvasPointerEvent) => {
    p.end = snappingOn(scopeOf(host.paged()), e.modifiers)
      ? held(p.raw, p.snapped)
      : p.raw;
    if (p.busy) {
      p.waiting = e;
      return;
    }
    p.busy = true;
    const asked = p.raw;
    void ask(p, asked, e).then((answer) => {
      p.busy = false;
      if (press !== p) return;
      p.snapped = { asked, answer };
      const next = p.waiting;
      p.waiting = null;
      if (p.carry) return;
      p.end = held(p.raw, p.snapped);
      if (same(p.raw, asked)) {
        p.end = answer?.point ?? asked;
        host.paged()?.overlaySignals.setSnapLines?.(answer?.lines ?? []);
      }
      paint();
      if (next) place(p, next);
    });
  };

  const dropCarry = () => {
    if (!press?.carry) return;
    press.carry = null;
    globalThis.removeEventListener("keyup", onKeyUp);
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === " ") dropCarry();
  };

  const cancel = () => {
    dropCarry();
    press = null;
    clear();
  };

  const track = (p: Press, e: CanvasPointerEvent) => {
    p.raw = endLocalFor(p.drag, e);
    p.shift = e.modifiers.shift;
    p.alt = e.modifiers.alt;
    if (!p.carry) return;
    const by = minus(p.raw, p.carry.from);
    p.start = add(p.carry.start, by);
    p.end = add(p.carry.end, by);
  };

  return {
    down(e) {
      cancel();
      const drag = beginPageDrag(e);
      if (!drag) return false;
      const at = drag.startLocal;
      const p: Press = {
        drag,
        start: at,
        raw: at,
        end: at,
        shift: e.modifiers.shift,
        alt: e.modifiers.alt,
        drawing: false,
        started: Promise.resolve(),
        snapped: null,
        busy: false,
        waiting: null,
        carry: null,
      };
      press = p;
      // A constrained drag starts where the pointer went down, but Shift
      // held at the press is about the shape: only the bypass and the
      // switch keep the start from snapping.
      p.started = ask(p, at, {
        ...e,
        modifiers: { ...e.modifiers, shift: false },
      }).then((answer) => {
        if (!answer?.snapped) return;
        const by = minus(answer.point, at);
        p.start = add(p.start, by);
        if (p.carry) p.carry.start = add(p.carry.start, by);
        if (press === p) paint();
      });
      return true;
    },
    move(e) {
      const p = press;
      if (!p) return;
      track(p, e);
      if (e.maxDelta > CLICK_DRAG_THRESHOLD_PX) p.drawing = true;
      if (!p.carry) place(p, e);
      paint();
    },
    async up(e) {
      const p = press;
      if (!p) return null;
      track(p, e);
      const carried = p.carry !== null;
      cancel();
      // Click versus drag is decided in SCREEN px (INV-6): at 25 % a
      // 3 px jitter spans 12 pt and must still be a click (GT-1).
      if (e.maxDelta <= CLICK_DRAG_THRESHOLD_PX) return null;
      await p.started;
      if (!carried) p.end = (await ask(p, p.raw, e))?.point ?? p.raw;
      return sampleOf(p);
    },
    key(e) {
      if (e.key !== " " || !press) return false;
      if (press.carry) return true;
      press.carry = { from: press.raw, start: press.start, end: press.end };
      host.paged()?.overlaySignals.setSnapLines?.([]);
      globalThis.addEventListener("keyup", onKeyUp);
      return true;
    },
    drawing: () => press?.drawing === true,
    repaint: paint,
    hide: clear,
    cancel,
  };
}
