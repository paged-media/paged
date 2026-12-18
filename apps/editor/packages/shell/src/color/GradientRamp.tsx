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

// Concept 2 — the gradient ramp: a pure presentational + interactive
// component over the protocol-25 stop detail. Lives in shell (no ui
// dependency — shell cannot import ui) so both the FillStrokeCluster
// chips (readOnly) and the app's gradient editor reuse it.
//
// Stops carry the swatch REF as identity (gradients reference
// swatches, never inline colours — concept C7); `resolvedRgbHex` is
// only the painted preview. Thumbs drag along the track; midpoint
// diamonds sit between adjacent stops. All positions are 0..=100
// (the wire's locationPct/midpointPct units).

import { useStrings } from "@paged-media/strings";
import { SURFACE } from "../messages";
import { useRef, type CSSProperties, type PointerEvent } from "react";

export interface RampStop {
  stopColorRef: string;
  resolvedRgbHex: string;
  locationPct: number;
  /** Blend midpoint toward the NEXT stop; null = 50 (linear). */
  midpointPct: number | null;
  /** Engine ADR 1007 — the stop's opacity (0..100); null/absent = 100. */
  opacityPct?: number | null;
  /** Engine ADR 1007 — the stop's own colour (then `stopColorRef` is
   *  ""); null/absent = the swatch. */
  color?: { space: string; value: number[] } | null;
}

/** A stop's colour with its opacity, as CSS (`#rrggbbaa` when it is less
 *  than opaque). */
