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

// THE MENU TREE, SNAPSHOTTED (editor ADR 1248, Direct Layout MN-1). The
// editor's own menu rows — the canvas app's (`hostMenuRows`), the shell's
// (the Settings toggles, Open…, Export PDF…, Search commands…, Focus
// workspace) and the Window and Plugins rows the built-in panels derive —
// rendered as the menu bar renders them: every top-level menu in the bar's
// order, every submenu, every row with its label, command, order and
// group, the separators between groups and the headings above them, each
// toggle's state, each computed label, the seams, the label lines, the
// icons and the shown accelerators, in English and in German.
//
// When a row's placement moves out of its module into the placement
// tables, or a route changes shape, nothing a user sees may change: the
// snapshot (menu-tree.snapshot.txt; menu-tree.direct.snapshot.txt for the
// Direct Layout body) was written before the move and holds after it. A deliberate change of the menus rewrites it with
// UPDATE_MENU_TREE=1 and shows up in review as the diff of what users see.

import { readFileSync, writeFileSync } from "node:fs";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  buildMenuTree,
  menuLabel,
  menuPlacements,
  routeAddress,
  routeName,
  useOptionalPaged,
  useRegistries,
  type MenuLeaf,
  type MenuNode,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import {
  BUILT_IN_LOCALES,
  createStrings,
  type Strings,
} from "@paged-media/strings";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import "../../src/app/strings";
import { hostMenuRows } from "../../src/commands/host-menu";
import { BUILT_IN_PANELS } from "../../src/panels/built-in-panels";
import { withoutDevelopmentPanels } from "../../src/panels/development-panels";
import { withWindowCategories } from "../../src/panels/window-categories";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { SHELL_BODIES, TestShell, type ShellBody } from "../support/test-shell";

const SNAPSHOT: Record<ShellBody, URL> = {
  legacy: new URL("./menu-tree.snapshot.txt", import.meta.url),
  direct: new URL("./menu-tree.direct.snapshot.txt", import.meta.url),
};

// One mode whose dock shows a stub: the menus read the panels' registry
// entries, never their components, and mounting the real docks would only
// render panels nobody asserts on.
const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "mode-design",
    order: 0,
    slots: { left: "test.left" },
  },
];

function Capture({
  onReady,
}: {
  onReady(r: ShellRegistries, paged: unknown): void;
}) {
  const registries = useRegistries();
  const paged = useOptionalPaged();
  useEffect(() => {
    onReady(registries, paged);
  });
  return null;
}

afterEach(() => cleanup());

async function settle() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** The registries and the editor state of a mounted shell holding the
 *  editor's built-in panels and the canvas app's menu rows. */
async function mountEditorMenus(body?: ShellBody) {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.newBlankDocument(612, 792);
  const built = withoutDevelopmentPanels(
    {
      panels: withWindowCategories(BUILT_IN_PANELS),
      modes: MODES,
      panelRail: [],
    },
    false,
  );
  let registries: ShellRegistries | null = null;
  let paged: unknown = null;
  await act(async () => {
    render(
      <TestShell
        client={client}
        shell={body}
        panels={built.panels}
        tools={BUILT_IN_TOOLS}
        modes={built.modes}
      >
        <Capture
          onReady={(r, p) => {
            registries = r;
            paged = p;
          }}
        />
      </TestShell>,
    );
  });
  await settle();
  const r = registries as ShellRegistries | null;
  if (!r) throw new Error("the shell did not mount");
  for (const row of hostMenuRows()) r.menus.register(row);
  await settle();
  return { registries: r, paged };
}

/** A computed value as the bar shows it: a throw falls back. */
function read<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** One level of the tree, as `renderNodes` (MenuBar.tsx) draws it. */
function renderLevel(
  nodes: MenuNode[],
  depth: number,
  strings: Strings,
  state: unknown,
  out: string[],
): void {
  const pad = "  ".repeat(depth);
  const sections = new Set(nodes.map((n) => n.group ?? "")).size;
  let lastGroup: string | undefined;
  nodes.forEach((node, idx) => {
    if (idx > 0 && node.group !== lastGroup) out.push(`${pad}---`);
    if (
      sections > 1 &&
      node.groupLabel &&
      (idx === 0 || node.group !== lastGroup)
    )
      out.push(`${pad}## ${menuLabel(strings, node.groupLabel)}`);
    lastGroup = node.group;
    if (node.type === "submenu") {
      out.push(
        `${pad}> ${menuLabel(strings, node.label)}  {order ${node.order}, group ${node.group ?? "-"}}`,
      );
      renderLevel(node.children, depth + 1, strings, state, out);
      return;
    }
    out.push(`${pad}${leafLine(node, strings, state)}`);
  });
}

