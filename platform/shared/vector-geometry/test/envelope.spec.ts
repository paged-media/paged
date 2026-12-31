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

// Draw ADR 367 — the envelope mesh geometry: the engine's map, the net
// edits of the Envelope Mesh tool.

import { describe, expect, it } from "bun:test";

import {
  envelopePoint,
  flatNet,
  invertEnvelope,
  isNet,
  moveNetPoint,
  netIndex,
  netLength,
  splitColumn,
  splitRow,
  type Vec2,
} from "../src";

const near = (a: Vec2, b: Vec2, eps = 1e-9) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) < eps;

describe("envelope mesh (draw ADR 367)", () => {
  it("the flat net maps every point onto itself", () => {
    for (const [r, c] of [
      [1, 1],
      [2, 3],
      [4, 4],
    ] as const) {
      const net = flatNet(r, c);
      expect(net).toHaveLength(netLength(r, c));
      expect(isNet(net, r, c)).toBe(true);
      for (const [u, v] of [
        [0, 0],
        [0.3, 0.7],
        [1, 1],
        [0.99, 0.01],
      ] as const)
        expect(near(envelopePoint(net, r, c, u, v), [u, v], 1e-12)).toBe(true);
    }
  });

  it("a node drag carries its handles; a handle drag moves only itself", () => {
    // The centre node of a 2 × 2 net: row 3, column 3 of 7 × 7.
    const net = flatNet(2, 2);
    const centre = netIndex(2, 3, 3);
    const moved = moveNetPoint(net, 2, 2, centre, [0.6, 0.4]);
    expect(moved[centre]).toEqual([0.6, 0.4]);
    for (const h of [
      netIndex(2, 2, 3),
      netIndex(2, 4, 3),
      netIndex(2, 3, 2),
      netIndex(2, 3, 4),
    ]) {
      expect(near(moved[h]!, [net[h]![0] + 0.1, net[h]![1] - 0.1])).toBe(true);
    }
    expect(near(envelopePoint(moved, 2, 2, 0.5, 0.5), [0.6, 0.4], 1e-12)).toBe(
      true,
    );
    const handle = netIndex(2, 0, 1);
    const one = moveNetPoint(net, 2, 2, handle, [0.2, -0.2]);
    expect(one.filter((p, i) => !near(p, net[i]!))).toHaveLength(1);
  });

  it("splitting a column or a row keeps the surface", () => {
    let net = flatNet(1, 1);
    net = moveNetPoint(net, 1, 1, netIndex(1, 0, 1), [0.33, -0.3]);
    net = moveNetPoint(net, 1, 1, netIndex(1, 3, 3), [1.2, 1.1]);
    const wide = splitColumn(net, 1, 1, 0, 0.4);
    const tall = splitRow(wide, 1, 2, 0, 0.7);
    expect(isNet(wide, 1, 2)).toBe(true);
    expect(isNet(tall, 2, 2)).toBe(true);
    // The same point of the surface: (u, v) of the one cell is, after the
    // column split at 0.4, at u' = u·0.4/… — compare along the mesh.
    for (const [u, v] of [
      [0.2, 0.5],
      [0.4, 0.35],
      [0.9, 0.95],
    ] as const) {
      const want = envelopePoint(net, 1, 1, u, v);
      const uw = u < 0.4 ? (u / 0.4) * 0.5 : 0.5 + ((u - 0.4) / 0.6) * 0.5;
      expect(near(envelopePoint(wide, 1, 2, uw, v), want, 1e-9)).toBe(true);
      const vt = v < 0.7 ? (v / 0.7) * 0.5 : 0.5 + ((v - 0.7) / 0.3) * 0.5;
      expect(near(envelopePoint(tall, 2, 2, uw, vt), want, 1e-9)).toBe(true);
    }
  });

  it("a click on the bent mesh finds its parameters", () => {
    let net = flatNet(2, 2);
    net = moveNetPoint(net, 2, 2, netIndex(2, 3, 3), [0.7, 0.3]);
    const target = envelopePoint(net, 2, 2, 0.31, 0.62);
    const got = invertEnvelope(net, 2, 2, target);
    expect(got.distance).toBeLessThan(1e-6);
    expect(Math.abs(got.u - 0.31)).toBeLessThan(1e-4);
    expect(Math.abs(got.v - 0.62)).toBeLessThan(1e-4);
  });
});
