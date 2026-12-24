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

import { describe, expect, test } from "bun:test";

import { formatFixed, formatUpTo } from "../src";

describe("numbers for a person", () => {
  test("the language's decimal separator, no grouping, never -0", () => {
    expect(formatFixed(3.5, 2, "en")).toBe("3.50");
    expect(formatFixed(1234.5, 2, "de")).toBe("1234,50");
    expect(formatFixed(-0.004, 2, "en")).toBe("0.00");
    expect(formatUpTo(28.346, 2, "de")).toBe("28,35");
    expect(formatUpTo(10, 2, "de")).toBe("10");
    expect(formatUpTo(-12.5, 1, "en")).toBe("-12.5");
  });
});
