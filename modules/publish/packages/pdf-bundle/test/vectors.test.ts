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

// Place as vectors (publish ADR 658), the pure halves: the loss report's
// words, the placement of a placed PDF's page box and the reader's refusals.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "bun:test";

import { refusalOf } from "../src/vectors/ir";
import { WORDED_LOSS_CODES, lossLines } from "../src/vectors/losses";
import { frameOutline, placedPdfPlacement } from "../src/vectors/place";

/** Every loss code the reader can report: the table of
 *  `pdf-import/src/losses.rs`. */
const READER_CODES = [
  ...readFileSync(
    new URL("../../../crates/pdf-import/src/losses.rs", import.meta.url),
    "utf8",
  ).matchAll(/^\s*\(?\s*"([a-z]+\.[a-z0-9_]+)",/gm),
].map((m) => m[1]!);

describe("[editor-shell.import-svg-pdf-vectors] the loss report", () => {
  it("words every code the reader emits", () => {
    expect([...WORDED_LOSS_CODES].sort()).toEqual([...READER_CODES].sort());
  });

  it("counts, adds the shared facts, and keeps an unknown code", () => {
    const lines = lossLines(
      [
        { code: "shading.focal_sampled", count: 2, severity: "approximated" },
        { code: "something.new", count: 1, severity: "dropped" },
      ],
      {
        format: "ai",
        pages: [],
        ai: { pdf_compatible: true, has_private_data: true },
      },
      ["Minion Pro"],
    );
    expect(lines.map((l) => l.code)).toEqual([
      "shading.focal_sampled",
      "something.new",
      "colours",
      "aiPrivate",
      "outlinedFonts",
    ]);
    expect(lines[0]!.message).toContain("2 radial gradients");
    expect(lines[1]!.message).toContain("something.new");
    expect(lines[4]!.message).toContain("Minion Pro");
  });
});

describe("[editor-shell.import-svg-pdf-vectors] a placed PDF's page box on the page", () => {
  it("composes the frame's and the image's transforms, page origin off", () => {
    const m = placedPdfPlacement(
      [0, 0, 100, 200],
      [1, 0, 0, 1, 50, 70],
      [0.5, 0, 0, 0.5, 10, 20],
      [400, 200],
      [30, 40],
    );
    // A page-box point (100, 100) → image (60, 70) → spread (110, 140) →
    // page (80, 100).
    expect(m).toEqual([0.5, 0, 0, 0.5, 30, 50]);
  });

  it("stretches the box over the frame without an image transform", () => {
    const m = placedPdfPlacement(
      [10, 20, 110, 220],
      null,
      null,
      [400, 200],
      [0, 0],
    );
    expect(m).toEqual([0.5, 0, 0, 0.5, 20, 10]);
    expect(
      placedPdfPlacement([0, 0, 1, 1], null, null, [0, 0], [0, 0]),
    ).toBeNull();
  });

  it("outlines the frame on the page", () => {
    expect(frameOutline([0, 0, 10, 20], [1, 0, 0, 1, 5, 5], [5, 0])).toEqual([
      [0, 5],
      [20, 5],
      [20, 15],
      [0, 15],
    ]);
  });
});

describe("[editor-shell.import-svg-pdf-vectors] refusals", () => {
  it("splits a reader error into code and message", () => {
    expect(refusalOf(new Error("aiWithoutPdf: no PDF"))).toEqual({
      code: "aiWithoutPdf",
      message: "no PDF",
    });
    expect(refusalOf("garbled").code).toBe("unreadable");
  });
});
