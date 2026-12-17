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

// Where and how large a command insert lands: the default sizes, the
// target page and the bounds on it (fact 1, `./index.ts`).

import type { PagedEditor } from "@paged-media/shell";
import {
  currentPageIndex,
  editorRootOf,
  queryEditor,
  scopeOf,
} from "@paged-media/shell";
import type { PageId } from "@paged-media/client";
import { docToViewport, viewportToDoc } from "@paged-media/client";
import { layoutPages, type PageRect } from "../../ui/layout";

// ------------------------------------------------------- named sizes
//
// Default insert sizes in pt. A command insert has no drag to size
// from, so these are the deliberate defaults: the text frame is a
// 2:1 reading block, shapes are a square the eye reads as "an
// object, resize me", the line spans a comfortable grab length, and
// the table frame is wide enough that four rows × three columns
// render legible cells.

export const TEXT_FRAME_SIZE_PT: readonly [number, number] = [240, 120];
export const SHAPE_SIZE_PT: readonly [number, number] = [160, 160];
export const LINE_LENGTH_PT = 200;
export const TABLE_FRAME_SIZE_PT: readonly [number, number] = [320, 180];
export const TABLE_ROWS = 4;
/** Each new row's height (pt) — the engine's own height for a row it
 *  mints. A row the insert leaves unsized lays out 0 pt tall while its
 *  cells are empty, so a new table drew as one black bar of stacked
 *  strokes (ED-7). The renderer sizes a row as max(this, content), so a
 *  row still grows with what is typed into it. */
export const TABLE_ROW_HEIGHT_PT = 20;
export const TABLE_COLS = 3;
/** Place… fits the image within this fraction of the page (never
 *  upscaling past natural size — InDesign places at 100%). */
export const PLACE_IMAGE_MAX_PAGE_FRACTION = 0.8;

/** The page a command insert targets, in the `layoutPages` document-
 *  space convention. */
export interface PageTarget {
  pageId: PageId;
  /** Document-space page rect; inserts use PAGE-LOCAL coordinates,
   *  so only `w`/`h` participate in bounds math. */
  rect: PageRect;
}

/**
 * Resolve the CURRENT page — the placement anchor for every verb: the
 * shell's one current page (`currentPageIndex`, editor ADR "Navigation
 * history and one current page"), so an insert lands on the page the
 * control bar names. `null` only with no document.
 */
export function currentPageTarget(paged: PagedEditor): PageTarget | null {
  return pageTargetFor({
    handle: paged.document.handle,
    camera: paged.camera.camera,
    viewportSize: paged.camera.viewportSize,
  });
}

/** A client-space pointer position in `layoutPages` DOCUMENT space, or
 *  null when there is no measurable viewport to invert through.
 *
 *  `viewportToDoc` expects VIEWPORT coordinates, so the wrapper's rect
 *  comes off first — `[data-paged-viewport]` tags it, the same hook the
 *  guide and threading controllers invert through. */
export function clientPointToDoc(
  paged: PagedEditor,
  clientX: number,
  clientY: number,
): [number, number] | null {
  const wrap = queryEditor(
    editorRootOf(scopeOf(paged)),
    "[data-paged-viewport]",
  );
  if (!wrap) return null;
  const cam = paged.camera.camera;
  if (!cam || cam.scale <= 0) return null;
  const r = wrap.getBoundingClientRect();
  return viewportToDoc(cam, clientX - r.left, clientY - r.top);
}

/** The page whose rect contains a document-space point, or null for the
 *  pasteboard between and around the pages. */
export function pageContaining(
  paged: PagedEditor,
  x: number,
  y: number,
): PageTarget | null {
  const handle = paged.document.handle;
  if (!handle || handle.pageIds.length === 0) return null;
  const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      return { pageId: handle.pageIds[i], rect: r };
    }
  }
  return null;
}

/** The inputs {@link currentPageTarget} actually reads. Split out so a
 *  caller that holds the camera and handle directly — the canvas app's
 *  active-page effect does — can ask without assembling a fake
 *  `PagedEditor` around three fields. */
export interface PageTargetInputs {
  handle: PagedEditor["document"]["handle"];
  camera: PagedEditor["camera"]["camera"];
  viewportSize: PagedEditor["camera"]["viewportSize"];
}

export function pageTargetFor({
  handle,
  camera: cam,
  viewportSize,
}: PageTargetInputs): PageTarget | null {
  if (!handle || handle.pageIds.length === 0) return null;
  const rects = layoutPages(handle.pageSizesPt, handle.pageOriginsPt);
  // The one current page (the shell's `currentPageIndex`: the page
  // containing the viewport's centre, else the nearest, rotation
  // included; page 0 before the camera is measured).
  const i = Math.max(0, currentPageIndex(rects, cam, viewportSize));
  return { pageId: handle.pageIds[i], rect: rects[i] };
}

/** Page-local `[top, left, bottom, right]` for a `w × h` insert
 *  centred on the page, clamped so it never leaves it (a page smaller
 *  than the default size shrinks the insert to fit). */
export function centeredBoundsOn(
  rect: PageRect,
  widthPt: number,
  heightPt: number,
): [number, number, number, number] {
  const w = Math.min(widthPt, rect.w);
  const h = Math.min(heightPt, rect.h);
  const left = Math.max(0, (rect.w - w) / 2);
  const top = Math.max(0, (rect.h - h) / 2);
  return [top, left, top + h, left + w];
}

/** Where a `w × h` insert lands on `target`: centred on the page while the
 *  page's centre is in view (the default the menus have always had), else
 *  centred on the viewport's centre mapped into the page, clamped so it
 *  never leaves the page. Page-local `[top, left, bottom, right]`. */
export function boundsInView(
  target: PageTarget,
  camera: PagedEditor["camera"]["camera"],
  viewportSize: PagedEditor["camera"]["viewportSize"],
  widthPt: number,
  heightPt: number,
): [number, number, number, number] {
  const page = centeredBoundsOn(target.rect, widthPt, heightPt);
  const [vw, vh] = viewportSize ?? [0, 0];
  if (!camera || !(vw > 0 && vh > 0)) return page;
  const r = target.rect;
  const [sx, sy] = docToViewport(camera, r.x + r.w / 2, r.y + r.h / 2);
  if (sx >= 0 && sx <= vw && sy >= 0 && sy <= vh) return page;
  const [dx, dy] = viewportToDoc(camera, vw / 2, vh / 2);
  const w = Math.min(widthPt, r.w);
  const h = Math.min(heightPt, r.h);
  const left = Math.min(Math.max(0, dx - r.x - w / 2), r.w - w);
  const top = Math.min(Math.max(0, dy - r.y - h / 2), r.h - h);
  return [top, left, top + h, left + w];
}

/** `cols` equal column widths over `totalPt` — the "even column
 *  widths" the insert-table default promises. */
export function evenColumnWidths(totalPt: number, cols: number): number[] {
  return Array.from({ length: cols }, () => totalPt / cols);
}
