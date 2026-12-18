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

// Help ▸ About Paged…, Help ▸ Copy version details and Insert ▸ Table… on
// the headless editor (the real engine, the app's registrations): each
// row's command runs through the registry and opens its dialog or copies
// the version lines; nothing leaves the editor (Report an issue… opens a
// form the user reviews, and only on its own button).

import { afterEach, describe, expect, test } from "bun:test";

import { scopeOf } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  openHelpDialogOf,
  versionDetails,
} from "../../src/commands/app/help-support";
import { insertTableOpen } from "../../src/commands/insert/table-dialog";
import { createHeadlessEditor, type HeadlessEditor } from "./harness";

let ed: HeadlessEditor | null = null;
afterEach(() => {
  ed?.dispose();
  ed = null;
});

const rowOf = (e: HeadlessEditor, command: string) =>
  e.registries.menus.list().find((m) => m.command === command);

describe("Help and Insert dialogs on the headless editor", () => {
  test("About Paged… opens the version details; Report an issue… opens the review form", async () => {
    covers(
      "command:paged.help.version",
      "menu:Help/About Paged…",
      "command:paged.help.reportIssue",
      "menu:Help/Report an issue…",
    );
    const e = (ed = await createHeadlessEditor({ blank: [612, 792] }));
    expect(rowOf(e, "paged.help.version")?.path).toBe("Help/About Paged…");
    expect(openHelpDialogOf(scopeOf(e.editor))).toBeNull();
    await e.invoke("paged.help.version");
    expect(openHelpDialogOf(scopeOf(e.editor))).toBe("about");
    await e.invoke("paged.help.reportIssue");
    expect(openHelpDialogOf(scopeOf(e.editor))).toBe("report");
  });

  test("Copy version details copies the lines About shows", async () => {
    covers("command:paged.help.copyVersion", "menu:Help/Copy version details");
    const e = (ed = await createHeadlessEditor({ blank: [612, 792] }));
    const written: string[] = [];
    const had = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => void written.push(text) },
    });
    try {
      await e.invoke("paged.help.copyVersion");
      expect(written).toEqual([versionDetails()]);
      expect(written[0]).toMatch(/Engine 0\.\d+\.\d+/);
    } finally {
      if (had) Object.defineProperty(navigator, "clipboard", had);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  test("Insert ▸ Table… opens the size dialog on a document", async () => {
    covers("command:paged.insert.tableDialog", "menu:Insert/Table…");
    const e = (ed = await createHeadlessEditor({ blank: [612, 792] }));
    expect(rowOf(e, "paged.insert.tableDialog")?.path).toBe("Insert/Table…");
    expect(insertTableOpen(scopeOf(e.editor))).toBe(false);
    await e.invoke("paged.insert.tableDialog");
    expect(insertTableOpen(scopeOf(e.editor))).toBe(true);
  });
});
