/*
 * This file is part of paged (https://paged.media).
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

// THE SAMPLE STROKE of Brush Settings: the next stroke drawn small, an
// S-curve whose simulated pen pressure rises and falls, dabbed at the
// brush's spacing, with the tip's angle and roundness, and with what the
// enabled panes do to each dab (size and angle jitter and their pressure
// or fade control, scattering and its count, transfer's opacity). It is
// a picture of the settings, drawn here and nowhere else: nothing is
// painted on the page. The engine freezes the same settings into a
// stroke when it begins.

import { useId } from "react";

import type { BrushDynamics, JitterSetting } from "../brush-dynamics";
import type { BrushParams } from "../engine";
import { fnv1a32Utf16 } from "@paged-media/helpers";

export interface SampleDab {
  x: number;
  y: number;
  /** Radius along the tip's axis and across it. */
  rx: number;
  ry: number;
  angle: number;
  opacity: number;
}

const SAMPLE_W = 240;
const SAMPLE_H = 56;

/** A deterministic random sequence, so the sample stands still. */
function sequence(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A dynamic's control at pressure `p` on dab `i`: 1 when off. */
function controlled(j: JitterSetting, p: number, i: number): number {
  const lo = j.minimum;
  switch (j.control) {
    case "pressure":
      return lo + (1 - lo) * p;
    case "fade":
      return lo + (1 - lo) * Math.max(0, 1 - i / Math.max(1, j.fadeSteps));
    default:
      return 1;
  }
}

/** The dabs of the sample stroke, in the sample's own pixels. */
export function sampleDabs(
  brush: Pick<BrushParams, "size" | "spacing" | "opacity">,
  d: BrushDynamics,
  width = SAMPLE_W,
  height = SAMPLE_H,
): SampleDab[] {
  const rand = sequence(7);
  const dia = Math.max(4, Math.min(height * 0.45, brush.size));
  const step = Math.max(
    1,
    (d.tip.spacingEnabled ? Math.max(0.01, brush.spacing) : 0.25) * dia,
  );
  const margin = dia / 2 + 2;
  const amp = Math.max(0, height / 2 - dia / 2 - 2) * 0.6;
  const at = (u: number): [number, number] => [
    margin + (width - 2 * margin) * u,
    height / 2 + amp * Math.sin(2 * Math.PI * u),
  ];
  const dabs: SampleDab[] = [];
  let [px, py] = at(0);
  let travelled = step;
  for (let k = 0; k <= 600; k++) {
    const u = k / 600;
    const [x, y] = at(u);
    travelled += Math.hypot(x - px, y - py);
    [px, py] = [x, y];
    if (travelled < step) continue;
    travelled = 0;
    const i = dabs.length;
    const p = Math.max(0.05, Math.sin(Math.PI * u));
    const [nx, ny] = (() => {
      const [x2, y2] = at(Math.min(1, u + 0.001));
      const len = Math.hypot(x2 - x, y2 - y) || 1;
      return [(x2 - x) / len, (y2 - y) / len];
    })();
    let size = 1;
    let angle = d.tip.angle;
    if (d.shape.enabled) {
      size =
        controlled(d.shape.size, p, i) * (1 - d.shape.size.jitter * rand());
      size = Math.max(d.shape.minDiameter * 0.5, size);
      angle += d.shape.angle.jitter * 360 * (rand() - 0.5);
    }
    let opacity = brush.opacity;
    if (d.transfer.enabled)
      opacity *=
        controlled(d.transfer.opacity, p, i) *
        (1 - d.transfer.opacity.jitter * rand());
    const rx = Math.max(0.5, (dia / 2) * size);
    const ry = Math.max(0.5, rx * d.tip.roundness);
    const place = (ox: number, oy: number) =>
      dabs.push({ x: x + ox, y: y + oy, rx, ry, angle, opacity });
    if (!d.scatter.enabled) {
      place(0, 0);
      continue;
    }
    const s = d.scatter;
    const count = Math.max(
      1,
      Math.round(s.count * (1 - s.countJitter.jitter * rand())),
    );
    const spread = s.amount.jitter * dia * controlled(s.amount, p, i);
    for (let c = 0; c < count; c++) {
      const across = spread * (rand() * 2 - 1);
      const along = s.bothAxes ? spread * (rand() * 2 - 1) : 0;
      place(-ny * across + nx * along, nx * across + ny * along);
    }
  }
  return dabs;
}

/** A short key of the dabs: changes when the picture does. */
export function sampleKey(dabs: readonly SampleDab[]): string {
  const text = dabs
    .map((d) =>
      [d.x, d.y, d.rx, d.ry, d.angle, d.opacity]
        .map((v) => Math.round(v * 10))
        .join(","),
    )
    .join(";");
  return `${dabs.length}:${fnv1a32Utf16(text).toString(36)}`;
}

export function SampleStroke({
  brush,
  dynamics,
  label,
}: {
  brush: Pick<BrushParams, "size" | "spacing" | "opacity" | "hardness">;
  dynamics: BrushDynamics;
  label: string;
}) {
  const id = useId();
  const dabs = sampleDabs(brush, dynamics);
  const soft = dynamics.bitmap
    ? 100
    : Math.round(Math.min(1, Math.max(0, brush.hardness)) * 100);
  return (
    <svg
      width="100%"
      height={SAMPLE_H}
      viewBox={`0 0 ${SAMPLE_W} ${SAMPLE_H}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={label}
      data-brush-sample
      data-brush-sample-dabs={dabs.length}
      data-brush-sample-key={sampleKey(dabs)}
    >
      <defs>
        <radialGradient id={id}>
          <stop offset={`${soft}%`} stopColor="currentColor" />
          <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
        </radialGradient>
      </defs>
      {dabs.map((d, i) => (
        <ellipse
          key={i}
          cx={d.x}
          cy={d.y}
          rx={d.rx}
          ry={d.ry}
          transform={`rotate(${-d.angle} ${d.x} ${d.y})`}
          fill={`url(#${id})`}
          opacity={Math.max(0.05, Math.min(1, d.opacity)) * 0.6}
        />
      ))}
    </svg>
  );
}
