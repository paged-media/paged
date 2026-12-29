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

// Pure helpers of the canvas's pointer path: handle boxes and scale
// anchors, the click run and text granularity, and the lookups a press
// makes on the page layout and on the DOM target under it.

import type {
  CanvasClient,
  ElementGeometryItem,
  ElementId,
  GestureAnchor,
  PageId,
  ResizeHandle,
  TextCellAddr,
} from "@paged-media/client";

import { snapBypassHeld } from "@paged-media/shell";

import type { PageRect } from "../layout";
import type { Affine, HandleScale, Pt } from "./types";

export function scaleAnchor(s: HandleScale): GestureAnchor {
  return {
    pageId: s.pageId,
    pointInPage: s.grabbed,
    pivotInPage: s.alt ? s.centre : s.opposite,
  };
}

export const OPPOSITE_HANDLE: Record<ResizeHandle, ResizeHandle> = {
  north: "south",
  south: "north",
  east: "west",
  west: "east",
  northEast: "southWest",
  southWest: "northEast",
  northWest: "southEast",
  southEast: "northWest",
};

/** Where the handles sit on a box, page space — where the resize-handles
 *  overlay draws them. */
export interface HandleBox {
  at(name: ResizeHandle): Pt;
  centre: Pt;
}

function handleBox(
  bounds: readonly number[],
  m: Affine | null | undefined,
): HandleBox {
  const [top, left, bottom, right] = bounds;
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const local: Record<ResizeHandle, Pt> = {
    northWest: [left, top],
    north: [cx, top],
    northEast: [right, top],
    east: [right, cy],
    southEast: [right, bottom],
    south: [cx, bottom],
    southWest: [left, bottom],
    west: [left, cy],
  };
  const map = ([x, y]: Pt): Pt =>
    m ? [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] : [x, y];
  return { at: (name) => map(local[name]), centre: map([cx, cy]) };
}

/** A single item's oriented box. */
export function itemHandleBox(g: ElementGeometryItem): HandleBox {
  return handleBox(g.bounds, g.itemTransform);
}

