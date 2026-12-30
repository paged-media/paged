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

// The tab ruler's drawing (Direct Layout 17.14), loaded with the first
// ruler: a band above the selected text column, its origin at the
// column's left edge, ticks in the document unit and a marker per stop,
// the selected one filled. Everything is placed in page points; only the
// band's height and the markers' size are kept constant on screen.

import { PT_PER_MM } from "@paged-media/helpers";
import type { OverlayProps } from "@paged-media/shell";
import { useDocumentUnit } from "@paged-media/ui";

import type { TabRuler } from "../panels/type/tab-ruler-state";

/** Minor and major tick spacing in pt for each unit. */
const TICKS: Record<string, [number, number]> = {
  mm: [PT_PER_MM, PT_PER_MM * 10],
  cm: [PT_PER_MM, PT_PER_MM * 10],
  in: [9, 72],
  pc: [12, 72],
  pt: [12, 72],
  px: [12, 72],
};

const BAND = 14; // screen px
const MARK = 5; // screen px, half a marker's width

export function TabRulerMarks({
  camera,
  pageRects,
  ruler,
}: OverlayProps & { ruler: TabRuler }) {
  const unit = useDocumentUnit();
  const page = pageRects.get(ruler.column.pageId);
  if (!page) return null;
  const inv = 1 / camera.scale;
  const { column } = ruler;
  const x0 = page.x + column.left;
  const bottom = page.y + column.top - 2 * inv;
  const top = bottom - BAND * inv;
  const [minor, major] = TICKS[unit] ?? TICKS.pt;
  // Skip minor ticks that would sit closer than 4 px on screen.
  const step = minor * camera.scale >= 4 ? minor : major;
  const ticks: number[] = [];
  for (let d = 0; d <= column.width + 0.01; d += step) ticks.push(d);
  return (
    <g
      data-tab-ruler={column.frameId}
      data-origin={column.left}
      data-column={`${column.index}/${column.count}`}
      pointerEvents="none"
    >
      <rect
        x={x0}
        y={top}
        width={column.width}
        height={BAND * inv}
        fill="var(--pg-bg, #fff)"
        stroke="var(--pg-muted-fg)"
        strokeWidth={inv}
        opacity={0.92}
      />
      {ticks.map((d) => {
        const isMajor = Math.abs(d / major - Math.round(d / major)) < 1e-6;
        return (
          <line
            key={d}
            x1={x0 + d}
            x2={x0 + d}
            y1={bottom}
            y2={bottom - (isMajor ? 8 : 4) * inv}
            stroke="var(--pg-muted-fg)"
            strokeWidth={inv}
          />
        );
      })}
      <line
        data-tab-ruler-origin
        x1={x0}
        x2={x0}
        y1={top}
        y2={bottom + 6 * inv}
        stroke="var(--pg-primary)"
        strokeWidth={1.5 * inv}
      />
      {ruler.stops.map((stop, i) => {
        const x = x0 + stop.position;
        const picked = ruler.selected === i;
        return (
          <path
            key={i}
            data-tab-ruler-stop={i}
            data-x={column.left + stop.position}
            data-selected={picked ? "" : undefined}
            d={`M ${x} ${bottom - 7 * inv} L ${x + MARK * inv} ${bottom} L ${x - MARK * inv} ${bottom} Z`}
            fill={picked ? "var(--pg-primary)" : "var(--pg-fg)"}
            stroke="var(--pg-primary)"
            strokeWidth={inv}
          />
        );
      })}
    </g>
  );
}
