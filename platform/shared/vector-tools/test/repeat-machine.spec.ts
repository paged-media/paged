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

import { describe, expect, it } from "bun:test";

import {
  repeatSteer,
  snapAngleDeg,
  CONSTRAIN_STEP_DEG,
  MIN_RADIUS_PT,
} from "../src/index";

const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;

/** A 100 × 100 source centred at (50, 50). */
const CENTER: [number, number] = [50, 50];
const SIZE: [number, number] = [100, 100];

describe("vector-tools — the on-canvas REPEAT widget (§12.4)", () => {
  describe("steering", () => {
    it("RADIAL — the pointer places the ring CENTRE, so the drag sets radius AND start angle", () => {
      // Drag 200 pt straight up from the source centre.
      const steer = repeatSteer("radial", CENTER, [50, -150], SIZE);
      expect(near(steer.radiusPt!, 200)).toBe(true);
      // The source sits on the ring at the angle from the CENTRE back to
      // the source: straight down in a y-down frame, i.e. +90°.
      expect(near(steer.startDeg!, 90)).toBe(true);
    });

    it("RADIAL — a sub-pixel drag reads as NO radius rather than a degenerate ring", () => {
      const steer = repeatSteer("radial", CENTER, [50.2, 50.2], SIZE);
      expect(steer.radiusPt).toBe(0);
      expect(steer.startDeg).toBeUndefined();
      expect(MIN_RADIUS_PT).toBeGreaterThan(0);
    });

    it("GRID — the pointer places the NEXT cell, so the spacing is the step MINUS the source size", () => {
      // One source-width plus a 20 pt gutter to the right.
      const steer = repeatSteer("grid", CENTER, [170, 60], SIZE);
      expect(steer.spacing).toEqual([20, -90]);
    });

    it("GRID — dragging INSIDE the source's own footprint gives a NEGATIVE spacing, which is a real overlap", () => {
      const steer = repeatSteer("grid", CENTER, [80, 80], SIZE);
      expect(steer.spacing![0]).toBeLessThan(0);
      expect(steer.spacing![1]).toBeLessThan(0);
    });

    it("MIRROR — the axis runs PERPENDICULAR to the drag, and the offset is the distance", () => {
      // Drag straight right: the axis is vertical (90°), 60 pt out.
      const steer = repeatSteer("mirror", CENTER, [110, 50], SIZE);
      expect(near(steer.angleDeg!, 90)).toBe(true);
      expect(near(steer.offsetPt!, 60)).toBe(true);
      // Drag straight down: the axis is horizontal (180° ≡ 0°).
      const down = repeatSteer("mirror", CENTER, [50, 110], SIZE);
      expect(near(Math.abs(down.angleDeg!) % 180, 0)).toBe(true);
    });
  });

  describe("the Shift constraint", () => {
    it("snaps ANGLES to 45° and leaves the DISTANCE alone", () => {
      const free = repeatSteer("radial", CENTER, [150, -95], SIZE);
      const snapped = repeatSteer("radial", CENTER, [150, -95], SIZE, {
        constrain: true,
      });
      // Same radius — Shift must not move the pointer's distance (which
      // is what vector-geometry's own `constrainAngle` would have done).
      expect(snapped.radiusPt).toBe(free.radiusPt);
      expect(snapped.startDeg! % CONSTRAIN_STEP_DEG).toBe(0);
      expect(snapped.startDeg).not.toBe(free.startDeg);
    });

    it("is ignored for the GRID, which has no angular parameter to snap", () => {
      const a = repeatSteer("grid", CENTER, [170, 60], SIZE);
      const b = repeatSteer("grid", CENTER, [170, 60], SIZE, {
        constrain: true,
      });
      expect(b).toEqual(a);
    });

    it("snapAngleDeg is a pure degree snap, off by default", () => {
      expect(snapAngleDeg(37, false)).toBe(37);
      expect(snapAngleDeg(37, undefined)).toBe(37);
      expect(snapAngleDeg(37, true)).toBe(45);
      expect(snapAngleDeg(-100, true)).toBe(-90);
    });
  });
});
