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

import { describe, expect, test } from "bun:test";

import { pageSpan, parsePageList } from "../src";
import cases from "./page-lists.json" with { type: "json" };

describe("a page list", () => {
  test("reads as the engine reads it, case by case", () => {
    for (const [spec, count, pages] of cases as [string, number, number[]][])
      expect(parsePageList(spec, count), `${spec} of ${count}`).toEqual(pages);
  });

  test("a part says what is wrong with it", () => {
    expect(pageSpan("2-5")).toEqual({ from: 2, to: 5 });
    expect(pageSpan("5-2")).toBe("backwards");
    expect(pageSpan("0-2")).toBe("zero");
    expect(pageSpan("two")).toBe("malformed");
  });
});
