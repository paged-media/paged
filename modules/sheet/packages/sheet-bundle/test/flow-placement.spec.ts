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

import type { BundleHost, Notification } from "@paged-media/plugin-api";

import { firstRows, tellFirstRows } from "../src/flow-placement";

describe("a placement's rows (sheet ADR 536)", () => {
  it("takes a range of 10,000 rows whole and cuts a longer one", () => {
    expect(firstRows("A1:E10000")).toBe("A1:E10000");
    expect(firstRows("A1:E10001")).toBe("A1:E10000");
    expect(firstRows("Data!B5:C99999")).toBe("Data!B5:C10004");
    expect(firstRows("B2")).toBe("B2");
  });

  it("says how many rows the range has", () => {
    const told: Notification[] = [];
    const host = {
      notify: (n: Notification) => told.push(n),
    } as unknown as BundleHost;
    tellFirstRows(host, "A1:E10000");
    expect(told).toHaveLength(0);
    tellFirstRows(host, "A1:E99001");
    expect(told).toHaveLength(1);
    expect(told[0]!.title).toContain("first 10,000 of 99,001 rows");
  });
});
