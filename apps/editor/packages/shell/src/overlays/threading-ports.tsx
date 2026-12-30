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

// W2.9 — text-frame threading ports (TH-01…04, gestures.md §4.1.7 /
// VR-08).
//
// Renders the IN-port (top-left) and OUT-port (bottom-right) on the
// selection chrome of a SELECTED text frame, the InDesign threading
// affordance. Camera-constant size (kit overlay tokens), like the
// resize/rotate handles: positioned at the oriented bbox corners then
// scaled by `1/camera.scale` so the glyph stays a fixed screen size.
//
// Port states (the glyph each port shows). W3.A2: chain state is
// ENGINE TRUTH — read from `nextTextFrame` / `previousTextFrame` via
// `elementProperties`, so LOAD-TIME chains render correctly and undo /
// redo re-sync the ports:
//   - in-port  ▸  when the frame CONTINUES a chain (engine
//                 `previousTextFrame` non-empty); empty otherwise.
//   - out-port ▸  when the frame already HAS a next frame (engine
//                 `nextTextFrame` non-empty); a hollow arrow (the
//                 loadable affordance) otherwise; a red "+" OVERSET
//                 badge when the frame's story overflows.
//
// Interaction:
//   - a click on the out-port → load the threading cursor (TH start). The
//     headless ThreadingController's window listeners then resolve the
//     next click (link an empty frame / draw+link a new one). The port
//     STOPS propagation so the canvas doesn't also begin a gesture.
//   - a click on the in-port of a threaded frame → unlinkFrames (break
//     the incoming link). gestures.md gives the in-port the "break the
//     thread into me" semantics; an idle in-port is inert.
//
// Only text-frame selections render ports; other element kinds skip
// (a rectangle has no story to thread). Multi-selection skips too —
// threading is a single-frame affordance. Who fills a template in or looks
// at a document gets none: how text runs from frame to frame is the
// layout's, and a click on the in-port would break it.

import { useRef } from "react";

import type { ElementGeometryItem, Mutation } from "@paged-media/client";

import type { OverlayContribution, OverlayProps } from "../registries/overlay";
import { useCanvasClient } from "../state/canvas-client-context";
import { useSessionRole } from "../state/session-role";
import { useOptionalThreading } from "../state/threading-context";
import { useLiveGeometry } from "../state/use-live-geometry";

import { applyAffine } from "./affine";
import { HANDLE_HIT_PX, handlesOf } from "./handle-layout";
import { mutateReported } from "../state/mutate-reported";

/** Port box half-size in screen px (camera-constant). */
const PORT_PX = 9;
/** From the corner's handle to the port, along the frame's own axes: past
 *  the square the handle takes the pointer in, so the two never overlap
 *  (HT-07), wherever the handle stands. */
const PORT_OFFSET_PX = PORT_PX + HANDLE_HIT_PX / 2;
/** Screen px a press may travel and still be a click on the port. */
const CLICK_PX = 4;

function ThreadingPortsRender(props: OverlayProps) {
  const elementGeometry = useLiveGeometry();
  const threading = useOptionalThreading();
  const client = useCanvasClient();
  const role = useSessionRole();

  const unlink = (frameId: string) => {
    // The controller re-reads the selection's chain state off
    // `elementProperties` on the mutationApplied push, so the port
    // glyphs follow the unlink without a manual mirror update.
    const m: Mutation = { op: "unlinkFrames", args: { frame: frameId } };
    void mutateReported(client, m);
  };

  if (role === "filler" || role === "viewer") return null;
  // Threading is single-frame; skip multi-select and non-text kinds.
  if (!threading) return null;
  if (elementGeometry.length !== 1) return null;
  const item = elementGeometry[0];
  if (item.id.kind !== "textFrame") return null;

  // C-23 — see ThreadingController: threading ports are page-space
  // chrome, so a pasteboard frame draws none.
  const pr = item.pageId ? props.pageRects.get(item.pageId) : undefined;
  if (!pr) return null;

  const frameId = item.id.id;
  const inv = 1 / props.camera.scale;
  const [inX, inY] = portAt(item, "northWest", props.camera.scale);
  const [outX, outY] = portAt(item, "southEast", props.camera.scale);

  const continues = threading.continuesChain(frameId);
  const hasNext = threading.hasNext(frameId);
  const overset = threading.isOverset(frameId);
  const loadedFromThis = threading.loaded?.sourceFrameId === frameId;

  return (
    <>
      <Port
        cx={pr.x + inX}
        cy={pr.y + inY}
        inv={inv}
        filled={continues}
        kind="in"
        overset={false}
        active={false}
        // In-port breaks the incoming thread when the frame is threaded.
        onClick={continues ? () => unlink(frameId) : undefined}
      />
      <Port
        cx={pr.x + outX}
        cy={pr.y + outY}
        inv={inv}
        filled={hasNext}
        kind="out"
        overset={overset}
        active={loadedFromThis}
        onClick={() =>
          threading.loadCursor({
            sourceFrameId: frameId,
            // Non-null by the `pr` guard above — a port only renders
            // for a page-owned frame.
            sourcePageId: item.pageId ?? null,
          })
        }
      />
    </>
  );
}

