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

// The WP6.1 part-2 gesture machines: the shared scrub (Join, Path
// Eraser, Shaper) and Flare. Pure — points in,
// snapshots out.

import { describe, expect, it } from "bun:test";

import { FlareMachine, ScrubMachine } from "../src";

describe("ScrubMachine [plugin-draw.tool-wave-3]", () => {
  it("records decimated samples and commits them with the release point", () => {
    const m = new ScrubMachine({ minSampleDistance: 2 });
    m.handle({ type: "down", point: [0, 0] });
    m.handle({ type: "move", point: [1, 0] });
    m.handle({ type: "move", point: [3, 0] });
    const s = m.handle({ type: "up", point: [6, 0] });
    expect(s.commit).toEqual([
      [0, 0],
      [3, 0],
      [6, 0],
    ]);
    expect(s.active).toBe(false);
  });

  it("a click or a twitch cancels; Escape cancels", () => {
    const click = new ScrubMachine({ minLength: 2 });
    click.handle({ type: "down", point: [0, 0] });
    expect(click.handle({ type: "up", point: [0.5, 0] }).commit).toBeNull();
    const esc = new ScrubMachine();
    esc.handle({ type: "down", point: [0, 0] });
    esc.handle({ type: "move", point: [10, 0] });
    const s = esc.handle({ type: "key", key: "Escape" });
    expect(s.commit).toBeNull();
    expect(s.points).toEqual([]);
  });
});

describe("FlareMachine [plugin-draw.tool-wave-3]", () => {
  it("a flare is two gestures: size, then the rings' end", () => {
    const m = new FlareMachine({ clickTolerance: 2 });
    m.handle({ type: "down", point: [100, 100] });
    m.handle({ type: "move", point: [130, 100] });
    const first = m.handle({ type: "up", point: [140, 100] });
    expect(first.commit).toBeNull();
    expect(first.step).toBe("end");
    m.handle({ type: "move", point: [250, 180] });
    m.handle({ type: "down", point: [260, 190] });
    const s = m.handle({ type: "up", point: [300, 200] });
    expect(s.commit).toEqual({ centre: [100, 100], size: 40, end: [300, 200] });
  });

  it("Escape between the steps keeps the flare without rings; a first click opens the options", () => {
    const m = new FlareMachine({ clickTolerance: 2 });
    m.handle({ type: "down", point: [0, 0] });
    m.handle({ type: "up", point: [20, 0] });
    expect(m.handle({ type: "key", key: "Escape" }).commit).toEqual({
      centre: [0, 0],
      size: 20,
      end: null,
    });
    const c = new FlareMachine({ clickTolerance: 2 });
    c.handle({ type: "down", point: [7, 7] });
    expect(c.handle({ type: "up", point: [7, 7] }).openOptions).toEqual([7, 7]);
  });
});
