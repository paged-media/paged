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

// W2.8 — interactive guide overlay (GD-01…03).
//
// Renders the OPTIMISTIC guide mirror (the client store the
// controller keeps in sync with its insertGuide / moveGuide /
// deleteGuide mutations — see guide-drag-context.tsx for why) plus
// the LIVE drag preview, both in the design-system guide colour
// (violet, `--overlay-guide`). Each placed guide carries an
// invisible, wider hit line so a pointer-down on it starts a move
// drag (GD-02/03); the controller takes over from there.
//
// This is the editable companion to `ruler-guides.tsx`, which draws
// the load-time `DocumentHandle.rulerGuides` (read-only, no ids). To
// avoid double-drawing, the app registers EITHER this overlay (the
// editor) — which seeds its mirror from those same handle guides —
// and drops the read-only one. The static overlay stays for hosts
// that only display guides (the viewer).

import { useContextWorkspace } from "../catalog/binding-providers";
import { guideSpan } from "../cockpit/canvas-frame/page-layout";
import type { OverlayContribution, OverlayProps } from "../registries/overlay";
import { baseToPage, workspaceDocRect } from "../state/context-workspace";
import { guidePress, useOptionalGuideDrag } from "../state/guide-drag-context";
import {
  DIRECT_SELECT_TOOL_ID,
  SELECT_TOOL_ID,
  useOptionalTool,
} from "../state/tool-context";

/** Screen-space hit tolerance for grabbing a placed guide, px. The
 *  controller converts to doc-space via the camera so the grab zone
 *  is constant on screen across zoom (INV-6). */
const GUIDE_GRAB_PX = 4;

/** Extensions ADR 340 — the active edit context's own guides (a raster
 *  image's), drawn across ITS workspace in the same guide colour, each
 *  with a grab line that starts a move unless the context locked them. */
function WorkspaceGuides(props: OverlayProps) {
  const gd = useOptionalGuideDrag();
  const ctx = useContextWorkspace();
  if (!gd || !ctx || !ctx.workspace.guidesVisible) return null;
  const ws = ctx.workspace;
  const pr = props.pageRects.get(ws.pageId);
  if (!pr) return null;
  const area = workspaceDocRect(ws, pr);
  const inv = 1 / (props.camera.scale || 1);
  const grab = GUIDE_GRAB_PX * inv;
  const movingId =
    gd.drag?.kind === "move" && gd.drag.target === "workspace"
      ? gd.drag.guide?.id
      : null;
  return (
    <g data-workspace-guides="">
      {ws.guides.map((g) => {
        if (g.id === movingId) return null;
        const vertical = g.orientation === "vertical";
        const local = baseToPage(ws, vertical ? "x" : "y", g.position);
        const at = (vertical ? pr.x : pr.y) + local;
        const [x1, y1, x2, y2] = vertical
          ? [at, area.y, at, area.y + area.h]
          : [area.x, at, area.x + area.w, at];
        return (
          <g key={g.id}>
            <line
              data-workspace-guide={g.orientation}
              data-guide-position={g.position}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="var(--overlay-guide)"
              strokeWidth={1 * inv}
              strokeOpacity={0.9}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
            {!ws.guidesLocked && (
              <line
                data-workspace-guide-hit={g.orientation}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="transparent"
                strokeWidth={grab * 2}
                style={{
                  pointerEvents: "stroke",
                  cursor: vertical ? "ew-resize" : "ns-resize",
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.stopPropagation();
                  gd.beginMove(
                    {
                      id: g.id,
                      spreadId: "",
                      orientation: g.orientation,
                      pageId: ws.pageId,
                      position: local,
                    },
                    "workspace",
                    guidePress(e),
                  );
                }}
              />
            )}
          </g>
        );
      })}
    </g>
  );
}

