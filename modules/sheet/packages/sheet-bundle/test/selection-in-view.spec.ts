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

// Which page new content goes to when something is selected: the
// selection's while it is on the spread in view, the active page's once the
// view has moved on. The showcase's chart wall lost five of its ten charts
// to the facing page before this, and a range lowered on page 99 landed
// on the table selected on page 98.
import { describe, expect, it } from "bun:test";

import { selectionIsInView } from "../src/page-reads";

describe("selectionIsInView [sheet.chart.engine]", () => {
  const PAGES = [
    { selfId: "p11", spreadId: "s6" },
    { selfId: "p12", spreadId: "s6" },
    { selfId: "p40", spreadId: "s20" },
  ];

  it("counts a selection on the active page, or with no active page known", () => {
    expect(selectionIsInView(PAGES, "p12", "p12")).toBe(true);
    expect(selectionIsInView(PAGES, "p12", null)).toBe(true);
  });

  it("counts a selection on the other page of the active spread", () => {
    expect(selectionIsInView(PAGES, "p11", "p12")).toBe(true);
  });

  it("does not count a selection on another spread", () => {
    expect(selectionIsInView(PAGES, "p12", "p40")).toBe(false);
  });

  it("counts the selection when a page carries no spread to compare", () => {
    expect(
      selectionIsInView([{ selfId: "p12" }, { selfId: "p40" }], "p12", "p40"),
    ).toBe(true);
  });
});
