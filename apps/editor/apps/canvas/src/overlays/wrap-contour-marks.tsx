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

// The wrap contour's drawing (Direct Layout 18.23), loaded with the first
// contour: each polygon the engine keeps text out of, outlined and lightly
// filled (a hole's inner edge too, even-odd), and the item's bounds dashed
// inside it. Everything is placed in
// page points; only the stroke widths and the dashes keep their size on
// screen.

import type { OverlayProps } from "@paged-media/shell";

import type { WrapOutline } from "../panels/type/wrap-contour-state";

export function WrapContourMarks({
  camera,
  pageRects,
  outlines,
}: OverlayProps & { outlines: readonly WrapOutline[] }) {
  const inv = 1 / camera.scale;
  return (
    <g data-wrap-contours="" pointerEvents="none">
      {outlines.map((o) => {
        const page = pageRects.get(o.pageId);
        if (!page) return null;
        const d = o.polygons
          .filter((poly) => poly.length > 1)
          .map(
            (poly) =>
              `M ${poly.map(([x, y]) => `${page.x + x} ${page.y + y}`).join(" L ")} Z`,
          )
          .join(" ");
        const b = o.bounds;
        return (
          <g
            key={o.item}
            data-wrap-contour={o.item}
            data-mode={o.mode}
            data-wrap-holes={o.holes?.filter(Boolean).length ?? 0}
          >
            {d && (
              <path
                d={d}
                fillRule="evenodd"
                fill="var(--overlay-guide)"
                fillOpacity={0.08}
                stroke="var(--overlay-guide)"
                strokeWidth={1.25 * inv}
              />
            )}
            {b && (
              <rect
                data-wrap-item-bounds=""
                x={page.x + b[1]}
                y={page.y + b[0]}
                width={b[3] - b[1]}
                height={b[2] - b[0]}
                fill="none"
                stroke="var(--overlay-guide)"
                strokeWidth={inv}
                strokeDasharray={`${3 * inv} ${3 * inv}`}
              />
            )}
          </g>
        );
      })}
    </g>
  );
}
