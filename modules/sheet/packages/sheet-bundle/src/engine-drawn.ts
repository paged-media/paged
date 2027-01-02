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
import type { ViewWindow } from "./engine-view";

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

export interface SheetEngineDrawn {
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
  /** The file's bytes of the picture a frame names `key`. */
  viewPicture?(key: string): Uint8Array;
}

export interface SheetWasmEngineDrawn {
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
  view_picture?(key: string): Uint8Array;
}

type Need = <K extends keyof SheetWasmEngineDrawn>(
  k: K,
) => (...a: unknown[]) => unknown;

/** The objects' facade over a booted wasm engine. */
export function wrapDrawn(need: Need): Required<SheetEngineDrawn> {
  return {
    listObjects: (sheet) => need("list_objects")(sheet) as SheetObjectInfo[],
    objectAt: (sheet, window, x, y) =>
      (need("object_at")(sheet, window, x, y) ?? null) as SheetObjectAt | null,
    objectBox: (sheet, window, id) =>
      (need("object_box")(sheet, window, id) ?? null) as SheetObjectAt | null,
    viewPicture: (key) => need("view_picture")(key) as Uint8Array,
  };
}
