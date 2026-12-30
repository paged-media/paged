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

// `paged.insert.barcode`: what a payload means. The symbol is the engine's.

import { describe, expect, test } from "bun:test";

import { hasBarcodeParams } from "../../../src/commands/barcode-commands";

describe("paged.insert.barcode helpers", () => {
  test("a payload is an insert; none (or unrelated keys) opens the dialog", () => {
    expect(hasBarcodeParams(undefined)).toBe(false);
    expect(hasBarcodeParams({ page: "p" })).toBe(false);
    expect(hasBarcodeParams({ data: "x" })).toBe(true);
    expect(hasBarcodeParams({ symbology: "qr" })).toBe(true);
  });
});
