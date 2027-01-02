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

// The cells of a grid in a panel, drawn by the engine as a worksheet's are
// (sheet ADR 546): whole tracks from a cell on, a CSS pixel for each point.

import { useId, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { BundleHost } from "@paged-media/plugin-api";

import type { GridScene, GridSelection } from "../../../sheet-host-model/src";
import type { ViewCell } from "../engine-view";
import { AccessibleGrid, accessibleGridOf } from "./accessible-grid";
import { frameCanvas, useDocumentLook } from "./frame-cells";
import { useSessionView, type FrameSurfaceSession } from "./surface-link";
import { useViewCanvas } from "./view-canvas";

export interface PanelCellsProps {
  session: FrameSurfaceSession;
  viewSurface: BundleHost["contribute"]["viewSurface"];
  scene: GridScene;
  /** The cell its window starts with. */
  from: { firstRow: number; firstCol: number };
  width: number;
  height: number;
  /** How much what holds the grid is magnified on the screen. */
  magnified?: number;
  /** What the sheet is called, for who does not see it. */
  label: string;
  fill: GridSelection | null;
  editing: ViewCell | null;
}

export function PanelCells({
  session,
  viewSurface,
  scene,
  from: { firstRow, firstCol },
  width,
  height,
  magnified = 1,
  label,
  fill,
  editing,
}: PanelCellsProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const gridId = useId();
  const look = useDocumentLook(session, scene);
  const chosen = useSessionView(session, () => ({
    active: session.activeCell(),
    areas: session.selectionAreas(),
  }));
  const size = frameCanvas(
    width,
    height,
    magnified,
    globalThis.devicePixelRatio || 1,
  );
  const { draw, surfaces } = useViewCanvas(
    viewSurface,
    boxRef,
    size,
    session.worksheetPicture,
    true,
  );
  const on = useSyncExternalStore(
    surfaces.subscribe,
    surfaces.count,
    surfaces.count,
  );

  useLayoutEffect(() => {
    if (on === 0) return;
    const { active, areas } = chosen;
    const window = {
      firstRow,
      firstCol,
      scrollX: 0,
      scrollY: 0,
      widthPt: width,
      heightPt: height,
      scale: magnified * size.dpr,
      // What lies over the cells and every press is measured from the first
      // of them.
      headings: false,
      page: true,
      look,
    };
    const view = session.gridView(window, {
      selection: areas.at(-1) ?? null,
      areas: areas.slice(0, -1),
      active,
      fill,
      editing,
    });
    if (view) draw({ view, pxPerPt: magnified });
  }, [
    session,
    scene,
    firstRow,
    firstCol,
    width,
    height,
    magnified,
    size.dpr,
    look,
    chosen,
    fill,
    editing,
    draw,
    on,
  ]);

  return (
    <>
      <div ref={boxRef} style={{ position: "absolute", inset: 0 }} />
      <AccessibleGrid
        id={gridId}
        label={label}
        model={accessibleGridOf(scene, gridId, chosen.active, chosen.areas)}
      />
    </>
  );
}
