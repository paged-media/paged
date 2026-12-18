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

// The Window menu's entry for a registered panel (shell/registration/
// window-menu.ts): the category it is listed under and that category's
// rank, the submenu path, a plugin's panels under Plugins ▸ <name>, the
// panels the menu does not offer, and the content-type gate.

import { describe, expect, test } from "bun:test";

import type { PanelContribution } from "../../../src/registries/panel";
import { WINDOW_CATEGORIES } from "../../../src/registries/panel";
import {
  pluginDisplayName,
  windowMenuGroup,
  windowMenuItem,
} from "../../../src/shell/registration/window-menu";
import { buildPanelToggleCommands } from "../../../src/state/commands/built-in-commands";

const panel = (
  id: string,
  title: string,
  extra: Partial<PanelContribution> = {},
): PanelContribution => ({ id, title, component: () => null, ...extra });

/** A PagedEditor handle as `panelBelongsHere` reads it. */
const editorIn = (
  activeType: string | null,
  contexts: { type: string; panelIds: string[] }[],
) => ({
  editContext: activeType ? { type: activeType } : null,
  registries: { editContexts: { list: () => contexts } },
});

describe("windowMenuGroup", () => {
  test("a declared windowCategory wins, ranked in WINDOW_CATEGORIES' order", () => {
    expect(
      windowMenuGroup(
        panel("a", "A", { windowCategory: "Color", defaultGroup: "styles" }),
      ),
    ).toEqual({
      label: "Color",
      order: WINDOW_CATEGORIES.indexOf("Color") * 10,
    });
  });

  test("else the category the defaultGroup maps to", () => {
    expect(
      windowMenuGroup(panel("a", "A", { defaultGroup: "styles" })),
    ).toEqual({ label: "Styles", order: 20 });
    expect(windowMenuGroup(panel("a", "A", { defaultGroup: "text" }))).toEqual({
      label: "Type and tables",
      order: 30,
    });
    expect(
      windowMenuGroup(panel("a", "A", { defaultGroup: "structure" })).label,
    ).toBe("Pages and layout");
    expect(
      windowMenuGroup(panel("a", "A", { defaultGroup: "cockpit" })).label,
    ).toBe("Workspace");
  });

  test("else Diagnostics (an unknown group, or none)", () => {
    expect(windowMenuGroup(panel("a", "A", { defaultGroup: "nope" }))).toEqual({
      label: "Diagnostics",
      order: WINDOW_CATEGORIES.indexOf("Diagnostics") * 10,
    });
    expect(windowMenuGroup(panel("a", "A")).label).toBe("Diagnostics");
  });

  test("a plugin panel is listed under its source, after every category", () => {
    const g = windowMenuGroup(panel("a", "A", { source: " paged.draw " }));
    expect(g.label).toBe("paged.draw");
    expect(g.order).toBeGreaterThanOrEqual(1000);
    expect(g.order).toBeGreaterThan((WINDOW_CATEGORIES.length - 1) * 10);
  });

  test("plugin sources sort by their first three characters", () => {
    const order = (source: string) =>
      windowMenuGroup(panel("a", "A", { source })).order;
    expect(order("Alpha")).toBeLessThan(order("Beta"));
    expect(order("abc")).toBe(order("ABC"));
    // Ties beyond the third character keep registration order.
    expect(order("Draw one")).toBe(order("Draw two"));
  });

  test("a blank source is no source", () => {
    expect(
      windowMenuGroup(
        panel("a", "A", { source: "  ", defaultGroup: "output" }),
      ),
    ).toEqual({
      label: "Output and review",
      order: WINDOW_CATEGORIES.indexOf("Output and review") * 10,
    });
  });
});

describe("pluginDisplayName", () => {
  test("a reverse-domain id shows its last segment, capitalised", () => {
    expect(pluginDisplayName("paged.draw")).toBe("Draw");
    expect(pluginDisplayName("media.paged.web")).toBe("Web");
  });

  test("a module that makes a kind of document is named by it (08.08)", () => {
    expect(pluginDisplayName("media.paged.slide")).toBe("Presentations");
    expect(pluginDisplayName("media.paged.sheet")).toBe("Spreadsheets");
    expect(pluginDisplayName("media.paged.doc")).toBe("Documents");
    expect(pluginDisplayName("media.paged.pdf")).toBe("PDF");
  });

  test("a display name passes unchanged", () => {
    expect(pluginDisplayName("Data merge")).toBe("Data merge");
    expect(pluginDisplayName("Paged Draw")).toBe("Paged Draw");
  });
});

describe("windowMenuItem", () => {
  test("the canvas and developer surfaces are not offered", () => {
    expect(windowMenuItem(panel("paged.canvas", "Canvas"))).toBeNull();
    expect(
      windowMenuItem(panel("paged.repl", "REPL", { devOnly: true })),
    ).toBeNull();
  });

  test("a panel opened where it is used has no Window row", () => {
    expect(
      windowMenuItem(panel("paged.models", "Models", { pointOfUse: true })),
    ).toBeNull();
  });

  test("a category is a submenu of Window, opening the panel as a tab", () => {
    const item = windowMenuItem(
      panel("paged.swatches", "Swatches", { windowCategory: "Color" }),
    );
    expect(item).toMatchObject({
      path: "Window/Color/Swatches",
      command: "paged.panel.show.paged.swatches",
      route: "window",
      group: "Panels",
      groupLabel: "Panels",
      order: 10,
    });
  });

  test("a Workspace panel is one click deep", () => {
    expect(
      windowMenuItem(
        panel("paged.pages", "Pages", { windowCategory: "Workspace" }),
      ),
    ).toMatchObject({
      path: "Window/Pages",
      group: "Workspace",
      groupLabel: "Workspace",
      order: 0,
    });
  });

  test("a plugin's panels live in Plugins ▸ <name>", () => {
    expect(
      windowMenuItem(
        panel("paged.draw.brushes", "Brushes", { source: "paged.draw" }),
      ),
    ).toMatchObject({
      path: "Plugins/Draw/Brushes",
      command: "paged.panel.show.paged.draw.brushes",
      route: "plugins",
      group: "panels",
      groupLabel: "Panels",
    });
  });

  test("a panel another, inactive context claims is not offered", () => {
    const offered = (id: string, state: unknown) =>
      (windowMenuItem(panel(id, id))!.when as (s: unknown) => boolean)(state);
    const contexts = [{ type: "sheet", panelIds: ["paged.sheet.grid"] }];
    expect(offered("paged.sheet.grid", editorIn("doc", contexts))).toBe(false);
    expect(offered("paged.sheet.grid", editorIn("sheet", contexts))).toBe(true);
    // Standing in no context, it is offered: it is where a user starts.
    expect(offered("paged.sheet.grid", editorIn(null, contexts))).toBe(true);
    // A panel no context claims is offered everywhere.
    expect(offered("paged.layers", editorIn("sheet", contexts))).toBe(true);
  });
});

// Direct Layout PN-2: a panel that absorbed retired ones keeps their names
// as aliases, carried by its show command's keywords, so the command
// palette and the panel picker find it by an old name.
describe("a merged panel's aliases", () => {
  test("ride the show command as keywords; a panel without aliases has none", () => {
    const [show] = buildPanelToggleCommands(
      panel("paged.pages", "Pages", { aliases: ["Page list", "Spreads"] }),
    );
    expect(show.id).toBe("paged.panel.show.paged.pages");
    expect(show.keywords).toBe("Page list, Spreads");
    const [plain] = buildPanelToggleCommands(panel("paged.layers", "Layers"));
    expect(plain.keywords).toBeUndefined();
  });
});
