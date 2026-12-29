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

// Gallery pixel-parity — the kit Smart Dial's MICRO row
// (brand kit smart-dial.jsx, `micro` mode): a 26px rotary arc +
// label + editable tabular value with unit, one row. Ported as a
// controlled component; drag (vertical) adjusts, Shift = fine,
// Alt = coarse, wheel steps, click value to type. Disabled renders
// at 45%.
//
// The typed value is the ONE numeric field (`./NumericField`): the same
// expressions, units, errors and Escape as every other number. A drag shows
// its live angle on the dial and in `onChange`, and commits once, on
// release (one drag is one undo step).
//
// StrictMode-safe dragging: pointer capture on the dial element —
// no window listeners registered inside pointerdown.
//
// The wheel and the arrow keys act on a FOCUSED dial only (Direct Layout
// 11.18): a panel scrolled past an unfocused dial keeps its value, and the
// page scrolls. A burst of wheel ticks or key steps previews through
// `onChange` and commits ONCE, when the burst settles (`DIAL_SETTLE_MS`
// without another step) or the dial loses focus: one burst, one undo step.
// The dial is a `slider` (value, bounds and the value with its unit as
// text); the typed value stays the complete keyboard alternative.

import { useStrings, formatFixed } from "@paged-media/strings";
import { INPUT } from "../messages";
import { NumericField } from "./NumericField";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

