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

// ADR 560: a catalogue's decided values become the mutations the canvas
// engine's template form writes (engine ADR 1001), one copy after another.

import { describe, expect, it } from "bun:test";

import { catalogueFieldKind } from "../index";

// The catalogue's pages and fields are the engine's to write
// (`paged_merge::catalogue`, held in paged-script's `data_catalogue` and
// paged-cli's `catalogue` tests); what stays here is which template field
// kinds a catalogue fills.
describe("catalogue field kinds", () => {
  it("only the engine's own kinds are filled", () => {
    expect(
      ["text", "image", "visibility", "module", "choice"].map(
        catalogueFieldKind,
      ),
    ).toEqual(["text", "image", "visibility", null, null]);
  });
});
