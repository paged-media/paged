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

// Every icon the Direct Layout catalogue names resolves to an in-house
// glyph (the brief, §04; editor ADR 1248). The catalogue names its icons
// as its study renders drew them; `CATALOGUE_ICONS` (packages/ui) maps
// each to a glyph of the registries. A new catalogue name without a
// mapping, or a mapping to a glyph that is not registered, fails here.
// The grammar §04 asks for has its glyphs, and they are distinct.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { CATALOGUE_ICONS, catalogueIcon, hasIcon } from "@paged-media/ui";

const CATALOGUE = resolve(
  import.meta.dir,
  "..",
  "..",
  "..",
  "..",
  "docs",
  "design",
  "direct-layout",
  "catalogue.json",
);

type Row = [string, ...unknown[]];
interface Study {
  readonly rows?: readonly Row[];
}

/** The icon names a catalogue study uses: the fourth cell of a current,
 *  item, row or active row, and every name of a tools row. */
function catalogueIconNames(): string[] {
  const { studies } = JSON.parse(readFileSync(CATALOGUE, "utf8")) as {
    studies: readonly Study[];
  };
  const names = new Set<string>();
  for (const study of studies)
    for (const row of study.rows ?? []) {
      const [kind, ...cells] = row;
      if (kind === "tools") {
        for (const cell of cells) if (typeof cell === "string") names.add(cell);
      } else if (
        (kind === "current" ||
          kind === "item" ||
          kind === "row" ||
          kind === "active") &&
        typeof cells[2] === "string" &&
        cells[2] !== ""
      )
        names.add(cells[2]);
    }
  return [...names].sort();
}

describe("the catalogue's icons", () => {
  const names = catalogueIconNames();

  test("the catalogue names icons (the reader still finds them)", () => {
    expect(names.length).toBeGreaterThan(200);
  });

  test("every catalogue icon name maps to an in-house glyph", () => {
    const unmapped = names.filter((name) => catalogueIcon(name) === undefined);
    expect(unmapped).toEqual([]);
  });

  test("every mapping names a registered glyph", () => {
    const unregistered = Object.entries(CATALOGUE_ICONS)
      .filter(([, glyph]) => !hasIcon(glyph))
      .map(([name, glyph]) => `${name} → ${glyph}`);
    expect(unregistered).toEqual([]);
  });

  test("the map holds no name the catalogue has dropped", () => {
    const known = new Set(names);
    const stale = Object.keys(CATALOGUE_ICONS).filter((n) => !known.has(n));
    expect(stale).toEqual([]);
  });

  test("the object grammar of §04 has a glyph for each distinction", () => {
    const grammar = [
      ["frame", "ui-frame"],
      ["shape", "ui-shape"],
      ["content target", "ui-content"],
      ["caret", "ui-caret"],
      ["text selection", "ui-text-selection"],
      ["frame paint", "ui-paint-frame"],
      ["content paint", "ui-paint-content"],
      ["linked", "ui-linked"],
      ["embedded", "ui-embedded"],
      ["overset", "ui-overset"],
      ["missing link", "ui-link-missing"],
      ["parent page", "ui-parent-page"],
      ["page instance", "ui-page-instance"],
      ["tool family (corner triangle)", "ui-family"],
      ["chooser (down chevron)", "ui-chevron-down"],
      ["more detail (diagonal arrow)", "ui-detail"],
      ["more commands (ellipsis)", "ui-dots"],
    ] as const;
    expect(grammar.filter(([, glyph]) => !hasIcon(glyph))).toEqual([]);
    expect(new Set(grammar.map(([, glyph]) => glyph)).size).toBe(
      grammar.length,
    );
    // The catalogue's own grammar names land on them.
    expect(catalogueIcon("Frame")).toBe("ui-frame");
    expect(catalogueIcon("TextCursor")).toBe("ui-caret");
    expect(catalogueIcon("Link")).toBe("ui-linked");
    expect(catalogueIcon("ImageOff")).toBe("ui-link-missing");
    expect(catalogueIcon("ArrowUpRight")).toBe("ui-detail");
    expect(catalogueIcon("Ellipsis")).toBe("ui-dots");
    expect(catalogueIcon("ChevronDown")).toBe("ui-chevron-down");
  });
});
