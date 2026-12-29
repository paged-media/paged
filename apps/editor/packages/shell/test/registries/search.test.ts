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

// The search provider registry (registries/search.ts; Direct Layout MN-2):
// unique ids, providers listed by order then registration, the words all
// providers add for a command (a provider that throws adds none), and
// which results the host offers.

import { describe, expect, test } from "bun:test";

import {
  createSearchProviderRegistry,
  resultOffered,
} from "../../src/registries/search";
import { createFeatureStore } from "../../src/state/features";
import { createMenuRegistry } from "../../src/registries/menu";
import { createCommandRegistry } from "../../src/registries/command";
import { settingsSearchProvider } from "../../src/chrome/search-settings";
import { createStrings } from "@paged-media/strings";

describe("search providers", () => {
  test("ids are unique; a dispose removes only its own registration", () => {
    const r = createSearchProviderRegistry();
    let changes = 0;
    r.onChange(() => void changes++);
    const a = r.register({ id: "a" });
    expect(() => r.register({ id: "a" })).toThrow();
    a.dispose();
    a.dispose();
    expect(r.get("a")).toBeUndefined();
    expect(changes).toBe(2);
  });

  test("listed by order, then by registration", () => {
    const r = createSearchProviderRegistry();
    r.register({ id: "late", order: 200 });
    r.register({ id: "first" });
    r.register({ id: "second" });
    r.register({ id: "early", order: 10 });
    expect(r.list().map((p) => p.id)).toEqual([
      "early",
      "first",
      "second",
      "late",
    ]);
  });

  test("a command's words come from every provider, once each; one that throws adds none", () => {
    const r = createSearchProviderRegistry();
    r.register({
      id: "a",
      aliases: (c) => (c === "x" ? ["Old › Path", "term"] : []),
    });
    r.register({ id: "b", aliases: () => ["term"] });
    r.register({
      id: "c",
      aliases: () => {
        throw new Error("broken");
      },
    });
    expect(r.aliasesOf("x")).toEqual(["Old › Path", "term"]);
    expect(r.aliasesOf("y")).toEqual(["term"]);
  });

  test("a result is offered when every feature it names is and its command is", () => {
    const features = createFeatureStore();
    features.disable("panel:forbidden");
    const offered = (c: string) => c !== "t.gone";
    expect(resultOffered({}, features, offered)).toBe(true);
    expect(
      resultOffered({ features: ["panel:forbidden"] }, features, offered),
    ).toBe(false);
    expect(resultOffered({ features: ["panel:fine"] }, features, offered)).toBe(
      true,
    );
    expect(resultOffered({ command: "t.gone" }, features, offered)).toBe(false);
  });
});

describe("the settings search finds", () => {
  test("Edit ▸ Settings rows the host offers, each standing for its command and saying whether it is on", async () => {
    const menus = createMenuRegistry();
    const commands = createCommandRegistry(() => null);
    const features = createFeatureStore();
    const ran: string[] = [];
    for (const id of ["t.dark", "t.light", "t.hints", "t.elsewhere"])
      commands.register({ id, title: id, handler: () => void ran.push(id) });
    menus.register({
      command: "t.dark",
      path: "Edit/Settings/Appearance",
      label: "Dark",
      checked: () => true,
    });
    menus.register({
      command: "t.light",
      path: "Edit/Settings/Appearance",
      label: "Light",
      checked: false,
    });
    menus.register({
      command: "t.hints",
      path: "Edit/Settings",
      label: "Keep modifier hints visible",
    });
    menus.register({
      command: "t.elsewhere",
      path: "View",
      label: "Not a setting",
    });
    // The settings directory is the command, not one of its settings.
    commands.register({
      id: "paged.settings.open",
      title: "Settings…",
      handler: () => {},
    });
    menus.register({
      path: "Edit/Settings",
      command: "paged.settings.open",
      label: "All settings…",
    });
    features.disable("menu:Edit/Settings/Appearance/Light");
    const provider = settingsSearchProvider({ menus, commands, features });
    const strings = createStrings("en");
    const results = await provider.results!({
      state: null,
      scope: null as never,
      strings,
    });
    expect(results.map((r) => [r.title, r.detail ?? null, r.command])).toEqual([
      ["Appearance ▸ Dark", "On", "t.dark"],
      ["Keep modifier hints visible", null, "t.hints"],
    ]);
    await results[0]!.primary.run({
      state: null,
      scope: null as never,
      strings,
      opener: null,
    });
    expect(ran).toEqual(["t.dark"]);
  });
});
