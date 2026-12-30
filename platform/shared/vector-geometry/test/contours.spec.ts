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
  contourRanges,
  contourSignedArea,
  type AnchorTriple,
} from "../src/index";

const OUTER = [
  [100, 100],
  [400, 100],
  [400, 400],
  [100, 400],
].map(([x, y]): AnchorTriple => {
  const p: [number, number] = [x!, y!];
  return { anchor: p, left: p, right: p };
});

describe("the contours of a table", () => {
  describe("contourRanges", () => {
    it("treats an EMPTY subpathStarts as the single-contour case", () => {
      expect(contourRanges(4, [])).toEqual([[0, 4]]);
      expect(contourRanges(4, [0])).toEqual([[0, 4]]);
    });

    it("splits at the recorded boundaries and drops empty ranges", () => {
      expect(contourRanges(8, [0, 4])).toEqual([
        [0, 4],
        [4, 8],
      ]);
      // A boundary at the very end contributes nothing.
      expect(contourRanges(4, [0, 4])).toEqual([[0, 4]]);
      expect(contourRanges(0, [])).toEqual([]);
      expect(contourRanges(8, [0, 4, 4])).toEqual([
        [0, 4],
        [4, 8],
      ]);
    });
  });

  describe("contourSignedArea", () => {
    it("measures the enclosed area and reports the winding in the SIGN", () => {
      expect(contourSignedArea(OUTER)).toBeCloseTo(90000, 6);
      expect(contourSignedArea([...OUTER].reverse())).toBeCloseTo(-90000, 6);
      // Under two anchors there is no area to speak of.
      expect(contourSignedArea(OUTER.slice(0, 1))).toBe(0);
    });
  });
});