function leafLine(leaf: MenuLeaf, strings: Strings, state: unknown): string {
  const label = leaf.panelOf
    ? `${menuLabel(strings, leaf.panelOf)} (panel)`
    : menuLabel(strings, leaf.label);
  const parts = [label];
  const { checked, labelFor } = leaf;
  if (checked !== undefined) {
    const on = read(
      () => (typeof checked === "function" ? checked(state) : checked),
      false,
    );
    parts.push(on === "mixed" ? "[-]" : on ? "[x]" : "[ ]");
  }
  if (labelFor) {
    // The version line names the running engine; the snapshot does not
    // pin a release.
    const shown = read(() => labelFor(state), null)?.replace(
      /\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?/g,
      "<version>",
    );
    parts.push(`= ${shown ?? "(static)"}`);
  }
  if (leaf.disabled) parts.push("(soon)");
  if (leaf.kind === "label") parts.push("(label line)");
  if (leaf.when) parts.push("(when)");
  if (leaf.icon) parts.push(`icon ${leaf.icon}`);
  if (leaf.accelerator) parts.push(`key ${leaf.accelerator}`);
  parts.push(
    `{${leaf.command}, order ${leaf.order}, group ${leaf.group ?? "-"}}`,
  );
  return parts.join("  ");
}

function renderTree(
  registries: ShellRegistries,
  strings: Strings,
  state: unknown,
): string {
  const out: string[] = [];
  for (const [top, nodes] of buildMenuTree(registries.menus.list())) {
    out.push(`# ${menuLabel(strings, top)}`);
    renderLevel(nodes, 1, strings, state, out);
  }
  return out.join("\n");
}

describe("the editor's menu tree", () => {
  test.each(SHELL_BODIES)(
    "renders as the snapshot, in English and in German (%s body)",
    async (body) => {
      const { registries, paged } = await mountEditorMenus(body);
      const en = createStrings("en");
      const de = createStrings("de", BUILT_IN_LOCALES.de);
      const rendered = [
        "# The editor's menu tree (apps/canvas/test/shell/menu-tree.dom.test.tsx).",
        "# Rewrite with UPDATE_MENU_TREE=1; every change here is a change users see.",
        "",
        "## English",
        renderTree(registries, en, paged),
        "",
        "## Deutsch",
        renderTree(registries, de, paged),
        "",
      ].join("\n");
      if (process.env.UPDATE_MENU_TREE === "1")
        writeFileSync(SNAPSHOT[body], rendered);
      expect(rendered).toBe(readFileSync(SNAPSHOT[body], "utf8"));
    },
  );

  test("every row of the placement tables is registered, and every registered row but the families is a table's", async () => {
    const { registries } = await mountEditorMenus();
    const key = (r: { command: string; route?: string; path: string }) =>
      `${r.command} ${routeName(r)}`;
    const tables = menuPlacements().map(key);
    const routes = registries.menus.routes();
    const live = new Set(routes.map(key));
    // No orphan: a table row nothing registers would be a dead id. The
    // Direct Layout body's rows and the preview build's are registered
    // only there (direct-layout-menus.dom.test.tsx holds them).
    const elsewhere = new Set(
      menuPlacements()
        .filter((r) => r.body === "direct" || r.preview)
        .map(key),
    );
    expect(tables.filter((k) => !live.has(k) && !elsewhere.has(k))).toEqual([]);
    // No stray: what is not a table's row is a family the panels and the
    // effect catalog derive (named "window", "plugins" or by its address
    // under Object ▸ Effects).
    const inTables = new Set(tables);
    const strays = routes
      .filter((r) => !inTables.has(key(r)))
      .filter((r) => {
        const name = routeName(r);
        const address = routeAddress(r);
        return (
          name !== "window" &&
          name !== "plugins" &&
          !(name === address && address.startsWith("Object/Effects/"))
        );
      })
      .map((r) => `${routeAddress(r)} (${r.command}, route ${routeName(r)})`);
    expect(strays).toEqual([]);
  });
});
