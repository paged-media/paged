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

// The cells over a frame of the page, drawn by the engine as a worksheet's
// are (sheet ADR 546), in the document's look: whole tracks, in the faces,
// styles and swatches the page prints them with.

import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

import type { GridScene } from "../../../sheet-host-model/src";
import type { DocumentLook, ViewArea } from "../engine-view";
import { useDocStyleLooks } from "./doc-style-looks";
import {
  DOCUMENT_DEFAULT_SIZE_PT,
  useDocumentTextDefault,
  useSwatchColors,
} from "./document-faces";
import type {
  CellsProps,
  FrameSurfaceSession,
  SurfaceLink,
} from "./surface-link";
import { useViewCanvas, type CanvasSize } from "./view-canvas";
import { marksOf } from "./view-cells";

/** The most device pixels a point gets, and a side of the canvas has: a page
 *  can be zoomed in far beyond what shows of it. */
const MOST_SCALE = 8;
const MOST_SIDE = 8192;

/** The canvas of a frame: as sharp as the screen shows it. */
export function frameCanvas(
  widthPt: number,
  heightPt: number,
  pxPerPt: number,
  density: number,
): CanvasSize {
  const scale = Math.min(
    pxPerPt * density,
    MOST_SCALE,
    MOST_SIDE / widthPt,
    MOST_SIDE / heightPt,
  );
  const deviceWidth = Math.max(1, Math.round(widthPt * scale));
  const deviceHeight = Math.max(1, Math.round(heightPt * scale));
  return {
    width: widthPt * pxPerPt,
    height: heightPt * pxPerPt,
    deviceWidth,
    deviceHeight,
    dpr: scale / pxPerPt,
    box: [deviceWidth / scale, deviceHeight / scale],
  };
}

/** What the cells of `scene` take from the document they lie in. */
export function useDocumentLook(
  session: FrameSurfaceSession,
  scene: GridScene,
): DocumentLook {
  const styles = useDocStyleLooks(session, scene);
  const swatches = useSwatchColors(session, scene);
  return {
    styles: Object.fromEntries(styles),
    swatches: Object.fromEntries(swatches),
  };
}

/** The cells of `scene` inside a box of points from its first cell. */
function within(
  { viewport }: CellsProps["scene"],
  widthPt: number,
  heightPt: number,
): ViewArea | null {
  const inside = (
    tracks: readonly number[] | undefined,
    edges: readonly number[],
    size: number,
  ) => (tracks ?? []).filter((_, i) => edges[i]! < size - 0.5);
  const rows = inside(viewport.rowIndices, viewport.yOffsets, heightPt);
  const cols = inside(viewport.colIndices, viewport.xOffsets, widthPt);
  if (rows.length === 0 || cols.length === 0) return null;
  return {
    top: rows[0]!,
    left: cols[0]!,
    bottom: rows.at(-1)!,
    right: cols.at(-1)!,
  };
}

export function FrameCells({
  link,
  ...props
}: CellsProps & { link: SurfaceLink }) {
  const { session, scene, edit, guide, circles, filter } = props;
  const { widthPt, heightPt, pxPerPt, presentation, frameBoxPt } = props;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const text = useDocumentTextDefault(session);
  const look = useDocumentLook(session, scene);
  const size = frameCanvas(
    widthPt,
    heightPt,
    pxPerPt,
    window.devicePixelRatio || 1,
  );
  const canvas = useViewCanvas(
    link.viewSurface,
    boxRef,
    size,
    session.worksheetPicture,
    true,
  );
  const { draw, surfaces } = canvas;
  const on = useSyncExternalStore(surfaces.subscribe, surfaces.count);

  useLayoutEffect(() => {
    if (on === 0) return;
    const marks = marksOf({ session, scene, edit, guide, circles, filter });
    // Full screen shows more than the frame: where it lands on the page.
    if (presentation === "fullscreen") {
      const windows = session.pageWindowsOnLeave();
      const box = within(scene, frameBoxPt.widthPt, frameBoxPt.heightPt);
      marks.page = windows.length > 0 ? windows : box ? [box] : [];
    }
    const scale = pxPerPt * size.dpr;
    const view = session.worksheetView({ widthPt, heightPt, scale }, marks, {
      font: text?.family,
      // A document whose basic paragraph style sets no size composes at the
      // engine's own.
      sizePt: text?.sizePt ?? DOCUMENT_DEFAULT_SIZE_PT,
      look,
    });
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
    size.dpr,
    presentation,
    frameBoxPt.widthPt,
    frameBoxPt.heightPt,
    text,
    look,
    draw,
    on,
  ]);

  return (
    <div
      ref={boxRef}
      data-testid="sheet-frame-cells"
      data-cells-state={canvas.state}
      style={{ position: "absolute", inset: 0, background: "#ffffff" }}
    />
  );
}
