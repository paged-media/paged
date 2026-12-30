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
// words and the reader's refusals.

import { describe, expect, it } from "bun:test";

import { englishSource } from "@paged-media/strings";

import words from "../../../crates/pdf-import/src/placed-losses.json";
import { refusalOf } from "../src/vectors/ir";
import { LOSS_WORDS, lossLines } from "../src/vectors/losses";

describe("[editor-shell.import-svg-pdf-vectors] the loss report", () => {
  // The reader's own test holds this table to every code it reports.
  it("says in English what a host without an editor says", () => {
    const english = englishSource();
    const said = Object.entries(LOSS_WORDS).map(([c, key]) => [
      c,
      english[key],
    ]);
    expect(Object.fromEntries(said)).toEqual(words);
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

describe("[editor-shell.import-svg-pdf-vectors] refusals", () => {
  it("splits a reader error into code and message", () => {
    expect(refusalOf(new Error("aiWithoutPdf: no PDF"))).toEqual({
      code: "aiWithoutPdf",
      message: "no PDF",
    });
    expect(refusalOf("garbled").code).toBe("unreadable");
  });
});
