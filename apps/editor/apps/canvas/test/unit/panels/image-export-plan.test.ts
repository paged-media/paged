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

// The page-image export's plan (the brief's 09.74): before anything is
// written, the bar states the files, their names and their pixel size, and
// refuses a batch two of whose files would share a name.

import { describe, expect, test } from "bun:test";

import {
  imageExportPlan,
  type ImageSettings,
} from "../../../src/panels/output/export-targets";

const settings = (over: Partial<ImageSettings>): ImageSettings => ({
  dpi: 150,
  scope: "all",
  range: "",
  format: "png",
  quality: 0.9,
  ...over,
});

const pages = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const letter = (n: number) =>
  Array.from({ length: n }, () => [612, 792] as const);

describe("imageExportPlan", () => {
  test("pages 6–17 of 20 at 150 ppi: twelve files, unique names, each the page's pixel size", () => {
    const plan = imageExportPlan({
      pageIds: pages(20),
      pageSizesPt: letter(20),
      settings: settings({ scope: "range", range: "6-17" }),
      activePageIndex: 0,
      baseName: "Annual.idml",
    });
    expect(plan.refused).toBeUndefined();
    expect(plan.files.map((f) => f.pageIndex)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 5),
    );
    expect(plan.files[0]!.name).toBe("Annual-p06.png");
    expect(plan.files.at(-1)!.name).toBe("Annual-p17.png");
    expect(new Set(plan.files.map((f) => f.name)).size).toBe(12);
    // 612 × 792 pt at 150 ppi.
    expect(plan.files[0]).toMatchObject({ widthPx: 1275, heightPx: 1650 });
  });

  test("JPEG writes .jpg; one page writes the document's own name", () => {
    const plan = imageExportPlan({
      pageIds: pages(3),
      pageSizesPt: letter(3),
      settings: settings({ scope: "current", format: "jpeg", dpi: 72 }),
      activePageIndex: 2,
      baseName: "Flyer",
    });
    expect(plan.files).toEqual([
      { pageIndex: 2, name: "Flyer.jpg", widthPx: 612, heightPx: 792 },
    ]);
  });

  test("a range that names no page refuses, never falls back to every page", () => {
    const plan = imageExportPlan({
      pageIds: pages(4),
      pageSizesPt: letter(4),
      settings: settings({ scope: "range", range: "9-12" }),
      activePageIndex: 0,
    });
    expect(plan).toEqual({ files: [], refused: "range", collisions: [] });
  });

  test("a board named like another page's generated file refuses the batch and names the file", () => {
    const plan = imageExportPlan({
      pageIds: pages(3),
      pageSizesPt: letter(3),
      settings: settings({}),
      activePageIndex: 0,
      baseName: "Book",
      pageNames: ["Book-p2", null, null],
    });
    expect(plan.refused).toBe("names");
    expect(plan.collisions).toEqual(["Book-p2.png"]);
  });

  test("two boards of one name refuse the batch too, never counted up silently", () => {
    const plan = imageExportPlan({
      pageIds: pages(2),
      pageSizesPt: letter(2),
      settings: settings({}),
      activePageIndex: 0,
      pageNames: ["Cover", "Cover"],
    });
    expect(plan.refused).toBe("names");
    expect(plan.collisions).toEqual(["Cover.png"]);
  });
});
