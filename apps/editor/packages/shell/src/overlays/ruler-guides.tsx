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

// Plan-2 §8.3 — ruler-guide overlay.
//
// Draws every `<Guide>` declared in the loaded IDML as a thin cyan
// line at its page-local location. The snap pass treats them as
// targets (see `paged-canvas::snap`), so this overlay is mostly
// informational — the visible line tells the user where the
// invisible snap target sits.
//
// Data source: `useDocument().handle.rulerGuides`. Empty for IDMLs
// without `<Guide>` elements (most synthetic fixtures); real
// InDesign exports often ship a handful per page.

import { guideSpan } from "../cockpit/canvas-frame/page-layout";
import { useDocument } from "../state/document-context";

import type { OverlayContribution, OverlayProps } from "../registries/overlay";

function RulerGuidesRender(props: OverlayProps) {
  const { handle } = useDocument();
  // Guides are an editing aid: the overlay host hides them when the aid
  // is off or the view is a proof (state/editing-aids.ts).
  const guides = handle?.rulerGuides ?? [];
  if (guides.length === 0) return null;
  const inv = 1 / props.camera.scale;
  return (
    <g pointerEvents="none">
      {guides.map((g, i) => {
        const pr = props.pageRects.get(g.pageId);
        // At page-local `location` on its page, across the page — or the
        // whole spread and its pasteboard for a guide of the spread
        // (engine ADR 1011, amendment 3).
        const span = guideSpan(
          props.pageRects,
          g.pageId,
          g.orientation,
          g.spread,
        );
        if (!pr || !span) return null;
        const vertical = g.orientation === "vertical";
        const at = (vertical ? pr.x : pr.y) + g.location;
        return (
          <line
            key={i}
            data-ruler-guide={g.orientation}
            data-guide-spread={g.spread ? "" : undefined}
            x1={vertical ? at : span.from}
            y1={vertical ? span.from : at}
            x2={vertical ? at : span.to}
            y2={vertical ? span.to : at}
            stroke="var(--overlay-guide)"
            strokeWidth={1 * inv}
            strokeOpacity={0.6}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </g>
  );
}

export const rulerGuidesContribution: OverlayContribution = {
  id: "paged.ruler-guides",
  render: RulerGuidesRender,
  // Below selection chrome / handles (z 200+) and snap lines (z 400+),
  // above the page decorations (z 50) — a quiet line on the page
  // that doesn't fight selection visibility.
  z: 75,
};
