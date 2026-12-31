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

import type { ElementGeometryItem } from "@paged-media/plugin-api";

import { pageBoxOf, pageOriginOf } from "../src/page-origin";

describe("where items are on their page", () => {
  it("reads `pageOrigin` when the engine sends one, [0, 0] otherwise", () => {
    expect(pageOriginOf({ pageOrigin: [-612, -396] })).toEqual([-612, -396]);
    expect(pageOriginOf({})).toEqual([0, 0]);
    expect(pageOriginOf(null)).toEqual([0, 0]);
    expect(pageOriginOf({ pageOrigin: [1, Number.NaN] })).toEqual([0, 0]);
    expect(pageOriginOf({ pageOrigin: "x" })).toEqual([0, 0]);
  });

  it("the box around turned and moved items is where they lie", () => {
    const turned = {
      bounds: [0, 0, 10, 20],
      itemTransform: [0, 1, -1, 0, 50, 5],
    };
    const plain = { bounds: [0, 0, 5, 5], itemTransform: null };
    const items = [turned, plain] as unknown as ElementGeometryItem[];
    expect(pageBoxOf(items)).toEqual([0, 0, 25, 50]);
    expect(pageBoxOf([])).toBeNull();
  });
});