/** The union box of a multi-selection's items on one page. */
export function unionHandleBox(
  items: readonly ElementGeometryItem[],
): HandleBox | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const g of items) {
    const box = itemHandleBox(g);
    for (const name of [
      "northWest",
      "northEast",
      "southEast",
      "southWest",
    ] as const) {
      const [x, y] = box.at(name);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (!Number.isFinite(minX)) return null;
  return handleBox([minY, minX, maxY, maxX], null);
}

/** How far a press travels before it is a drag and no click, screen px. */
export const CLICK_DRAG_THRESHOLD_PX = 4;

const MULTI_CLICK_MS = 500;
const MULTI_CLICK_SLOP_PX = 4;

/** Advance the consecutive-click counter for SEL-05 granularity. A
 *  click within `MULTI_CLICK_MS` of, and `MULTI_CLICK_SLOP_PX` from,
 *  the previous one bumps the count (capped at 3 — triple-click is the
 *  coarsest granularity); otherwise it restarts at 1. Mutates and
 *  returns the new count. */
export function bumpClickRun(
  run: { t: number; x: number; y: number; count: number },
  x: number,
  y: number,
  now: number,
): number {
  const near =
    Math.abs(x - run.x) <= MULTI_CLICK_SLOP_PX &&
    Math.abs(y - run.y) <= MULTI_CLICK_SLOP_PX;
  const inTime = now - run.t <= MULTI_CLICK_MS;
  run.count = near && inTime ? Math.min(3, run.count + 1) : 1;
  run.t = now;
  run.x = x;
  run.y = y;
  return run.count;
}

/**
 * W2.11 / SEL-05 — set a word (double-click) or paragraph (triple-click)
 * range selection on a story.
 *
 * Aftercare-A: protocol v31 added `requestWordBounds`, so double-click
 * selects the real UAX-29 WORD containing the offset (story-local byte
 * `[start, end)`); a double-click on a whitespace run selects that whole
 * whitespace run (the engine's segmentation contract).
 *
 * W2.9: protocol v35 added `requestParagraphBounds`, so triple-click now
 * selects the whole PARAGRAPH containing the offset — spanning every
 * wrapped line — instead of just the visual line. The span is story-local
 * bytes `[start, end)` (the inter-paragraph `\n` is the boundary and is
 * excluded), so typing replaces the paragraph. The `cell` qualifier (v35)
 * flows through so a triple-click inside a table cell selects THAT cell's
 * paragraph. If the engine can't resolve a paragraph (e.g. an unbuilt
 * story) we fall back to the line extent so triple-click still yields a
 * non-empty range. Every branch resolves a non-empty range, which is what
 * callers depend on (replace-on-type works).
 */
export async function applyTextGranularity(
  client: CanvasClient,
  storyId: string,
  offset: number,
  clickCount: number,
  setContentSelection: (
    s: {
      storyId: string;
      start: number;
      end: number;
      cell?: TextCellAddr | null;
      affinity?: boolean;
    } | null,
  ) => void,
  cell: TextCellAddr | null = null,
): Promise<void> {
  try {
    if (clickCount >= 3) {
      // Triple-click → paragraph granularity (v35 paragraph-bounds wire).
      const para = await client.paragraphBounds(storyId, offset, cell);
      if (para) {
        setContentSelection({
          storyId,
          start: para.start,
          end: para.end,
          cell,
          affinity: false,
        });
        return;
      }
      // Fallback: paragraph unresolved → line extent (still non-empty).
      const bounds = await client.lineBounds(storyId, offset, cell);
      if (!bounds) return;
      setContentSelection({
        storyId,
        start: bounds.lineStart,
        end: bounds.lineEnd,
        cell,
        affinity: false,
      });
      return;
    }
    // Double-click → word granularity (UAX-29 segmentation).
    const word = await client.wordBounds(storyId, offset, cell);
    if (!word) return;
    setContentSelection({
      storyId,
      start: word.start,
      end: word.end,
      cell,
      affinity: false,
    });
  } catch {
    /* worker reload / disconnect — leave the selection put */
  }
}

// Pure helpers of the pointer path (module scope: the component reads
// them before their place in its body, ADR 229).

/** Begin a gesture. A click holds one in the engine until its answer is here,
 *  so a press right after it is refused. The answers come in order: with this
 *  one the click's gesture has been let go, and asking again gets through. */
export const beginWhenFree = <T>(begin: () => Promise<T>): Promise<T> =>
  begin().catch((err: unknown) => {
    if (!refusedAs(err, "alreadyActive")) throw err;
    return begin();
  });

/** The same for a press in one call, whose answer carries the refusal beside
 *  the selection it has made. */
export async function pressWhenFree<
  T extends { refused?: { kind: string } | null; selectionChanged: boolean },
>(begin: () => Promise<T>): Promise<T> {
  const first = await begin();
  if (first.refused?.kind !== "alreadyActive") return first;
  const again = await begin();
  return first.selectionChanged ? { ...again, selectionChanged: true } : again;
}

/** Did the engine refuse a gesture's begin for this reason? */
const refusedAs = (err: unknown, kind: string): boolean =>
  err instanceof Error &&
  (err.cause as { kind?: unknown } | undefined)?.kind === kind;

/** Was a gesture's begin refused because an item is locked? */
export const refusedAsLocked = (err: unknown): boolean =>
  refusedAs(err, "locked");

/** A primary press with Control on macOS is the system's right-click: the
 *  context menu opens, and it is no press of the tool in hand. */
export const isContextClick = (e: {
  button: number;
  ctrlKey: boolean;
}): boolean => e.button === 0 && e.ctrlKey && !snapBypassHeld({ ctrl: true });

/** A refused gesture begin, as a fixed diagnostic (the trace records no
 *  free text, `UXI-OBS-002`). */
export function gestureFailureReason(err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  if (message.startsWith("canvas worker failed")) return "worker-failed";
  if (message.startsWith("beginGesture failed")) return "begin refused";
  return "begin failed";
}

/** The largest pointer travel of a press so far, CSS px (click vs drag):
 *  kept on the press's record, which the canvas's handlers share. */
export function growDelta(
  t: { startPointer: [number, number]; maxDelta: number },
  x: number,
  y: number,
): void {
  const d = Math.hypot(x - t.startPointer[0], y - t.startPointer[1]);
  if (d > t.maxDelta) t.maxDelta = d;
}

/** The cursor an element under the pointer shows (a handle's), or null
 *  when it sets none of its own. */
export function cursorOfElement(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const css = getComputedStyle(target).cursor;
  return css && css !== "auto" && css !== "default" ? css : null;
}

/** D-01 (editor ADR 1201): a marquee drawn left to right takes what it
 *  wholly contains, right to left what it touches. */
export function marqueeMode(
  fromX: number,
  toX: number,
): "contain" | "intersect" {
  return toX >= fromX ? "contain" : "intersect";
}

/** The first selected element whose ORIENTED box (its bounds through its
 *  item transform) holds the pointer, with the page it was hit on
 *  (`UXI-TRN-005`, IC7): the pointer is taken back into the item's own
 *  space and tested against its bounds, so the empty corners of a turned
 *  item's axis-aligned box are not its body. A side thinner than the
 *  engine's reach takes the pointer that far beside it, as the engine's hit
 *  test does (engine ADR 1518). `pointerOn` gives the pointer in a page's
 *  local space, `scale` is the camera's. */
export function findSelectedElementUnderPointer(
  selection: ReadonlyArray<ElementId>,
  geometry: ReadonlyArray<ElementGeometryItem>,
  pointerOn: (pageId: PageId) => [number, number] | null,
  scale: number,
): { id: ElementId; pageId: PageId } | null {
  const inSel = new Set(selection.map((e) => `${e.kind}:${e.id}`));
  for (const g of geometry) {
    if (!g.pageId) continue;
    if (!inSel.has(`${g.id.kind}:${g.id.id}`)) continue;
    const pageLocal = pointerOn(g.pageId);
    if (!pageLocal) continue;
    const local = invertAffinePoint(g.itemTransform, pageLocal);
    if (!local) continue;
    const [top, left, bottom, right] = g.bounds;
    const [a, b, c, d] = g.itemTransform ?? [1, 0, 0, 1];
    const x = Math.abs(local[0] - (left + right) / 2);
    const y = Math.abs(local[1] - (top + bottom) / 2);
    if (
      x <= reachOf(Math.abs(right - left) / 2, Math.hypot(a, b), scale) &&
      y <= reachOf(Math.abs(bottom - top) / 2, Math.hypot(c, d), scale)
    ) {
      return { id: g.id, pageId: g.pageId };
    }
  }
  return null;
}

/** Screen px beside a thin item that still take it (the engine's
 *  `hit_reach`). */
const REACH_PX = 4;

/** How far from its middle an item takes the pointer along an axis of its
 *  own: half its side and half a point for the edge itself, and never less
 *  than the reach. `stretch` is what its transform makes of a point there. */
const reachOf = (half: number, stretch: number, scale: number): number =>
  Math.max(half + 0.5, REACH_PX / ((scale > 0 ? scale : 1) * (stretch || 1)));

/** `p` taken back through the affine `m` (null for a singular one). */
function invertAffinePoint(
  m: [number, number, number, number, number, number] | null | undefined,
  p: [number, number],
): [number, number] | null {
  if (!m) return p;
  const [a, b, c, d, tx, ty] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return null;
  const x = p[0] - tx;
  const y = p[1] - ty;
  return [(d * x - c * y) / det, (-b * x + a * y) / det];
}

/** Phase C/D — read the `data-handle` attribute from a pointer
 * event target. Returns the matching `ResizeHandle`, `"rotate"`
 * for the Phase D rotation handle, or `null`. The Overlay tags
 * both the visible handle and a larger hit-area rect with the same
 * attribute, so a pointerdown anywhere in the grab zone fires
 * this branch. */
export function readHandleAttr(
  target: EventTarget | null,
): ResizeHandle | "rotate" | null {
  if (!(target instanceof Element)) return null;
  const v = target.getAttribute("data-handle");
  if (!v) return null;
  if (
    v === "north" ||
    v === "south" ||
    v === "east" ||
    v === "west" ||
    v === "northEast" ||
    v === "northWest" ||
    v === "southEast" ||
    v === "southWest" ||
    v === "rotate"
  ) {
    return v;
  }
  return null;
}

/** The page a handle's box is drawn in (`data-handle-page`, on the
 * handle's group). */
export function readHandlePage(target: EventTarget | null): PageId | null {
  if (!(target instanceof Element)) return null;
  return (
    target.closest("[data-handle-page]")?.getAttribute("data-handle-page") ??
    null
  );
}

export function findContainingPage(
  rects: ReadonlyArray<PageRect>,
  ids: ReadonlyArray<PageId>,
  docX: number,
  docY: number,
): [PageId, PageRect] | null {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (docX >= r.x && docX <= r.x + r.w && docY >= r.y && docY <= r.y + r.h) {
      return [ids[i], r];
    }
  }
  return null;
}

/** A document point in the space of the page a lookup found. */
export const pointOn = (
  [pageId, r]: readonly [PageId, PageRect],
  docX: number,
  docY: number,
) => ({ pageId, pagePoint: [docX - r.x, docY - r.y] as [number, number] });

/** Off every page. */
export const NO_PAGE = { pageId: null, pagePoint: null };
