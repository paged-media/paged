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

// One run of the Export PDF dialog (chrome/export-pdf/run.ts): only bytes
// that are a PDF are reported as one (UXI-FIL-005), the options the engine
// is sent for the form, the result's detail lines and the stage words.

import { describe, expect, test } from "bun:test";

import type { PreflightFinding } from "@paged-media/client";

import { PDF_FORM_DEFAULTS } from "../../../src/chrome/export-pdf/options";
import {
  exportStatus,
  findingLines,
  looksLikePdf,
  pdfWireOptions,
  stageText,
  type Phase,
} from "../../../src/chrome/export-pdf/run";

const bytes = (s: string) => new TextEncoder().encode(s);

describe("looksLikePdf", () => {
  test("a file that starts %PDF- is one", () => {
    expect(looksLikePdf(bytes("%PDF-1.7\n"))).toBe(true);
  });

  test("anything else, or too short to tell, is not", () => {
    expect(looksLikePdf(bytes("%PDF-"))).toBe(false);
    expect(looksLikePdf(bytes("PK\u0003\u0004 zip"))).toBe(false);
    expect(looksLikePdf(bytes("%PDX-1.7"))).toBe(false);
    expect(looksLikePdf(new Uint8Array())).toBe(false);
  });
});

describe("pdfWireOptions", () => {
  const print = { outputIntent: "Coated FOGRA39" };

  test("the whole document is sent as no range", () => {
    const o = pdfWireOptions(
      PDF_FORM_DEFAULTS,
      { from: 0, to: 3 },
      4,
      print,
      "Doc",
    );
    expect(o.pageFrom).toBeNull();
    expect(o.pageTo).toBeNull();
    expect(o.title).toBe("Doc");
    expect(o.pageInfo).toBe(false);
  });

  test("part of the document is sent as its 0-based pages", () => {
    const o = pdfWireOptions(
      PDF_FORM_DEFAULTS,
      { from: 1, to: 2 },
      4,
      print,
      "Doc",
    );
    expect([o.pageFrom, o.pageTo]).toEqual([1, 2]);
  });

  test("PDF/X-4 names the working space's output intent unless a profile was picked", () => {
    const form = { ...PDF_FORM_DEFAULTS, standard: "pdfx4" as const };
    const span = { from: 0, to: 0 };
    expect(pdfWireOptions(form, span, 1, print, "d").outputCondition).toBe(
      "Coated FOGRA39",
    );
    expect(pdfWireOptions(form, span, 1, print, "d").outputIntentProfile).toBe(
      null,
    );
    const picked = { ...form, outputIntentProfile: "ISO Coated v2" };
    expect(pdfWireOptions(picked, span, 1, print, "d")).toMatchObject({
      outputIntentProfile: "ISO Coated v2",
      outputCondition: "ISO Coated v2",
    });
    expect(
      pdfWireOptions(form, span, 1, { outputIntent: null }, "d")
        .outputCondition,
    ).toBeNull();
    const pdf17 = { ...form, standard: "pdf17" as const };
    expect(
      pdfWireOptions(pdf17, span, 1, print, "d").outputCondition,
    ).toBeNull();
  });

  test("a custom bleed is sent on all four sides; the document's is no override", () => {
    const span = { from: 0, to: 0 };
    expect(
      pdfWireOptions(PDF_FORM_DEFAULTS, span, 1, print, "d").bleedOverridePt,
    ).toBeNull();
    const custom = {
      ...PDF_FORM_DEFAULTS,
      useDocumentBleed: false,
      bleedPt: "9",
    };
    expect(pdfWireOptions(custom, span, 1, print, "d").bleedOverridePt).toEqual(
      [9, 9, 9, 9],
    );
    const blank = { ...custom, bleedPt: " " };
    expect(
      pdfWireOptions(blank, span, 1, print, "d").bleedOverridePt,
    ).toBeNull();
  });

  test("downsampling is sent as pixels per inch, off as none", () => {
    const span = { from: 0, to: 0 };
    expect(
      pdfWireOptions(PDF_FORM_DEFAULTS, span, 1, print, "d").downsamplePpi,
    ).toBeNull();
    const form = { ...PDF_FORM_DEFAULTS, downsample: "150" as const };
    expect(pdfWireOptions(form, span, 1, print, "d").downsamplePpi).toBe(150);
  });

  test("the include and mark choices go through as they are", () => {
    const form = {
      ...PDF_FORM_DEFAULTS,
      cropMarks: true,
      registrationMarks: true,
      colorBars: true,
      bookmarks: true,
      headingOutline: true,
      tagged: true,
      comments: true,
      colorPolicy: "convertToDestination" as const,
    };
    expect(
      pdfWireOptions(form, { from: 0, to: 0 }, 1, print, "d"),
    ).toMatchObject({
      cropMarks: true,
      registrationMarks: true,
      colorBars: true,
      bookmarks: true,
      headingOutline: true,
      tagged: true,
      comments: true,
      colorPolicy: "convertToDestination",
    });
  });

  test("the articles' reading order is sent with a tagged PDF only (engine ADR 1500)", () => {
    const form = { ...PDF_FORM_DEFAULTS, articlesReadingOrder: true };
    expect(
      pdfWireOptions(
        { ...form, tagged: true },
        { from: 0, to: 0 },
        1,
        print,
        "d",
      ),
    ).toMatchObject({ tagged: true, articlesReadingOrder: true });
    expect(
      pdfWireOptions(form, { from: 0, to: 0 }, 1, print, "d"),
    ).toMatchObject({ tagged: false, articlesReadingOrder: false });
  });
});

describe("findingLines", () => {
  const finding = (f: Partial<PreflightFinding>) =>
    ({
      severity: "warning",
      code: "x",
      message: "m",
      ...f,
    }) as PreflightFinding;

  test("a finding says its page when it has one", () => {
    expect(
      findingLines(
        [
          finding({ pageIndex: 2, message: "Font not embeddable" }),
          finding({ severity: "error", message: "No output intent" }),
        ],
        ["ignored"],
      ),
    ).toEqual([
      "warning · p3 · Font not embeddable",
      "error · No output intent",
    ]);
  });

  test("without findings the engine's diagnostics are the lines", () => {
    expect(findingLines([], ["one", "two"])).toEqual(["one", "two"]);
  });
});

describe("the run's status and stage words", () => {
  const strings = {
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  };
  const exporting = (
    stage: "preparing" | "pages" | "finishing",
    done = 0,
    total = 0,
  ): Phase => ({ kind: "exporting", stage, done, total });

  test("the status attribute", () => {
    expect(exportStatus({ kind: "idle" })).toBe("idle");
    expect(exportStatus(exporting("pages", 1, 4))).toBe("exporting");
    expect(exportStatus({ kind: "error", message: "x" })).toBe("error");
    expect(exportStatus({ kind: "canceled", message: "x" })).toBe("idle");
  });

  test("no words when nothing runs, one per stage, the page count while writing pages", () => {
    expect(stageText({ kind: "idle" }, strings)).toBe("");
    expect(stageText(exporting("preparing"), strings)).not.toBe("");
    expect(stageText(exporting("finishing"), strings)).not.toBe(
      stageText(exporting("preparing"), strings),
    );
    expect(stageText(exporting("pages", 2, 5), strings)).toContain(
      JSON.stringify({ done: 2, total: 5 }),
    );
  });
});
