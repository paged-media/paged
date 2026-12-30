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

import {
  PAGE_SIZES,
  PDF_PROFILES,
  pageSize,
  readPdfProfile,
  writePdfProfile,
} from "../src/index.ts";
import cases from "./pdf-profile-files.json" with { type: "json" };

describe("a PDF profile file", () => {
  // The engine reads the same cases (paged-host-api, profiles.rs).
  for (const { about, file, sets } of cases)
    test(about, () => {
      const read = readPdfProfile(JSON.stringify(file));
      expect(read.options ?? null).toEqual(sets as never);
    });

  test("says what is wrong with it", () => {
    const problem = (text: string) => readPdfProfile(text).problem;
    expect(problem("%PDF-1.7")).toEqual({ kind: "notAProfile" });
    expect(problem("[]")).toEqual({ kind: "notAProfile" });
    expect(problem('{ "downsample": 300 }')).toEqual({
      kind: "unknownOption",
      option: "downsample",
    });
    expect(problem('{ "profile": "nonesuch" }')).toEqual({
      kind: "unknownProfile",
      profile: "nonesuch",
    });
  });

  test("written out, it reads back as what it sets", () => {
    for (const { options } of PDF_PROFILES)
      expect(readPdfProfile(writePdfProfile(options)).options).toEqual(options);
  });

  test("is written in the engine's file spelling", () => {
    const text = writePdfProfile({
      standard: "pdfx4",
      outputIntentProfile: "House",
      bleedOverridePt: [9, 9, 9, 9],
      cropMarks: false,
      title: null,
    });
    expect(JSON.parse(text)).toEqual({
      standard: "pdfx4",
      outputIntent: "House",
      bleed: [9, 9, 9, 9],
    });
  });
});

test("the page sizes are upright, and named", () => {
  expect(PAGE_SIZES.length).toBeGreaterThan(0);
  for (const { name, width, height } of PAGE_SIZES) {
    expect(height).toBeGreaterThan(width);
    expect(pageSize(name)).toEqual([width, height]);
  }
  expect(() => pageSize("a99")).toThrow("a99");
});
