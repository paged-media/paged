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

import { firstSheet, type SheetInfo } from "../src/engine";

const sheet = (id: number, state?: SheetInfo["state"]): SheetInfo => ({
  id,
  name: `S${id}`,
  rows: 1,
  cols: 1,
  ...(state ? { state } : {}),
});

describe("the sheet a workbook opens on (sheet ADR 538)", () => {
  it("is the first one shown, as in every other surface", () => {
    const at = (sheets: SheetInfo[]) => firstSheet(sheets)?.id;
    expect(at([sheet(0), sheet(1)])).toBe(0);
    expect(at([sheet(0, "hidden"), sheet(1, "visible")])).toBe(1);
    expect(at([sheet(0, "veryHidden"), sheet(1, "hidden")])).toBe(0);
    expect(at([])).toBeUndefined();
  });
});
