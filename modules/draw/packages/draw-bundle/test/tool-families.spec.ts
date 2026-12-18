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

// DIRECT LAYOUT 10.07–10.12 — Draw's tools in the brief's six families:
// one slot each, the brief's sub-sections and order, one face per slot;
// the Knife stays in the host's Scissors slot and is listed with Regions
// and cuts.

import { describe, expect, it } from "bun:test";

import type { ToolContribution } from "@paged-media/plugin-api";

import { drawTools } from "../src/tools";

const T = "media.paged.draw.tool.";
const short = (t: ToolContribution) => t.id.slice(T.length);

describe("Draw's tool families", () => {
  const tools = drawTools({} as never);
  // In the rail's order: by each family's slot.
  const families = [
    ...new Set(
      tools
        .filter((t) => t.slotOrder !== undefined)
        .sort((a, b) => a.slotOrder! - b.slotOrder!)
        .map((t) => t.family!),
    ),
  ];
  const of = (family: string) =>
    tools
      .filter((t) => t.family === family)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  it("six families in the brief's order, every tool in one", () => {
    expect(tools).toHaveLength(39);
    expect(families).toEqual([
      "Draw · Anchors and paths",
      "Draw · Vector brushes",
      "Draw · Regions and cuts",
      "Draw · Liquify",
      "Draw · Repeat and space",
      "Draw · Symbols",
    ]);
    expect(families.map((f) => of(f).length)).toEqual([7, 4, 7, 7, 6, 8]);
    for (const t of tools) expect(t.familyHint, t.id).toBeTruthy();
  });

  it("one slot per family, its first tool the face; the Knife beside the Scissors", () => {
    const slots = families.map((f) => [
      ...new Set(
        of(f)
          .filter((t) => t.id !== `${T}knife`)
          .map((t) => t.group),
      ),
    ]);
    expect(slots).toEqual([
      ["anchors"],
      ["vectorBrushes"],
      ["shapeBuilder"],
      ["liquify"],
      ["repeat"],
      ["symbolism"],
    ]);
    for (const f of families)
      expect(
        of(f)
          .filter((t) => t.isGroupDefault)
          .map(short),
        f,
      ).toEqual([short(of(f)[0]!)]);
    const knife = tools.find((t) => t.id === `${T}knife`)!;
    expect(knife.group).toBe("scissors");
    expect(knife.family).toBe("Draw · Regions and cuts");
    expect(knife.subsection).toBe("Shape and cut");
    expect(knife.isGroupDefault).toBeUndefined();
  });

  it("the anchor tools are apart from the brushes (10.08), with the brief's sub-sections", () => {
    expect(of("Draw · Anchors and paths").map(short)).toEqual([
      "addAnchor",
      "deleteAnchor",
      "convertAnchor",
      "curvature",
      "lassoSelect",
      "reshape",
      "typeOnPath",
    ]);
    expect(of("Draw · Vector brushes").map(short)).toEqual([
      "paintbrush",
      "blobBrush",
      "eraserBrush",
      "width",
    ]);
    const subs = (f: string) => [
      ...new Set(of(f).flatMap((t) => (t.subsection ? [t.subsection] : []))),
    ];
    expect(families.map(subs)).toEqual([
      ["Selection and reshaping"],
      [],
      ["Shape and cut"],
      [],
      ["Perspective"],
      ["Selected instance"],
    ]);
  });
});
