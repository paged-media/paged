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

// OBJECT ▸ RASTERIZE (extensions ADR 338) — the pure parts: the
// parameters' sanitiser and the data URI. Through the real engine:
// `test/headless/rasterize.spec.ts`.

import { describe, expect, it } from "bun:test";

import { pngDataUri, rasterizeParamsFrom } from "../../src/index";

describe("draw — Object ▸ Rasterize, the pure parts [plugin-platform.render-snapshot-v2]", () => {
  it("parameters: a ppi clamped to 1–2400 and rounded, the ground one of two, the original kept only when asked", () => {
    expect(rasterizeParamsFrom(undefined)).toEqual({
      ppi: 300,
      background: "transparent",
      keepOriginal: false,
    });
    expect(
      rasterizeParamsFrom({
        ppi: 99999,
        background: "paper",
        keepOriginal: true,
      }),
    ).toEqual({
      ppi: 2400,
      background: "paper",
      keepOriginal: true,
    });
    expect(
      rasterizeParamsFrom({
        ppi: 0.2,
        background: "green",
        keepOriginal: "yes",
      }),
    ).toEqual({
      ppi: 1,
      background: "transparent",
      keepOriginal: false,
    });
    expect(rasterizeParamsFrom({ ppi: 149.6 }).ppi).toBe(150);
  });

  it("a PNG of any size becomes one base64 data URI", () => {
    const big = new Uint8Array(100_000).map((_, i) => i & 0xff);
    const uri = pngDataUri(big);
    expect(uri.startsWith("data:image/png;base64,")).toBe(true);
    const back = Uint8Array.from(
      atob(uri.slice("data:image/png;base64,".length)),
      (c) => c.charCodeAt(0),
    );
    expect(back).toEqual(big);
  });
});
