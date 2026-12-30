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

import type { ReactNode } from "react";

import type {
  ElementGeometryItem,
  PageId,
  ResizeHandle,
} from "@paged-media/client";

import type { OverlayContribution, OverlayProps } from "../registries/overlay";
import { useSelection } from "../state/selection-context";
import { useLiveGeometry } from "../state/use-live-geometry";
import { useItemPermission } from "../state/item-permission";
import { useLockedKeys } from "../state/locked";

import { useFrameHandlesShown } from "./frame-handles";
import {
  HANDLE_HIT_PX,
  handlesOf,
  lineEndsOf,
  type PlacedHandle,
  type Point,
} from "./handle-layout";
import { groupByPage, unionAabb } from "./selection-chrome";
import { useLineSlope } from "./use-line-slope";

/**
 * The resize handles: eight, fewer on a small box (`./handle-layout`).
 *
 * - Single selection: handles render on the element's oriented bbox
 *   (corners projected through `itemTransform`); a straight line has one at
 *   each end.
 * - Multi-selection: handles render on the per-page union AABB.
 *
 * Each handle carries `data-handle="<name>"`; ViewportCanvas's
 * pointerdown reads the dataset to begin the correct resize gesture.
 *
 * Just OUTSIDE each corner lies a rotate band (`data-handle="rotate"`,
 * a rotate cursor), as in InDesign and Illustrator: a drag there rotates
 * the selection and keeps its size (F-30). The band lies over the outer
 * part of the corner's resize hit area, so the corner resizes on its
 * visible square and just inside it.
 */
function ResizeHandlesRender(props: OverlayProps) {
  const { elementSelection } = useSelection();
  const elementGeometry = useLiveGeometry();
  const shown = useFrameHandlesShown("item.resize");
  // D-08 — a locked selection's handles say they will not move it: hollow,
  // dashed, the not-allowed cursor (`UXI-TRN-006`).
  const locked = useLockedKeys(elementSelection);
  const allLocked =
    elementSelection.length > 0 &&
    elementSelection.every((id) =>
      locked.has(`${id.kind}:${String((id as { id?: unknown }).id)}`),
    );
  // A band to rotate by only where the session may rotate it.
  const rotates = useItemPermission("item.rotate", elementSelection);
  if (!shown) return null;
  if (elementGeometry.length === 0) return null;
  const how: HandleMode = { locked: allLocked, rotates };
  const handles =
    elementGeometry.length === 1
      ? renderSingle(elementGeometry[0], props, how)
      : renderUnion(elementGeometry, props, how);
  return allLocked ? (
    <g data-handles-locked="" opacity={0.55}>
      {handles}
    </g>
  ) : (
    handles
  );
}

/** What a set of handles offers. */
interface HandleMode {
  /** Every item is locked: the handles say they move nothing. */
  locked: boolean;
  /** A corner's outer band rotates. */
  rotates: boolean;
}

function renderSingle(
  item: ElementGeometryItem,
  props: OverlayProps,
  how: HandleMode,
) {
  // C-23 — no page found for it ⇒ no space to draw in.
  if (!item.pageId) return null;
  const { scale } = props.camera;
  if (item.id.kind === "graphicLine")
    return <LineHandles item={item} pageId={item.pageId} {...{ props, how }} />;
  return (
    <HandleSet
      handles={handlesOf(item, scale)}
      pageId={item.pageId}
      {...{ props, how }}
    />
  );
}

function renderUnion(
  geometry: ReadonlyArray<ElementGeometryItem>,
  props: OverlayProps,
  how: HandleMode,
) {
  const out: ReactNode[] = [];
  for (const [pageId, items] of groupByPage(geometry)) {
    const bb = unionAabb(items);
    if (!bb) continue;
    const bounds: [number, number, number, number] = [
      bb.minY,
      bb.minX,
      bb.maxY,
      bb.maxX,
    ];
    out.push(
      <HandleSet
        key={pageId}
        handles={handlesOf({ bounds }, props.camera.scale)}
        pageId={pageId}
        {...{ props, how }}
      />,
    );
  }
  return <>{out}</>;
}

/** A line's two ends (a path of more points, its box's handles). Which
 *  corners of its box they are is read off the path. */
function LineHandles({
  item,
  pageId,
  props,
  how,
}: {
  item: ElementGeometryItem;
  pageId: PageId;
  props: OverlayProps;
  how: HandleMode;
}) {
  const slope = useLineSlope(item);
  if (slope === "unread") return null;
  const { scale } = props.camera;
  return (
    <HandleSet
      handles={slope ? lineEndsOf(item, slope, scale) : handlesOf(item, scale)}
      {...{ pageId, props, how }}
    />
  );
}

