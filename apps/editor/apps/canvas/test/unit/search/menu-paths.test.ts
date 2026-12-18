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

// Old menu paths find their commands (Direct Layout MN-2, RC2; editor ADR
// 1248): the search provider over the menu migration table gives every
// command the brief moves the address it had, in English and in German,
// and a panel's row also with the panel's title in the editor's language.

import { afterEach, describe, expect, test } from "bun:test";

import {
  activeStrings,
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";

import "../../../src/app/strings";
import * as migration from "../../../src/commands/menu-migration";
import { menuPathsSearchProvider } from "../../../src/search/menu-paths";

const { MENU_MIGRATION, menuPathAliases } = migration;

const SCRIPT = "paged.panel.show.paged.script-editor";
const en = createStrings("en");
const de = createStrings("de", BUILT_IN_LOCALES.de);
const initial = activeStrings();

afterEach(() => setActiveStrings(initial));

/** A panel registry that knows the Script panel by its title in the
 *  editor's language. */
const panels = {
  get: (id: string) =>
    id === "paged.script-editor"
      ? ({
          id,
          title: activeStrings().locale === "de" ? "Skript" : "Script",
        } as never)
      : undefined,
};

describe("old menu paths as aliases", () => {
  test("Window ▸ Utilities ▸ Script, in English and in German", () => {
    const provider = menuPathsSearchProvider(panels, migration);
    const english = provider.aliases!(SCRIPT);
    expect(english).toContain("Window › Utilities › Script");
    expect(english).toContain("Fenster › Hilfsprogramme › Script");

    setActiveStrings(de);
    const german = menuPathsSearchProvider(panels, migration).aliases!(SCRIPT);
    // The panel's own German title, which the menus' words do not hold.
    expect(german).toContain("Fenster › Hilfsprogramme › Skript");
  });

  test("every command the table moves is found by each address it had, in every shipped language", () => {
    const provider = menuPathsSearchProvider(
      { get: () => undefined },
      migration,
    );
    const missing: string[] = [];
    for (const m of MENU_MIGRATION) {
      if (!m.command || m.to === m.from) continue;
      const aliases = provider.aliases!(m.command);
      for (const path of menuPathAliases(m.from, [en, de]))
        if (!aliases.includes(path)) missing.push(`${m.command}: ${path}`);
    }
    expect(missing).toEqual([]);
  });

  test("a command the table does not name gains no words", () => {
    const provider = menuPathsSearchProvider(
      { get: () => undefined },
      migration,
    );
    expect(provider.aliases!("t.not.in.the.table")).toEqual([]);
  });
});