/** A port's centre on the page: outward from the corner handle `corner`
 *  along the frame's own axes, so a turned frame's ports turn with it. */
function portAt(
  item: ElementGeometryItem,
  corner: "northWest" | "southEast",
  scale: number,
): readonly [number, number] {
  const handle = handlesOf(item, scale).find((h) => h.name === corner)!;
  const sign = corner === "northWest" ? -1 : 1;
  const [ox, oy] = applyAffine(item.itemTransform, 0, 0);
  const out = (x: number, y: number): readonly [number, number] => {
    const [ax, ay] = applyAffine(item.itemTransform, x, y);
    const length = Math.hypot(ax - ox, ay - oy) || 1;
    const by = (sign * PORT_OFFSET_PX) / scale / length;
    return [(ax - ox) * by, (ay - oy) * by];
  };
  const [ax, ay] = out(1, 0);
  const [bx, by] = out(0, 1);
  return [handle.at[0] + ax + bx, handle.at[1] + ay + by];
}

interface PortSpec {
  cx: number;
  cy: number;
  inv: number;
  /** Chain glyph: filled ▸ when the port participates in a chain. */
  filled: boolean;
  kind: "in" | "out";
  /** Out-port only: paint the red "+" overset badge. */
  overset: boolean;
  /** This out-port is the loaded-cursor source (highlight). */
  active: boolean;
  /** What a click on the port does; none ⇒ inert. */
  onClick?: () => void;
}

/** A port acts when a primary press on it is let go there: a press that
 *  slides away (a hand reaching for the corner beside it) does nothing. It
 *  keeps the pointer from the canvas, which would begin a marquee, and from
 *  a loaded thread, which would take the press for a drop. */
function Port({
  cx,
  cy,
  inv,
  filled,
  kind,
  overset,
  active,
  onClick,
}: PortSpec) {
  const pressed = useRef<{ id: number; x: number; y: number } | null>(null);
  const s = PORT_PX;
  const fill = overset
    ? "var(--status-error)"
    : filled || active
      ? "var(--overlay-selection)"
      : "white";
  const ink = overset ? "white" : "var(--overlay-selection)";
  return (
    <g
      data-thread-port={kind}
      data-thread-state={
        overset ? "overset" : filled ? "chained" : active ? "loaded" : "empty"
      }
      transform={`translate(${cx}, ${cy}) scale(${inv})`}
      style={{ cursor: "pointer", pointerEvents: "all" }}
      onPointerDown={
        onClick
          ? (e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.stopPropagation();
              pressed.current = {
                id: e.pointerId,
                x: e.clientX,
                y: e.clientY,
              };
            }
          : undefined
      }
      onPointerUp={
        onClick
          ? (e) => {
              const from = pressed.current;
              pressed.current = null;
              if (!from || from.id !== e.pointerId) return;
              e.stopPropagation();
              const travel = Math.hypot(e.clientX - from.x, e.clientY - from.y);
              if (travel <= CLICK_PX) onClick();
            }
          : undefined
      }
    >
      <rect
        x={-s}
        y={-s}
        width={s * 2}
        height={s * 2}
        fill={fill}
        stroke="var(--overlay-selection)"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      {overset ? (
        // Overset badge: a red "+" inside the out-port.
        <path
          d={`M ${-s * 0.5} 0 H ${s * 0.5} M 0 ${-s * 0.5} V ${s * 0.5}`}
          stroke={ink}
          strokeWidth={1.6}
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
      ) : (
        // Chain arrow ▸ (points "out" of the frame for both ports).
        <path
          d={`M ${-s * 0.35} ${-s * 0.45} L ${s * 0.4} 0 L ${-s * 0.35} ${s * 0.45} Z`}
          fill={filled || active ? "white" : ink}
          stroke="none"
        />
      )}
    </g>
  );
}

export const threadingPortsContribution: OverlayContribution = {
  id: "paged.threading-ports",
  render: ThreadingPortsRender,
  // Above the resize handles (z 300) / rotate handle (z 310) so the
  // ports are always clickable on top of the chrome.
  z: 320,
};
