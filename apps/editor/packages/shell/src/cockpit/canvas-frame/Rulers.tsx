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

// Cockpit — the canvas rulers (kit canvas.jsx HRuler + the sticky
// left strip). REAL: marks are document-space coordinates mapped
// through the live camera (scale + translate), so they track zoom
// and pan like a DTP ruler must.
//
// W2.8 — each ruler strip is also a GUIDE hit zone: a pointer-down
// anywhere on the strip drags a new guide out onto the canvas (GD-01).
// HRuler → horizontal guides, VRulerStrip → vertical, matching
// InDesign. Works with ANY active tool (no tool switch) — the strip
// captures the pointer-down before it reaches the viewport / tool
// spine. The controller (GuideDragController) tracks the rest of the
// drag and commits on release; here we only START it.
//
// What they count from and in is `ruler-frame.ts`: the spread in view, in
// the display unit, or the active edit context's workspace.

import type { CSSProperties } from "react";

import { useStrings } from "@paged-media/strings";
import { decimalSeparator } from "@paged-media/ui";

import { useCamera } from "../../state/camera-context";
import {
  guidePress,
  useOptionalGuideDrag,
} from "../../state/guide-drag-context";
import { zoomTier } from "../../state/semantic-zoom";
import { runsOf, useRulerFrame } from "./ruler-frame";
import {
  RULER_LABEL_INSET,
  rulerRunMarks,
  rulerRunTicks,
  type RulerMark,
} from "./ruler-marks";

/** Both rulers' marks and ticks, through the live camera. */
function useRuler(axis: "x" | "y"): {
  marks: RulerMark[];
  ticks: number[];
  fine: boolean;
  unitName: string;
  workspace: boolean;
} {
  const { camera, viewportSize } = useCamera();
  const decimal = decimalSeparator(useStrings().locale);
  const frame = useRulerFrame();
  const runs = runsOf(frame, camera, viewportSize)[axis];
  const scale = camera.scale * frame.ptPerUnit;
  // Semantic zoom: zoomed in to detail, the ticks between the labelled
  // marks are finer (editor ADR "Page lenses and semantic zoom").
  const fine = zoomTier(camera.scale) === "detail";
  return {
    // Labels thinned so the widest one in view fits between two marks
    // (UX audit F-31, ADR 263).
    marks: rulerRunMarks(scale, runs, frame.unit, decimal),
    ticks: rulerRunTicks(scale, runs, fine, frame.unit),
    fine,
    unitName: frame.unitName,
    workspace: frame.unit === null,
  };
}

export function HRuler() {
  const guideDrag = useOptionalGuideDrag();
  const { marks, ticks, fine, unitName, workspace } = useRuler("x");
  return (
    <div style={topRowStyle}>
      <span data-ruler-corner="" style={cornerStyle}>
        {unitName}
      </span>
      <div
        data-h-ruler
        data-ruler-unit={workspace ? unitName : undefined}
        onPointerDown={
          guideDrag
            ? (e) => {
                // GD-01 — drag a HORIZONTAL guide out of the top ruler.
                if (e.button !== 0) return;
                e.preventDefault();
                guideDrag.beginCreate(
                  "horizontal",
                  workspace ? "workspace" : "page",
                  guidePress(e),
                );
              }
            : undefined
        }
        style={{
          flex: 1,
          minWidth: 0,
          position: "relative",
          overflow: "hidden",
          cursor: guideDrag ? "ns-resize" : undefined,
          touchAction: guideDrag ? "none" : undefined,
        }}
      >
        {ticks.map((px) => (
          <div
            key={`minor:${px}`}
            data-ruler-minor={fine ? "fine" : ""}
            style={{
              position: "absolute",
              left: px,
              bottom: 0,
              height: 5,
              borderLeft: "1px solid var(--chrome-divider)",
            }}
          />
        ))}
        {marks.map((m) => (
          <div
            key={m.value}
            data-ruler-mark={m.value}
            style={{
              position: "absolute",
              left: m.px,
              top: 0,
              bottom: 0,
              borderLeft: "1px solid var(--chrome-divider)",
            }}
          >
            {m.label !== null && (
              <span
                data-ruler-label
                style={{ ...labelStyle, left: RULER_LABEL_INSET, top: 3 }}
              >
                {m.label}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The 22px vertical strip down the canvas's left edge, its numbers turned
 *  along it. */
export function VRulerStrip() {
  const guideDrag = useOptionalGuideDrag();
  const { marks, ticks, fine, unitName, workspace } = useRuler("y");
  return (
    <div
      data-v-ruler
      data-ruler-unit={workspace ? unitName : undefined}
      onPointerDown={
        guideDrag
          ? (e) => {
              // GD-01 — drag a VERTICAL guide out of the left ruler.
              if (e.button !== 0) return;
              e.preventDefault();
              guideDrag.beginCreate(
                "vertical",
                workspace ? "workspace" : "page",
                guidePress(e),
              );
            }
          : undefined
      }
      style={{
        width: RULER_PX,
        position: "relative",
        background: "var(--pg-frame)",
        borderRight: "1px solid var(--chrome-border)",
        overflow: "hidden",
        flexShrink: 0,
        cursor: guideDrag ? "ew-resize" : undefined,
        touchAction: guideDrag ? "none" : undefined,
      }}
    >
      {ticks.map((px) => (
        <div
          key={`minor:${px}`}
          data-ruler-minor={fine ? "fine" : ""}
          style={{
            position: "absolute",
            top: px,
            right: 0,
            width: 5,
            borderTop: "1px solid var(--chrome-divider)",
          }}
        />
      ))}
      {marks.map((m) => (
        <div
          key={`${m.run}:${m.value}`}
          data-ruler-mark={m.value}
          style={{
            position: "absolute",
            top: m.px,
            left: 0,
            right: 0,
            borderTop: "1px solid var(--chrome-divider)",
          }}
        >
          {m.label !== null && (
            <span
              data-ruler-label
              style={{
                ...labelStyle,
                top: RULER_LABEL_INSET,
                left: 3,
                writingMode: "vertical-rl",
              }}
            >
              {m.label}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** A ruler's depth. */
const RULER_PX = 22;

const topRowStyle: CSSProperties = {
  display: "flex",
  flexShrink: 0,
  height: RULER_PX,
  boxSizing: "border-box",
  background: "var(--pg-frame)",
  borderBottom: "1px solid var(--chrome-border)",
};

/** Where the two meet: what they count in. */
const cornerStyle: CSSProperties = {
  width: RULER_PX,
  flexShrink: 0,
  boxSizing: "border-box",
  borderRight: "1px solid var(--chrome-border)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  overflow: "hidden",
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-muted-fg)",
};

const labelStyle: CSSProperties = {
  position: "absolute",
  fontFamily: "var(--font-value)",
  fontVariantNumeric: "tabular-nums",
  fontSize: "var(--dock-text-2)",
  lineHeight: 1.2,
  color: "var(--pg-muted-fg)",
  whiteSpace: "nowrap",
};