function HandleSet({
  handles,
  pageId,
  props,
  how,
}: {
  handles: readonly PlacedHandle[];
  pageId: PageId;
  props: OverlayProps;
  how: HandleMode;
}) {
  const pr = props.pageRects.get(pageId);
  if (!pr) return null;
  const rotation = props.camera.rotation ?? 0;
  return handles.map(({ name, at, outward }) =>
    renderHandle(
      name,
      pageId,
      pr.x + at[0],
      pr.y + at[1],
      1 / props.camera.scale,
      // The way the handle pulls, on screen (`UXI-OVR-010`, IC7): its
      // direction from the centre through the item's transform and the
      // view's rotation picks the resize cursor.
      how.locked ? "not-allowed" : resizeCursor(outward, rotation),
      name,
      outward,
      how.rotates,
    ),
  );
}

/** The resize cursor for a pull direction on screen (radians of view
 *  rotation added): the nearest of the four double arrows. */
export function resizeCursor(
  pull: readonly [number, number],
  viewRotation: number,
): string {
  if (pull[0] === 0 && pull[1] === 0) return "move";
  let deg = ((Math.atan2(pull[1], pull[0]) + viewRotation) * 180) / Math.PI;
  deg = ((deg % 180) + 180) % 180;
  if (deg < 22.5 || deg >= 157.5) return "ew-resize";
  if (deg < 67.5) return "nwse-resize";
  if (deg < 112.5) return "ns-resize";
  return "nesw-resize";
}

function renderHandle(
  name: ResizeHandle,
  pageId: string,
  x: number,
  y: number,
  inv: number,
  cursor: string,
  key: string,
  /** From the selection's centre to this handle, page space: which way
   *  is OUTSIDE (only its signs are read). */
  outward: Point,
  rotates: boolean,
) {
  const visiblePx = 8;
  const hitPx = HANDLE_HIT_PX;
  const corner = CORNERS.has(name);
  // Outward signs; an edge handle's along-edge axis has none.
  const sx = corner ? Math.sign(outward[0]) : 0;
  const sy = corner ? Math.sign(outward[1]) : 0;
  // `data-handle-page`: the page whose space the handle's box is in —
  // the canvas names its gesture's anchor and pivot on that page, which
  // is not always the page under the pointer.
  //
  // Paint order is hit order: the resize hit area, then a corner's
  // rotate band over its outer part, then the visible square over both.
  // So a corner resizes on its square and just inside it, and rotates
  // just outside it (F-30).
  return (
    <g
      key={key}
      transform={`translate(${x}, ${y}) scale(${inv})`}
      data-selection-handle={name}
      data-handle-page={pageId}
    >
      <rect
        x={-hitPx / 2}
        y={-hitPx / 2}
        width={hitPx}
        height={hitPx}
        fill="transparent"
        data-handle={name}
        style={{ cursor, pointerEvents: "all" }}
      />
      {corner && rotates ? (
        <rect
          x={sx * ROTATE_BAND_OFFSET_PX - ROTATE_BAND_PX / 2}
          y={sy * ROTATE_BAND_OFFSET_PX - ROTATE_BAND_PX / 2}
          width={ROTATE_BAND_PX}
          height={ROTATE_BAND_PX}
          fill="transparent"
          data-handle="rotate"
          data-rotate-band={name}
          style={{
            cursor: cursor === "not-allowed" ? cursor : ROTATE_CURSOR,
            pointerEvents: "all",
          }}
        />
      ) : null}
      <rect
        x={-visiblePx / 2}
        y={-visiblePx / 2}
        width={visiblePx}
        height={visiblePx}
        fill={cursor === "not-allowed" ? "none" : "white"}
        stroke="var(--overlay-selection)"
        strokeWidth={1}
        data-handle={name}
        style={{ cursor, pointerEvents: "all" }}
      />
    </g>
  );
}

const CORNERS: ReadonlySet<ResizeHandle> = new Set([
  "northWest",
  "northEast",
  "southEast",
  "southWest",
]);

/** The rotate band outside a corner: a square of this side, screen px,
 *  centred this far outward from the corner on both axes — it spans
 *  from the handle's outer edge to 20 px beyond the corner. */
const ROTATE_BAND_PX = 24;
const ROTATE_BAND_OFFSET_PX = 8;

/** A curved double arrow (the rotate cursor), hotspot at its centre. */
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
    '<path d="M5 15a8 8 0 0 1 14-8" fill="none" stroke="white" stroke-width="4" stroke-linecap="round"/>' +
    '<path d="M5 15a8 8 0 0 1 14-8" fill="none" stroke="black" stroke-width="1.5" stroke-linecap="round"/>' +
    '<path d="M2 12l3 4 4-3M22 10l-3-4-4 3" fill="none" stroke="black" stroke-width="1.5" stroke-linejoin="round"/>' +
    "</svg>",
)}") 12 12, alias`;

export const resizeHandlesContribution: OverlayContribution = {
  id: "paged.resize-handles",
  render: ResizeHandlesRender,
  z: 300,
};
