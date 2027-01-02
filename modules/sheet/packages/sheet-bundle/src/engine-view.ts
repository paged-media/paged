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

// The engine doors of a worksheet that is a surface of its own (sheet ADR
// 544, engine ADR 1584): the frame the engine draws, the window a pointer
// reads and the one a scroll moves to. Every method forwards to a sheet-js
// wasm call. The methods are optional on the facade so a test fake or an
// older artifact without them stays a valid engine.
import type { GridSelection } from "@paged-media/sheet-host-model";

import {
  wrapDrawn,
  type SheetEngineDrawn,
  type SheetRect,
  type SheetWasmEngineDrawn,
} from "./engine-drawn";
import {
  wrapPrint,
  type SheetEnginePrint,
  type SheetWasmEnginePrint,
} from "./engine-print";

/** What a grid scene is asked for (`getGridScene`). */
export interface GridSceneOptions {
  /** Shown unless `false`. */
  includeGridlines?: boolean;
  /** The frozen split, instead of the workbook's own. */
  freezeRows?: number;
  freezeCols?: number;
  /** How far the window is scrolled into its first column and row after the
   *  frozen ones, in points: the scene's offsets and boxes are those of what
   *  shows. */
  scrollX?: number;
  scrollY?: number;
  /** `false` leaves the cells out: the scene holds the window, the boxes of
   *  the merged areas, the frozen split and the links. */
  cells?: boolean;
  /** `true` lists the last row and column too when the box cuts them, in
   *  their full size: the tracks `getGridView` draws. */
  cut?: boolean;
}

/** Where a scrolled window of a sheet starts: its first row and column after
 *  the frozen ones, and how far it is scrolled into them, in points. */
export interface GridAt {
  firstRow: number;
  firstCol: number;
  scrollX: number;
  scrollY: number;
}

/** The part of a sheet a surface shows. */
export interface ViewWindow extends GridAt {
  /** The surface's size in points, headings included. */
  widthPt: number;
  heightPt: number;
  /** The face and size of what names none; absent, the workbook's Normal
   *  style's. */
  font?: string;
  sizePt?: number;
  /** Shown unless `false`. */
  headings?: boolean;
  /** Absent: as the sheet's own view says. */
  gridlines?: boolean;
  /** Device pixels a point. The edges of tracks, headings, gridlines, borders
   *  and marks then fall on whole ones, and a track keeps its width wherever
   *  the surface is scrolled to. */
  scale?: number;
  /** As a frame of a page shows the cells: whole tracks only, and of what
   *  lies on them the pictures only. */
  page?: boolean;
  look?: DocumentLook;
}

/** How the document the cells lie in shows what they name of it: its
 *  paragraph and character styles, and its swatches (`#RRGGBB`), by id. */
export interface DocumentLook {
  styles?: Readonly<
    Record<
      string,
      { family?: string; style?: string; sizePt?: number; color?: string }
    >
  >;
  swatches?: Readonly<Record<string, string>>;
}

/** A frame's cells take the document's look. */
export type PageLook = Pick<ViewWindow, "font" | "sizePt" | "look">;

/** The cells from one to another, both included. */
export interface ViewArea {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface ViewCell {
  row: number;
  col: number;
}

/** What a frame marks on the cells. Nothing here is state of the workbook. */
export interface ViewMarks {
  selection?: GridSelection | null;
  /** The other areas of a selection that has several. */
  areas?: readonly GridSelection[];
  /** The cell of the selection that is typed into; it is not tinted. */
  active?: ViewCell | null;
  /** Where a drag of the fill handle would fill. */
  fill?: GridSelection | null;
  /** The areas the formula being typed names, each in its colour
   *  (`#RRGGBB`). */
  references?: readonly (ViewArea & { color: string })[];
  /** Cells that break their validation. */
  circles?: readonly ViewCell[];
  /** The cell a text field covers; its text is not drawn. */
  editing?: ViewCell | null;
  /** Where a dragged edge of a column or a row would go, in points from the
   *  surface's corner. */
  guide?: { axis: "col" | "row"; at: number } | null;
  /** The buttons of a filtered range's header cells; `on` when the column
   *  filters. */
  filters?: readonly (ViewCell & { on: boolean })[];
  /** The areas that land on the pages. */
  page?: readonly ViewArea[];
  /** The selected chart, picture or shape, with its handles, and where a
   *  drag would put it, in points from the sheet's corner. */
  object?: { id: string; to?: SheetRect | null } | null;
}

export interface SheetEngineView extends SheetEngineDrawn, SheetEnginePrint {
  /** One frame of a surface that shows `window` of a sheet with `marks` on
   *  it: the bytes `draw` of a view surface takes. The marks are the
   *  caller's own; `setGridSelection` is not read. A chart sheet shows its
   *  chart on its page, in the middle of the surface, without the marks. */
  getGridView?(
    sheet: number,
    window: ViewWindow,
    marks?: ViewMarks,
  ): Uint8Array;
  /** The window `at` moved by `dx`, `dy` points, over tracks of any size and
   *  past hidden ones. It never starts before the first track after the
   *  frozen ones nor past the last; the scroll it says is always inside the
   *  first track it shows. */
  scrollGrid?(sheet: number, at: GridAt, dx: number, dy: number): GridAt;
  /** The width for `setColWidth` of a column `pt` points wide: a heading's
   *  edge that was dragged. */
  colWidthOfPt?(pt: number): number;
}

export interface SheetWasmEngineView
  extends SheetWasmEngineDrawn, SheetWasmEnginePrint {
  get_grid_view?(
    sheet: number,
    window: ViewWindow,
    marks?: ViewMarks,
  ): Uint8Array;
  scroll_grid?(sheet: number, at: GridAt, dx: number, dy: number): GridAt;
  col_width_of_pt?(pt: number): number;
}

type Need = <K extends keyof SheetWasmEngineView>(
  k: K,
) => (...a: unknown[]) => unknown;

/** The surface's facade over a booted wasm engine. `need` throws a "rebuild
 *  the wasm" error for a door the loaded artifact predates. */
export function wrapView(need: Need): Required<SheetEngineView> {
  return {
    ...wrapDrawn(need),
    ...wrapPrint(need),
    getGridView: (sheet, window, marks) =>
      need("get_grid_view")(sheet, window, marks) as Uint8Array,
    scrollGrid: (sheet, at, dx, dy) =>
      need("scroll_grid")(sheet, at, dx, dy) as GridAt,
    colWidthOfPt: (pt) => need("col_width_of_pt")(pt) as number,
  };
}
