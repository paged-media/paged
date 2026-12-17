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

// The Focus workspace's regions (layout/direct/focus-regions.ts; the
// brief's 07.12): the brief's defaults, read field by field.

import { describe, expect, test } from "bun:test";

import {
  DEFAULT_FOCUS_REGIONS,
  readFocusRegions,
} from "../../src/layout/direct/focus-regions";

describe("the Focus workspace's regions", () => {
  test("the brief's defaults: the bar and the page controls stay, the tools and docks clear", () => {
    expect(DEFAULT_FOCUS_REGIONS).toEqual({
      contextToolbar: true,
      toolRail: false,
      docks: false,
      shelf: true,
    });
    expect(readFocusRegions(null)).toEqual(DEFAULT_FOCUS_REGIONS);
  });

  test("what was stored is read field by field; anything else is the default", () => {
    expect(
      readFocusRegions(JSON.stringify({ docks: true, shelf: "yes", x: 1 })),
    ).toEqual({ ...DEFAULT_FOCUS_REGIONS, docks: true });
    expect(readFocusRegions("not json")).toEqual(DEFAULT_FOCUS_REGIONS);
    expect(readFocusRegions("[true]")).toEqual(DEFAULT_FOCUS_REGIONS);
  });
});
