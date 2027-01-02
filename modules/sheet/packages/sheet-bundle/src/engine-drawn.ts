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

// The engine doors of what lies on a worksheet: charts, pictures, shapes and
// groups (sheet ADR 544). Every method forwards to a sheet-js wasm call, and
// is optional on the facade like the ones of `engine-view.ts`.
import type { GridAt, ViewWindow } from "./engine-view";

/** `other` is something only its own application edits, such as a slicer. */
export type SheetObjectKind = "chart" | "picture" | "shape" | "group" | "other";

/** A box in points. */
export interface SheetRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Something that lies on a sheet; its box is measured from the sheet's
 *  corner. */
export interface SheetObjectInfo extends SheetRect {
  /** Holds until an object of the sheet is deleted or changes its place in
   *  the order. A chart's is `chart:<index>`. */
  id: string;
  kind: SheetObjectKind;
  name: string;
  /** It is not shown. */
  hidden: boolean;
  /** It is a cell's picture, fitted into the cell. */
  inCell: boolean;
  canMove: boolean;
  canSize: boolean;
  canDelete: boolean;
  /** Why something of the three cannot be done. */
  why?: string;
}

/** An object on a surface; its box is measured from the surface's corner. */
export interface SheetObjectAt {
  kind: SheetObjectKind;
  id: string;
  box: SheetRect;
}

/** What a chart of some cells is made of, each an A1 range; empty for
 *  none. */
export interface ChartData {
  values: string;
  categories: string;
  /** The cells that name the series. */
  names?: string;
  seriesIn: "columns" | "rows";
}

export interface SheetEngineCharts {
  /** The chart-kind tags `addChart` accepts, in panel order. READ from the
   *  engine, never hard-coded in TS: all chart semantics (including which
   *  kinds exist) live in Rust, so the UI cannot offer a kind the engine
   *  refuses. */
  chartKinds(): string[];
  /** AUTHOR a chart over live data. `kind` ∈ [`chartKinds`]; `seriesIn` is
   *  the transpose control — `"columns"` (the default) reads one series per
   *  values COLUMN, `"rows"` one per ROW, re-reading the SAME cells the other
   *  way round (never a rewrite of the user's data). Returns the new chart
   *  index (same handle the geometry/lowering lanes take). Publishing-first:
   *  the chart is written into the xlsx on save. */
  addChart(
    sheet: number,
    values: string,
    categories: string,
    kind: string,
    title: string,
    seriesIn?: string,
    /** Where it lies, points from the sheet's corner (absent: an empty
     *  column to the right of its data, under what lies there already), and
     *  the cells that name its series. */
    more?: { rect?: SheetRect; names?: string },
  ): number;
}

export interface SheetEngineDrawn {
  /** What a chart of `range` shows: its labels, its series and their names.
   *  One cell stands for the cells around it. Throws without a number. */
  chartData?(sheet: number, range: string): ChartData;
  /** A cell's box from the sheet's corner, a merged one's whole area. */
  cellBox?(sheet: number, row: number, col: number): SheetRect;
  /** Everything that lies on a sheet, the lowest first. */
  listObjects?(sheet: number): SheetObjectInfo[];
  /** The topmost object at a point of a surface that shows `window`. A shape
   *  is there where it draws something, anything else in all of its box. */
  objectAt?(
    sheet: number,
    window: ViewWindow,
    x: number,
    y: number,
  ): SheetObjectAt | null;
  /** Where that surface has an object, in sight or not. */
  objectBox?(
    sheet: number,
    window: ViewWindow,
    id: string,
  ): SheetObjectAt | null;
  /** That surface scrolled just far enough to show an object whole, from
   *  its corner on when it is too small for it; null without the object. */
  showObject?(sheet: number, window: ViewWindow, id: string): GridAt | null;
  /** The file's bytes of the picture a frame names `key`. */
  viewPicture?(key: string): Uint8Array;
  /** Move and size an object; throws when it cannot be. A place beyond the
   *  sheet's edge is moved back onto the sheet. */
  setObjectRect?(sheet: number, id: string, to: SheetRect): void;
  /** Delete an object; other objects of the sheet may have other ids
   *  then. */
  deleteObject?(sheet: number, id: string): void;
  /** Put a picture on a sheet, in its own size unless `at` says one; answers
   *  its id. PNG, JPEG, GIF, BMP or TIFF. */
  addPicture?(
    sheet: number,
    bytes: Uint8Array,
    at: { x: number; y: number; w?: number; h?: number },
    name?: string,
  ): string;
  /** Move an object over or under the others; answers its new id. */
  orderObject?(sheet: number, id: string, to: ObjectOrder): string;
}

export type ObjectOrder = "front" | "forward" | "backward" | "back";

export interface SheetWasmEngineDrawn {
  chart_data?(sheet: number, range: string): ChartData;
  cell_box?(sheet: number, row: number, col: number): SheetRect;
  list_objects?(sheet: number): SheetObjectInfo[];
  object_at?(
    sheet: number,
    window: ViewWindow,
    x: number,
    y: number,
  ): SheetObjectAt | null | undefined;
  object_box?(
    sheet: number,
    window: ViewWindow,
    id: string,
  ): SheetObjectAt | null | undefined;
  show_object?(
    sheet: number,
    window: ViewWindow,
    id: string,
  ): GridAt | null | undefined;
  view_picture?(key: string): Uint8Array;
  set_object_rect?(sheet: number, id: string, to: SheetRect): void;
  delete_object?(sheet: number, id: string): void;
  add_picture?(
    sheet: number,
    bytes: Uint8Array,
    at: { x: number; y: number; w?: number; h?: number },
    name?: string,
  ): string;
  order_object?(sheet: number, id: string, to: ObjectOrder): string;
}

type Need = <K extends keyof SheetWasmEngineDrawn>(
  k: K,
) => (...a: unknown[]) => unknown;

/** The objects' facade over a booted wasm engine. */
export function wrapDrawn(need: Need): Required<SheetEngineDrawn> {
  return {
    chartData: (sheet, range) => need("chart_data")(sheet, range) as ChartData,
    cellBox: (sheet, row, col) =>
      need("cell_box")(sheet, row, col) as SheetRect,
    listObjects: (sheet) => need("list_objects")(sheet) as SheetObjectInfo[],
    objectAt: (sheet, window, x, y) =>
      (need("object_at")(sheet, window, x, y) ?? null) as SheetObjectAt | null,
    objectBox: (sheet, window, id) =>
      (need("object_box")(sheet, window, id) ?? null) as SheetObjectAt | null,
    showObject: (sheet, window, id) =>
      (need("show_object")(sheet, window, id) ?? null) as GridAt | null,
    viewPicture: (key) => need("view_picture")(key) as Uint8Array,
    setObjectRect: (sheet, id, to) =>
      void need("set_object_rect")(sheet, id, to),
    deleteObject: (sheet, id) => void need("delete_object")(sheet, id),
    addPicture: (sheet, bytes, at, name) =>
      need("add_picture")(sheet, bytes, at, name) as string,
    orderObject: (sheet, id, to) =>
      need("order_object")(sheet, id, to) as string,
  };
}
