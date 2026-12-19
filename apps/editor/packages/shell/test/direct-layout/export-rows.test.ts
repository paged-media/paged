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

// The header's Export ▾ (layout/direct/export-rows.ts) over the menus'
// own placement tables: a row that moves within the File menu stays in it.

import { describe, expect, test } from "bun:test";

import { menuPlacements } from "../../src/chrome/menu/placement";
import { exportRows } from "../../src/layout/direct/export-rows";

describe("Export ▾", () => {
  test("lists the File menu's other exports, in its order, wherever the menu puts them", () => {
    const rows = menuPlacements().map((p) => ({
      command: p.command,
      group: p.group,
      order: p.order,
      path: `${p.path}/${p.label}`,
    }));
    expect(exportRows(rows).map((m) => m.command)).toEqual([
      "paged.file.saveAsIdml",
      "paged.file.exportSvgPage",
      "paged.file.exportSvgSelection",
      "paged.file.assetExport",
      "paged.panel.show.paged.export-center",
    ]);
  });

  test("a bundle's export joins them; Package, Print and another menu's rows do not", () => {
    const row = (path: string, command: string, order: number) => ({
      path,
      command,
      order,
      group: "produce",
    });
    expect(
      exportRows([
        row("File/Print…", "paged.file.print", 61),
        row("File/Package for handoff…", "paged.file.package", 60),
        row("File/Other formats/Deck…", "bundle.exportDeck", 55.1),
        row("File/Export PDF…", "paged.file.exportPdf", 50),
        row("Object/Export…", "bundle.exportObject", 1),
      ]).map((m) => m.command),
    ).toEqual(["bundle.exportDeck"]);
  });
});
