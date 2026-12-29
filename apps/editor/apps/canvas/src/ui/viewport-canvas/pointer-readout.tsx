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

// The readout beside the pointer while a press moves, resizes or turns the
// selection (TRN-004, editor ADR 1260): X and Y, W and H, or the angle. The
// lengths are the control bar's own (`usePagePosition`, about the same
// reference point, in the document's unit), so the two never disagree.

import {
  heldPressOf,
  useEditorScope,
  useReferencePoint,
} from "@paged-media/shell";
import {
  defineMessages,
  formatFixed,
  t,
  useStrings,
} from "@paged-media/strings";
import { formatLength, useDocumentUnit } from "@paged-media/ui";
import { useRef, useState } from "react";

import {
  axisValue,
  GEOMETRY,
  type GeometryAxis,
} from "../../control-bar/geometry";
import { usePagePosition } from "../../panels/geometry/page-position";
import { pointerReadoutStyle } from "./styles";

const M = defineMessages("app.pointerReadout", {
  locked: "Locked",
});

/** What a press on the selection changes: where it is, or how large. */
export type LiveReadoutKind = "place" | "size";

/** What a gesture on whole items reads out; null for one inside a frame. */
export function readoutOf(gesture: string): LiveReadoutKind | null {
  if (gesture === "translate") return "place";
  return gesture === "resize" || gesture === "scale" ? "size" : null;
}

/** Screen px from the pointer to its readout, and the room a readout needs:
 *  nearer to the right or bottom edge it sits on the pointer's other side. */
const OFFSET = 14;
const ROOM: readonly [number, number] = [190, 40];

function LiveReadout({ kind }: { kind: LiveReadoutKind }) {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const { origin } = useReferencePoint();
  const at = usePagePosition().readout(origin);
  if (!at) return null;
  const say = (axis: GeometryAxis) =>
    `${strings.t(GEOMETRY[axis])} ${formatLength(axisValue(at, axis) ?? 0, unit)}`;
  return kind === "place"
    ? `${say("x")}  ${say("y")}`
    : `${say("w")}  ${say("h")}`;
}

/** The readout, and what shows and hides it. Only its beginning and its end
 *  render: a move writes its place (and the angle) onto the element. */
export function usePointerReadout() {
  const ref = useRef<HTMLDivElement | null>(null);
  const angleRef = useRef<HTMLSpanElement | null>(null);
  const [kind, setKind] = useState<LiveReadoutKind | null>(null);
  const held = heldPressOf(useEditorScope());

  const place = (x: number, y: number) => {
    const el = ref.current;
    if (!el) return;
    const host = el.parentElement;
    const beside = (v: number, room: number, size: number) =>
      size > 0 && v + room > size
        ? `calc(${v - OFFSET}px - 100%)`
        : `${v + OFFSET}px`;
    el.style.transform = `translate(${beside(x, ROOM[0], host?.clientWidth ?? 0)}, ${beside(y, ROOM[1], host?.clientHeight ?? 0)})`;
    el.hidden = false;
  };

  return {
    /** The selection's X and Y, or W and H, beside the pointer at `(x, y)`
     *  of the viewport. */
    showLive(next: LiveReadoutKind, x: number, y: number) {
      setKind(next);
      held.set(next === "place" ? "move" : "resize");
      place(x, y);
    },
    /** The angle a rotation about `pivot` has turned by. */
    showAngle(
      pivot: readonly [number, number],
      from: readonly [number, number],
      to: readonly [number, number],
      shift: boolean,
      x: number,
      y: number,
    ) {
      held.set("rotate");
      const el = angleRef.current;
      if (!el) return;
      let deg =
        ((Math.atan2(to[1] - pivot[1], to[0] - pivot[0]) -
          Math.atan2(from[1] - pivot[1], from[0] - pivot[0])) *
          180) /
        Math.PI;
      deg = ((((deg + 180) % 360) + 360) % 360) - 180;
      if (shift) deg = Math.round(deg / 15) * 15;
      el.textContent = `${formatFixed(deg, 1)}°`;
      place(x, y);
    },
    /** That the drag moves nothing: what it took is locked. */
    showLocked(x: number, y: number) {
      const el = angleRef.current;
      if (!el) return;
      el.textContent = t(M.locked);
      place(x, y);
    },
    hide() {
      if (ref.current) ref.current.hidden = true;
      if (angleRef.current) angleRef.current.textContent = "";
      setKind(null);
      held.set(null);
    },
    element: (
      <div
        ref={ref}
        hidden
        data-pointer-readout={kind ?? "angle"}
        style={pointerReadoutStyle}
      >
        {kind ? <LiveReadout kind={kind} /> : null}
        <span ref={angleRef} data-rotate-readout="" aria-live="polite" />
      </div>
    ),
  };
}
