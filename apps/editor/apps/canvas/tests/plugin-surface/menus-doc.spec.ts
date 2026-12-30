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

// PLUGIN MENUS — paged.doc (modules/doc/packages/doc-bundle/src/menu.ts).
//
// One entry: Insert ▸ Documents and embeds ▸ Word document… (it was
// Object ▸ Insert Word document…).
//
// WHAT EVERY ENTRY OWES, asserted per entry through the real menu bar
// (menu-driver.ts says where an entry shows and how a click is observed):
//
//   · without a document it is GREYED and a click runs nothing (the SDK
//     scopes every plugin entry to "a document is open");
//   · with one it is enabled, and a click runs exactly its command, once,
//     with no payload, and the handler settles without throwing;
//   · what the click then does, where the editor can see it: the panel it
//     raises (`host.shell.openPanel`), the file it asks for
//     (`host.shell.pickFile`, answered "cancelled"), the document it changes
//     (an IDML export digest) and that ONE Undo takes that change back.
//
// What a command does to a richer document than the one set up here is
// the command's own suite (the bundle's unit and headless tests); this file
// is about the menu entry: reachable, gated, wired to its command.

import { expect, test, type Page } from "@playwright/test";
import { covers } from "@paged-media/test-kit";

import { clickEntry, expectGreyedAndInert, openMenuPages } from "./menu-driver";

test.describe.serial("plugin menus — paged.doc", () => {
  let bare: Page;
  let live: Page;
  let close: () => Promise<void>;

  test.beforeAll(async ({ browser }, info) => {
    ({ bare, live, close } = await openMenuPages(browser, info.project.use));
  });
  test.afterAll(async () => {
    await close();
  });

  test("Insert/Documents and embeds/Word document… — Insert ▸ Word document… asks for a Word or RTF file", async () => {
    covers("menu:Insert/Documents and embeds/Word document…");
    await expectGreyedAndInert(
      bare,
      "Insert/Documents and embeds/Word document…",
    );
    const out = await clickEntry(
      live,
      "Insert/Documents and embeds/Word document…",
      "media.paged.doc.command.placeDoc",
    );
    expect(out.shell).toEqual([
      // Every Word file the importer reads (doc ADR 616): the macro-enabled
      // document and template, RTF and OpenDocument.
      {
        door: "pickFile",
        arg: '{"accept":[".docx",".dotx",".docm",".dotm",".rtf",".odt",".ott"]}',
      },
    ]);
    expect(out.after, "a cancelled pick leaves the document alone").toBe(
      out.before,
    );
  });
});