function GuideOverlayRender(props: OverlayProps) {
  const gd = useOptionalGuideDrag();
  const tool = useOptionalTool()?.effectiveTool ?? SELECT_TOOL_ID;
  const selecting = tool === SELECT_TOOL_ID || tool === DIRECT_SELECT_TOOL_ID;
  // Guides are an editing aid: the overlay host hides them when the aid
  // is off or the view is a proof (state/editing-aids.ts).
  if (!gd) return null;

  const inv = 1 / (props.camera.scale || 1);
  const grab = GUIDE_GRAB_PX * inv;
  const { guides, drag, beginMove } = gd;
  // While THIS guide is being moved, hide its placed line — the
  // preview line below stands in for it.
  const movingId =
    drag?.kind === "move" && drag.target === "page" ? drag.guide?.id : null;

  return (
    <g>
      <WorkspaceGuides {...props} />
      {guides.map((guide) => {
        if (guide.id === movingId) return null;
        const pr = props.pageRects.get(guide.pageId);
        // Across its page, or its whole spread and the pasteboard for a
        // guide of the spread (engine ADR 1011, amendment 3).
        const span = guideSpan(
          props.pageRects,
          guide.pageId,
          guide.orientation,
          guide.spread,
        );
        if (!pr || !span) return null;
        const vertical = guide.orientation === "vertical";
        const at = (vertical ? pr.x : pr.y) + guide.position;
        const [x1, y1, x2, y2] = vertical
          ? [at, span.from, at, span.to]
          : [span.from, at, span.to, at];
        return (
          <g key={guide.id}>
            <line
              data-guide-overlay={guide.orientation}
              data-guide-spread={guide.spread ? "" : undefined}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="var(--overlay-guide)"
              strokeWidth={1 * inv}
              strokeOpacity={0.8}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
            {/* wider transparent grab line — starts a move drag.
                `pointerEvents: stroke` re-enables hit-testing on
                this line only (the host SVG is pointer-events:none),
                same affordance pattern as the resize handles. Only a
                selection tool takes a guide, and a locked one stays: any
                other press near a guide is the tool's (editor ADR 1260). */}
            {selecting && !guide.locked && (
              <line
                data-guide-hit={guide.orientation}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="transparent"
                strokeWidth={grab * 2}
                style={{
                  pointerEvents: "stroke",
                  cursor: vertical ? "ew-resize" : "ns-resize",
                  touchAction: "none",
                }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.stopPropagation();
                  beginMove(guide, "page", guidePress(e));
                }}
              />
            )}
          </g>
        );
      })}

      {/* Live preview — the line following the cursor during a drag.
          Drawn dashed when it would CANCEL on release (over the ruler,
          or off every page) so the cancel affordance reads. */}
      {drag && drag.previewPageId != null && drag.previewPosition != null
        ? renderPreview(props, drag)
        : null}
    </g>
  );
}

function renderPreview(
  props: OverlayProps,
  drag: NonNullable<ReturnType<typeof useOptionalGuideDrag>>["drag"],
) {
  if (!drag || drag.previewPageId == null || drag.previewPosition == null) {
    return null;
  }
  const pr = props.pageRects.get(drag.previewPageId);
  // A guide of the spread, moved or being made, previews across it.
  const span = guideSpan(
    props.pageRects,
    drag.previewPageId,
    drag.orientation,
    drag.kind === "move" ? drag.guide?.spread === true : drag.spread === true,
  );
  if (!pr || !span) return null;
  const inv = 1 / (props.camera.scale || 1);
  const willCancel = drag.overRuler;
  const dash = willCancel ? `${4 * inv} ${3 * inv}` : undefined;
  const vertical = drag.orientation === "vertical";
  const at = (vertical ? pr.x : pr.y) + drag.previewPosition;
  return (
    <line
      data-guide-preview={drag.orientation}
      data-gesture-preview="guide"
      x1={vertical ? at : span.from}
      y1={vertical ? span.from : at}
      x2={vertical ? at : span.to}
      y2={vertical ? span.to : at}
      stroke="var(--overlay-guide)"
      strokeWidth={1 * inv}
      strokeDasharray={dash}
      vectorEffect="non-scaling-stroke"
      pointerEvents="none"
    />
  );
}

export const guideOverlayContribution: OverlayContribution = {
  id: "paged.guide-overlay",
  render: GuideOverlayRender,
  // Just above the read-only ruler-guides (z 75) and page decorations,
  // below selection chrome (200+) — a quiet editable line, same band
  // as the static guides it supersedes.
  z: 80,
};
