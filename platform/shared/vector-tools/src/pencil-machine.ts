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

// The Pencil (freehand) tool's state machine — host-agnostic: raw
// pointer samples in (page-local pt), an RDP-simplified anchor run out.
//
//   down          → start the stroke (first sample)
//   move (down)   → append a sample when it travelled ≥ minSampleDistance
//                   from the last (decimates jittery pointer streams)
//   up            → COMMIT: simplify the samples with vector-geometry's
//                   Ramer-Douglas-Peucker at `tolerance`, then either
//                   fit smooth handles through the survivors (default —
//                   the freehand look) or emit corner anchors
//                   (`smooth: false`). Ending within `closeTolerance`
//                   of the start commits a CLOSED contour.
//   Escape        → cancel the in-flight stroke
//
// A degenerate stroke (fewer than 2 simplified anchors) cancels rather
// than committing an unstrokeable path.

import {
  clampPressure,
  clone,
  dist,
  NEUTRAL_PRESSURE,
  simplifyRdpIndices,
  smoothAnchorsThrough,
  type AnchorTriple,
  type Vec2,
} from "@paged-media/vector-geometry";

export type PencilEvent =
  | { type: "down"; point: Vec2; pressure?: number }
  | { type: "move"; point: Vec2; pressure?: number }
  | { type: "up"; point: Vec2; pressure?: number }
  | { type: "key"; key: "Escape" };

export interface PencilCommit {
  anchors: AnchorTriple[];
  open: boolean;
  /** Per-anchor normalized pressures (B-08): the kept samples' clamped
   *  Pointer-Events pressures, 1:1 with `anchors`. A mouse's constant
   *  NEUTRAL_PRESSURE lands mid-range — a caller can detect "no real
   *  pressure input" by the range being ~zero. */
  pressures: number[];
}

export interface PencilSnapshot {
  /** The raw (decimated) samples so far — the host's live polyline
   *  preview. */
  points: readonly Vec2[];
  /** Non-null exactly once, on the pointer-up that completes a stroke. */
  commit: PencilCommit | null;
  /** False once committed or cancelled — the shim resets then. */
  active: boolean;
}

export interface PencilOptions {
  /** RDP simplification tolerance in page-local pt (the host converts a
   *  screen-px fidelity setting at the current zoom). */
  tolerance: number;
  /** Decimation floor: a move closer than this (pt) to the last sample
   *  is dropped. Default 0.5. */
  minSampleDistance?: number;
  /** Fit smooth Catmull-Rom handles through the simplified anchors
   *  (default true). `false` emits corner anchors — the polyline look. */
  smooth?: boolean;
  /** Lifting the pen within this radius (pt) of the stroke's first
   *  sample closes the contour. Default 0 (never close). */
  closeTolerance?: number;
}

const DEFAULT_MIN_SAMPLE_DISTANCE = 0.5;

export class PencilMachine {
  private samples: Vec2[] = [];
  /** Parallel to `samples`: the clamped pressure of each kept sample. */
  private pressures: number[] = [];
  private drawing = false;
  private done = false;

  constructor(private readonly options: PencilOptions) {}

  handle(event: PencilEvent): PencilSnapshot {
    if (this.done) return this.snapshot(null);
    switch (event.type) {
      case "down":
        this.drawing = true;
        this.samples = [clone(event.point)];
        this.pressures = [clampPressure(event.pressure ?? NEUTRAL_PRESSURE)];
        return this.snapshot(null);
      case "move": {
        if (!this.drawing) return this.snapshot(null);
        const last = this.samples[this.samples.length - 1];
        const floor =
          this.options.minSampleDistance ?? DEFAULT_MIN_SAMPLE_DISTANCE;
        if (dist(event.point, last) >= floor) {
          this.samples.push(clone(event.point));
          this.pressures.push(
            clampPressure(event.pressure ?? NEUTRAL_PRESSURE),
          );
        }
        return this.snapshot(null);
      }
      case "up":
        return this.onUp(event.point, event.pressure);
      case "key":
        // Escape — cancel the in-flight stroke.
        this.done = true;
        this.samples = [];
        this.pressures = [];
        return this.snapshot(null);
    }
  }

  /** Whether lifting the pen at `point` now would close the contour: the
   *  rule `up` applies (within `closeTolerance` of the start, the stroke
   *  long enough to leave a contour), asked while drawing so the host can
   *  show the closing segment before the release (Direct Layout 09.31). */
  closesAt(point: Vec2): boolean {
    const closeTol = this.options.closeTolerance ?? 0;
    if (!this.drawing || closeTol <= 0 || this.samples.length === 0)
      return false;
    const last = this.samples[this.samples.length - 1];
    const count = this.samples.length + (dist(point, last) > 0 ? 1 : 0);
    return count >= 4 && dist(point, this.samples[0]) <= closeTol;
  }

  /** Where the stroke started, while drawing. */
  get start(): Vec2 | null {
    return this.drawing && this.samples.length > 0 ? this.samples[0] : null;
  }

  private onUp(point: Vec2, pressure?: number): PencilSnapshot {
    if (!this.drawing) return this.snapshot(null);
    this.drawing = false;
    this.done = true;
    const last = this.samples[this.samples.length - 1];
    if (dist(point, last) > 0) {
      this.samples.push(clone(point));
      this.pressures.push(clampPressure(pressure ?? NEUTRAL_PRESSURE));
    }
    // Close when the pen lifted near the start (and the stroke is long
    // enough that dropping the coincident tail still leaves a contour).
    const closeTol = this.options.closeTolerance ?? 0;
    let closed = false;
    let run = this.samples;
    let runPressures = this.pressures;
    if (
      closeTol > 0 &&
      run.length >= 4 &&
      dist(run[run.length - 1], run[0]) <= closeTol
    ) {
      closed = true;
      run = run.slice(0, -1); // the wraparound edge supplies the return
      runPressures = runPressures.slice(0, -1);
    }
    // Index-form RDP so the pressure lane rides through the simplification
    // losslessly (kept samples map 1:1 onto the fitted anchors, B-08).
    const keptIdx = simplifyRdpIndices(run, this.options.tolerance);
    if (keptIdx.length < 2 || (closed && keptIdx.length < 3)) {
      // A click / negligible stroke — cancel, never commit a degenerate
      // path the engine would reject.
      this.samples = [];
      this.pressures = [];
      return this.snapshot(null);
    }
    const simplified = keptIdx.map(
      (i) => [run[i][0], run[i][1]] as [number, number],
    );
    const pressures = keptIdx.map((i) => runPressures[i] ?? NEUTRAL_PRESSURE);
    const anchors: AnchorTriple[] =
      this.options.smooth === false
        ? simplified.map((p) => ({
            anchor: [p[0], p[1]] as [number, number],
            left: [p[0], p[1]] as [number, number],
            right: [p[0], p[1]] as [number, number],
          }))
        : smoothAnchorsThrough(simplified, undefined, closed);
    return this.snapshot({ anchors, open: !closed, pressures });
  }

  private snapshot(commit: PencilCommit | null): PencilSnapshot {
    return {
      points: this.samples,
      commit,
      active: !this.done,
    };
  }
}
