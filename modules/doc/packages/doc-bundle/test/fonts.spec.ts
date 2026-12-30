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

// Doc ADR 626 — handing a document's embedded faces to the host's
// document-font door: each style as its own face, and what the host refused
// told as a warning.

import { describe, expect, it } from "bun:test";

import type { BundleHost, Diagnostic } from "@paged-media/plugin-api";

import type { DocFonts } from "../src/engine";
import { FONT_DIAGNOSTICS, giveDocumentEmbeddedFonts } from "../src/fonts";

const FONTS: DocFonts = {
  faces: [
    { family: "Fixture Sans", style: "Regular", offset: 0, length: 3 },
    { family: "Fixture Sans", style: "Bold", offset: 3, length: 2 },
  ],
  data: Uint8Array.from([1, 2, 3, 4, 5]),
};

function fakeHost(options: { door?: boolean; refuse?: string }): {
  host: BundleHost;
  calls: string[];
  lanes: Map<string, Diagnostic[]>;
} {
  const calls: string[] = [];
  const lanes = new Map<string, Diagnostic[]>();
  const host = {
    supports: (f: string) => f === "assets.documentFont@1" && !!options.door,
    assets: {
      async registerDocumentFont(
        bytes: Uint8Array,
        family: string,
        style?: string,
      ) {
        calls.push(`${family} ${style} ${Array.from(bytes).join(",")}`);
        return options.refuse && style === "Bold"
          ? { status: "refused" as const, reason: options.refuse }
          : { status: "registered" as const, pageIds: [] };
      },
    },
    diagnostics: {
      set(key: string, d: Diagnostic[]) {
        lanes.set(key, d);
      },
    },
  } as unknown as BundleHost;
  return { host, calls, lanes };
}

describe("a document's embedded fonts", () => {
  it("go to the document-font door, each style with its own bytes", async () => {
    const r = fakeHost({ door: true });
    await giveDocumentEmbeddedFonts(r.host, FONTS);
    expect(r.calls).toEqual([
      "Fixture Sans Regular 1,2,3",
      "Fixture Sans Bold 4,5",
    ]);
    expect(r.lanes.get(FONT_DIAGNOSTICS)).toEqual([]);
  });

  it("are named when the host refuses one", async () => {
    const r = fakeHost({ door: true, refuse: "over the per-face cap" });
    await giveDocumentEmbeddedFonts(r.host, FONTS);
    const lane = r.lanes.get(FONT_DIAGNOSTICS)!;
    expect(lane).toHaveLength(1);
    expect(lane[0]!.severity).toBe("warning");
    expect(lane[0]!.message).toContain("Fixture Sans");
    expect(lane[0]!.message).toContain("over the per-face cap");
  });

  it("set no lane when the document has none", async () => {
    const none = fakeHost({ door: true });
    await giveDocumentEmbeddedFonts(none.host, {
      faces: [],
      data: new Uint8Array(),
    });
    expect(none.lanes.size).toBe(0);
  });
});
