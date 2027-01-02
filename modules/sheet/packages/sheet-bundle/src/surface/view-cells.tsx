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

// The cells drawn by the engine: what is on them goes with them, so the
// whole frame is one scene.

import { useLayoutEffect, useSyncExternalStore } from "react";

import type { ViewMarks } from "../engine-view";
import type { WorkbookSession } from "../session";
import { REF_COLORS, formulaRefs } from "./formula-refs";
import type { CellsProps } from "./surface-link";
import type { ViewCanvas } from "./view-canvas";

/** What is drawn on the cells. */
export function marksOf({
  session,
  scene,
  edit,
  guide,
  circles,
  filter,
}: Pick<
  CellsProps,
  "session" | "scene" | "edit" | "guide" | "circles" | "filter"
>): ViewMarks {
  const areas = session.selectionAreas();
  const marks: ViewMarks = {
    selection: areas.at(-1) ?? null,
    areas: areas.slice(0, -1),
    active: session.activeCell(),
    fill: scene.fillPreview ?? null,
    editing: edit && { row: edit.row, col: edit.col },
    guide,
    circles: circles ?? [],
  };
  if (edit?.text.startsWith("="))
    marks.references = formulaRefs(edit.text).map(({ color, ...area }) => ({
      ...area,
      color: REF_COLORS[color]!,
    }));
  if (filter)
    marks.filters = Array.from(
      { length: filter.right - filter.left + 1 },
      (_, i) => ({
        row: filter.row,
        col: filter.left + i,
        on: filter.filtered.includes(filter.left + i),
      }),
    );
  return marks;
}

/** A frame of the worksheet, as the engine takes it. */
export interface DrawnCells {
  view: Uint8Array;
  pxPerPt: number;
}

/** A chart sheet in a surface of this size; `revision` counts the changes of
 *  the workbook. */
export interface ChartOn extends Pick<
  CellsProps,
  "widthPt" | "heightPt" | "pxPerPt"
> {
  session: Pick<WorkbookSession, "gridView">;
  revision: unknown;
}

/** The cells of a worksheet whose canvas the engine draws on: `draw` takes
 *  each frame there, and every new one of `surfaces` gets one. */
export function makeViewCells({
  draw,
  density,
  surfaces,
}: Pick<ViewCanvas, "draw" | "density" | "surfaces">) {
  const Cells = (props: CellsProps) => {
    const { session, scene, edit, guide, circles, filter } = props;
    const { widthPt, heightPt, pxPerPt } = props;
    const on = useSyncExternalStore(surfaces.subscribe, surfaces.count);
    useLayoutEffect(() => {
      if (on === 0) return;
      const marks = marksOf({ session, scene, edit, guide, circles, filter });
      const scale = pxPerPt * density();
      const view = session.worksheetView({ widthPt, heightPt, scale }, marks);
      if (view) draw({ view, pxPerPt });
    }, [
      session,
      scene,
      edit,
      guide,
      circles,
      filter,
      widthPt,
      heightPt,
      pxPerPt,
      on,
    ]);
    return null;
  };
  /** The chart of a chart sheet, on its page. */
  const Chart = ({
    session,
    revision,
    widthPt,
    heightPt,
    pxPerPt,
  }: ChartOn) => {
    const on = useSyncExternalStore(surfaces.subscribe, surfaces.count);
    useLayoutEffect(() => {
      if (on === 0) return;
      const scale = pxPerPt * density();
      const at = { firstRow: 0, firstCol: 0, scrollX: 0, scrollY: 0 };
      const view = session.gridView({ ...at, widthPt, heightPt, scale }, {});
      if (view) draw({ view, pxPerPt });
    }, [session, revision, widthPt, heightPt, pxPerPt, on]);
    return null;
  };
  return { Cells, Chart };
}