function stopCss(s: RampStop): string {
  const o = s.opacityPct;
  if (o === null || o === undefined || o >= 100) return s.resolvedRgbHex;
  const a = Math.round((Math.max(0, o) / 100) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${s.resolvedRgbHex.slice(0, 7)}${a}`;
}

export interface GradientRampProps {
  stops: RampStop[];
  /** "linear" | "radial" — affects the preview painting only. */
  kind?: string;
  selectedIndex?: number | null;
  readOnly?: boolean;
  height?: number;
  onSelectStop?: (index: number) => void;
  onMoveStop?: (index: number, locationPct: number) => void;
  onMoveMidpoint?: (index: number, midpointPct: number) => void;
  /** Click on empty track — add a stop at that location. */
  onAddStop?: (locationPct: number) => void;
  onCommit?: () => void;
  /** The swatch's name for a stop's ref (R13, ADR 254): a stop handle is
   *  titled "Brand red at 40%", never by the swatch's id. */
  stopName?: (stopColorRef: string) => string | undefined;
}

/** A stop's swatch in words: the name the caller knows, else the ref's
 *  last segment ("Color/Black" → "Black"), never the bare id path. */
function stopLabel(
  ref: string,
  nameOf?: (ref: string) => string | undefined,
): string {
  const named = nameOf?.(ref);
  if (named) return named;
  const tail = ref.slice(ref.lastIndexOf("/") + 1);
  return tail.startsWith("$ID/") ? tail.slice(4) : tail || ref;
}

/** CSS background for a stop list (shared with the chips). */
export function rampCss(stops: RampStop[], kind?: string): string {
  if (stops.length === 0) return "var(--chrome-divider)";
  const ordered = [...stops].sort((a, b) => a.locationPct - b.locationPct);
  const parts = ordered
    .map((s) => `${stopCss(s)} ${s.locationPct}%`)
    .join(", ");
  if (kind === "radial") return `radial-gradient(circle, ${parts})`;
  if (kind === "conic") return `conic-gradient(from 90deg, ${parts})`;
  return `linear-gradient(90deg, ${parts})`;
}

export function GradientRamp(props: GradientRampProps) {
  const strings = useStrings();
  const {
    stops,
    kind,
    selectedIndex,
    readOnly,
    onSelectStop,
    onMoveStop,
    onMoveMidpoint,
    onAddStop,
    onCommit,
  } = props;
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ type: "stop" | "mid"; index: number } | null>(null);

  const pctAt = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return Math.min(
      100,
      Math.max(0, ((clientX - rect.left) / rect.width) * 100),
    );
  };

  const onTrackPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (readOnly) return;
    // A click directly on the track (not a thumb) adds a stop.
    if (e.target === trackRef.current && onAddStop) {
      onAddStop(pctAt(e.clientX));
    }
  };

  const beginDrag =
    (type: "stop" | "mid", index: number) => (e: PointerEvent) => {
      if (readOnly) return;
      e.stopPropagation();
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      dragRef.current = { type, index };
      if (type === "stop") onSelectStop?.(index);
    };

  const onPointerMove = (e: PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const pct = pctAt(e.clientX);
    if (drag.type === "stop") onMoveStop?.(drag.index, pct);
    else {
      // Midpoint is RELATIVE to its segment: convert the absolute
      // track pct into 0..100 between stop i and i+1.
      const ordered = [...stops].sort((a, b) => a.locationPct - b.locationPct);
      const a = ordered[drag.index]?.locationPct ?? 0;
      const b = ordered[drag.index + 1]?.locationPct ?? 100;
      const span = Math.max(1e-3, b - a);
      const rel = Math.min(95, Math.max(5, ((pct - a) / span) * 100));
      onMoveMidpoint?.(drag.index, rel);
    }
  };

  const endDrag = () => {
    if (dragRef.current) {
      dragRef.current = null;
      onCommit?.();
    }
  };

  const ordered = [...stops].sort((a, b) => a.locationPct - b.locationPct);
  const height = props.height ?? 16;

  return (
    <div
      style={{ position: "relative", padding: readOnly ? 0 : "0 0 14px 0" }}
      data-gradient-ramp={readOnly ? "chip" : "ready"}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
    >
      <div
        ref={trackRef}
        onPointerDown={onTrackPointerDown}
        style={{
          height,
          borderRadius: 3,
          border: "1px solid var(--chrome-divider)",
          background: rampCss(stops, kind),
          cursor: readOnly ? "default" : "copy",
        }}
      />
      {!readOnly &&
        ordered.map((s, i) => (
          <button
            key={`stop-${i}`}
            type="button"
            data-ramp-stop={i}
            data-selected={selectedIndex === i ? "true" : undefined}
            title={strings.t(SURFACE.stopAt, {
              stop: stopLabel(s.stopColorRef, props.stopName),
              location: s.locationPct.toFixed(0),
            })}
            onPointerDown={beginDrag("stop", i)}
            // Enter or Space on a focused stop selects it, as a press does.
            onClick={() => onSelectStop?.(i)}
            aria-pressed={onSelectStop ? selectedIndex === i : undefined}
            style={{
              ...thumbStyle,
              left: `calc(${s.locationPct}% - 5px)`,
              top: height + 1,
              background: s.resolvedRgbHex,
              outline:
                selectedIndex === i
                  ? "2px solid var(--chrome-slot-active)"
                  : undefined,
            }}
          />
        ))}
      {!readOnly &&
        ordered.slice(0, -1).map((s, i) => {
          const next = ordered[i + 1];
          const mid = s.midpointPct ?? 50;
          const abs =
            s.locationPct + ((next.locationPct - s.locationPct) * mid) / 100;
          return (
            <button
              key={`mid-${i}`}
              type="button"
              data-ramp-midpoint={i}
              title={strings.t(SURFACE.midpoint, { location: mid.toFixed(0) })}
              onPointerDown={beginDrag("mid", i)}
              style={{
                ...midStyle,
                left: `calc(${abs}% - 4px)`,
                top: -5,
              }}
            />
          );
        })}
    </div>
  );
}

const thumbStyle: CSSProperties = {
  position: "absolute",
  width: 10,
  height: 10,
  borderRadius: 2,
  border: "1px solid var(--chrome-slot-active)",
  padding: 0,
  cursor: "ew-resize",
};

const midStyle: CSSProperties = {
  position: "absolute",
  width: 8,
  height: 8,
  transform: "rotate(45deg)",
  background: "var(--elevated)",
  border: "1px solid var(--muted-fg)",
  padding: 0,
  cursor: "ew-resize",
};