// Polar helper — angle in degrees measured CLOCKWISE from top.
function pol(cx: number, cy: number, r: number, a: number): [number, number] {
  const t = (a * Math.PI) / 180;
  return [cx + r * Math.sin(t), cy - r * Math.cos(t)];
}
function arc(cx: number, cy: number, r: number, a0: number, a1: number) {
  const [x0, y0] = pol(cx, cy, r, a0);
  const [x1, y1] = pol(cx, cy, r, a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
/** The drawing's side, its middle and its radius, px. */
const SIZE = 28;
const MID = SIZE / 2;
const R = 12;
const ring = `M ${MID - R} ${MID} A ${R} ${R} 0 1 1 ${MID + R} ${MID} A ${R} ${R} 0 1 1 ${MID - R} ${MID}`;
const START = 225;
/** How long a wheel or key burst waits for another step before it commits. */
export const DIAL_SETTLE_MS = 400;
const SWEEP = 270; // 90° gap centred at the bottom

export interface SmartDialMicroProps {
  label: string;
  /** `null` = mixed (em-dash value). */
  value: number | null;
  min: number;
  max: number;
  unit?: string;
  precision?: number;
  /** Show a leading "+" on positive values (rotation). */
  signed?: boolean;
  disabled?: boolean;
  onChange?: (value: number) => void;
  onCommit?: (value: number) => void;
}

export function SmartDialMicro({
  label,
  value,
  min,
  max,
  unit = "",
  precision = 0,
  signed,
  disabled,
  onChange,
  onCommit,
}: SmartDialMicroProps) {
  const strings = useStrings();
  const inert = disabled || onChange == null;
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  const fmt = (v: number) => formatFixed(v, precision ?? 0, strings.locale);

  const [editing, setEditing] = useState(false);
  // The angle a drag has reached, shown until the commit re-reads.
  const [live, setLive] = useState<number | null>(null);
  const dragRef = useRef<{ y0: number; v0: number; last: number } | null>(null);

  const v = live ?? value ?? 0;
  const fr = (v - min) / (max - min);
  // A value that covers the whole circle is an angle: a hand on a face, 0°
  // to the right, clockwise as the angle grows, as the object turns.
  const turn = max - min === 360;
  const hand = turn
    ? pol(MID, MID, R - 3, 90 + v)
    : pol(MID, MID, R, START + Math.max(0.001, fr) * SWEEP);

  const onPointer = (
    kind: "down" | "move" | "up",
    e: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (inert) return;
    if (kind === "down") {
      e.preventDefault();
      // A press focuses the dial (the wheel and the keys then reach it).
      e.currentTarget.focus();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = { y0: e.clientY, v0: v, last: v };
    } else if (kind === "move") {
      const drag = dragRef.current;
      if (!drag) return;
      const mult = e.shiftKey ? 0.25 : e.altKey ? 4 : 1;
      const next = clamp(
        drag.v0 + (-(e.clientY - drag.y0) / 120) * (max - min) * mult,
      );
      drag.last = next;
      setLive(next);
      onChange?.(next);
    } else {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      setLive(null);
      if (drag.last !== drag.v0) onCommit?.(clamp(drag.last));
    }
  };

  // Wheel steps need a non-passive listener (preventDefault).
  const dialRef = useRef<HTMLDivElement | null>(null);
  // A burst of wheel ticks or key steps: where it started, where it is,
  // and the timer that commits it once it settles.
  const burstRef = useRef<{
    v0: number;
    last: number;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const settle = () => {
    const burst = burstRef.current;
    if (!burst) return;
    burstRef.current = null;
    if (burst.timer !== null) clearTimeout(burst.timer);
    setLive(null);
    if (burst.last !== burst.v0) onCommit?.(clamp(burst.last));
  };
  const stepBy = (delta: number) => {
    const burst = burstRef.current ?? { v0: v, last: v, timer: null };
    burstRef.current = burst;
    const next = clamp(burst.last + delta);
    burst.last = next;
    setLive(next);
    onChange?.(next);
    if (burst.timer !== null) clearTimeout(burst.timer);
    burst.timer = setTimeout(settle, DIAL_SETTLE_MS);
  };
  // The step reads the dial's current value and handlers; the listener
  // stays attached for as long as the dial is live.
  const onWheel = useEffectEvent((e: WheelEvent) => {
    // Scrolling past a dial that is not focused scrolls the panel.
    if (document.activeElement !== dialRef.current) return;
    e.preventDefault();
    const m = e.shiftKey ? 0.1 : e.altKey ? 10 : 1;
    stepBy(e.deltaY < 0 ? m : -m);
  });
  useEffect(() => {
    const el = dialRef.current;
    if (!el || inert) return;
    const listener = (e: WheelEvent) => onWheel(e);
    el.addEventListener("wheel", listener, { passive: false });
    return () => el.removeEventListener("wheel", listener);
  }, [inert]);
  // A burst still open when the dial goes away is committed, not lost.
  const settleOnUnmount = useEffectEvent(() => settle());
  useEffect(() => () => settleOnUnmount(), []);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (inert) return;
    const m = e.shiftKey ? 0.1 : e.altKey ? 10 : 1;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") stepBy(m);
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") stepBy(-m);
    else if (e.key === "Home") stepBy(min - (burstRef.current?.last ?? v));
    else if (e.key === "End") stepBy(max - (burstRef.current?.last ?? v));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const shown = (n: number) => (signed && n > 0 ? "+" : "") + fmt(n);

  return (
    <div
      data-smart-dial={label}
      data-seam={inert ? "true" : undefined}
      // A disabled seam dial isn't "mixed" — only a live dial with
      // an unresolved value carries the sentinel.
      data-mixed={!inert && value === null ? "" : undefined}
      className="pg-field"
    >
      <span className="pg-field-name" aria-hidden="true">
        {label}
      </span>
      <div className="flex items-center gap-2">
        <div
          ref={dialRef}
          role="slider"
          tabIndex={inert ? -1 : 0}
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value === null && live === null ? undefined : v}
          aria-valuetext={
            value === null && live === null ? undefined : `${shown(v)}${unit}`
          }
          aria-disabled={inert || undefined}
          onKeyDown={onKeyDown}
          onBlur={settle}
          onPointerDown={(e) => onPointer("down", e)}
          onPointerMove={(e) => onPointer("move", e)}
          onPointerUp={(e) => onPointer("up", e)}
          onPointerCancel={(e) => onPointer("up", e)}
          title={inert ? undefined : strings.t(INPUT.dragToAdjust)}
          className="size-7 shrink-0"
          style={{
            cursor: inert ? "default" : "ns-resize",
            touchAction: "none",
          }}
        >
          <svg
            width={SIZE}
            height={SIZE}
            aria-hidden="true"
            style={{ display: "block", opacity: disabled ? 0.45 : 1 }}
          >
            <path
              d={turn ? ring : arc(MID, MID, R, START, START + SWEEP)}
              fill={turn ? "var(--pg-field)" : "none"}
              stroke="var(--pg-field-outline)"
              strokeWidth={turn ? 1 : 3}
              strokeLinecap="round"
            />
            {value !== null && (
              <>
                {turn ? (
                  <line
                    x1={MID}
                    y1={MID}
                    x2={hand[0]}
                    y2={hand[1]}
                    stroke="var(--pg-text-primary)"
                    strokeWidth={1.5}
                    strokeLinecap="round"
                  />
                ) : (
                  <path
                    d={arc(
                      MID,
                      MID,
                      R,
                      START,
                      START + Math.max(0.001, fr) * SWEEP,
                    )}
                    fill="none"
                    stroke="var(--pg-text-primary)"
                    strokeWidth={3}
                    strokeLinecap="round"
                  />
                )}
                <circle
                  cx={hand[0]}
                  cy={hand[1]}
                  r={3}
                  fill="var(--pg-text-primary)"
                />
              </>
            )}
          </svg>
        </div>
        {editing && !inert ? (
          <div className="min-w-0 flex-1">
            <NumericField
              autoFocus
              value={value}
              suffix={unit || undefined}
              min={min}
              max={max}
              precision={precision}
              aria-label={label}
              onCommit={(next) => {
                onChange?.(next);
                onCommit?.(next);
              }}
              onEditEnd={() => setEditing(false)}
            />
          </div>
        ) : (
          <button
            type="button"
            disabled={inert}
            onClick={() => {
              if (inert || value === null) return;
              setEditing(true);
            }}
            className="pg-input min-w-0 flex-1 cursor-text text-start tabular-nums"
          >
            {value === null && live === null ? "—" : `${shown(v)}${unit}`}
          </button>
        )}
      </div>
    </div>
  );
}
