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

// Features in the mounted shell (docs/archive/editor/composable-editor-plan.md, B2): a
// feature switched off disappears from every surface that offered it, at
// once and without a reload, and comes back when switched on. A profile's
// switches are set before the first paint.

import {
  act,
  cleanup,
  queryAllByRole,
  render,
  type ByRoleMatcher,
} from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import {
  useRegistries,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import {
  SHELL_BODIES,
  TestShell,
  mountedBody,
  settle,
  testClient,
  type ShellBody,
} from "../support/test-shell";

const LEFT = "test.left";
const RIGHT = "test.right";
const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "mode-design",
    order: 0,
    slots: { left: LEFT, tabs: [RIGHT] },
  },
];

function Capture({ onRegistries }: { onRegistries(r: ShellRegistries): void }) {
  const registries = useRegistries();
  useEffect(() => {
    onRegistries(registries);
    const disposables = [
      registries.commands.register({
        id: "test.go",
        title: "Go",
        handler: () => {},
      }),
      registries.menus.register({ path: "Test/Go", command: "test.go" }),
      registries.menus.register({ path: "Test/Again", command: "test.go" }),
    ];
    return () => disposables.forEach((d) => d.dispose());
  }, [registries, onRegistries]);
  return null;
}

afterEach(() => cleanup());

async function mount(features?: Record<string, boolean>, body?: ShellBody) {
  const client = await testClient();
  let registries: ShellRegistries | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        shell={body}
        panels={[
          { id: LEFT, title: "Left", component: () => <p data-test-left /> },
          { id: RIGHT, title: "Right", component: () => <p data-test-right /> },
        ]}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        panelRail={[{ panelId: RIGHT, icon: "panel-layers", title: "Right" }]}
        features={features}
      >
        <Capture onRegistries={(r) => (registries = r)} />
      </TestShell>,
    );
  });
  await settle();
  if (!registries) throw new Error("no registries");
  const r: ShellRegistries = registries;
  const root = view.container;
  expect(mountedBody(root)).toBe(body === "direct" ? "direct" : "cockpit");
  return {
    root,
    has: (selector: string) => root.querySelector(selector) !== null,
    hasRole: (role: ByRoleMatcher, name: string) =>
      queryAllByRole(root, role, { name, hidden: true }).length > 0,
    /** Show panel `id` (its Window menu command). */
    async show(id: string) {
      await act(async () => {
        await r.commands.invoke(`paged.panel.show.${id}`);
      });
      await settle();
    },
    async set(id: string, on: boolean) {
      await act(async () => {
        r.features.set(id as never, on);
      });
      await settle();
    },
  };
}

// What both bodies offer runs on each (until the flip, editor ADR 1251).
for (const body of SHELL_BODIES) {
  describe(`features in the shell (${body} body)`, () => {
    test("a command switched off leaves the menu bar; on, it is back", async () => {
      const s = await mount(undefined, body);
      expect(s.has('[data-menu-trigger="Test"]')).toBe(true);
      await s.set("command:test.go", false);
      expect(s.has('[data-menu-trigger="Test"]')).toBe(false);
      await s.set("command:test.go", true);
      expect(s.has('[data-menu-trigger="Test"]')).toBe(true);
    });

    test("a menu path glob removes the menu's entries", async () => {
      const s = await mount(undefined, body);
      await s.set("menu:Test/*", false);
      expect(s.has('[data-menu-trigger="Test"]')).toBe(false);
    });

    test("a tool switched off leaves the rail", async () => {
      const s = await mount(undefined, body);
      expect(s.has('[data-tool-slot][data-tool="paged.tool.hand"]')).toBe(true);
      await s.set("tool:paged.tool.hand", false);
      expect(s.has('[data-tool="paged.tool.hand"]')).toBe(false);
    });

    test("a panel switched off leaves its dock", async () => {
      const s = await mount(undefined, body);
      // The cockpit seeds the mode's slots; the Direct Layout body starts
      // from the brief's groups and opens any other panel on demand.
      if (body === "direct") for (const id of [LEFT, RIGHT]) await s.show(id);
      expect(s.has("[data-test-right]")).toBe(true);
      await s.set(`panel:${RIGHT}`, false);
      expect(s.has("[data-test-right]")).toBe(false);
      expect(s.has("[data-test-left]")).toBe(true);
    });

    test("a profile's switches hold from the first paint", async () => {
      const s = await mount(
        {
          "chrome:thumbnails": false,
          "command:test.*": false,
        },
        body,
      );
      expect(s.has("[data-thumbnail-rail]")).toBe(false);
      expect(s.has('[data-menu-trigger="Test"]')).toBe(false);
    });
  });
}

// Legacy cockpit only (CL-3 deletes it with the cockpit): the panel rail's
// launchers and the cockpit's title bar have no Direct Layout counterpart.
describe("features in the cockpit", () => {
  test("a panel switched off leaves its rail launcher", async () => {
    const s = await mount(undefined, "legacy");
    expect(s.hasRole("toolbar", "Panels")).toBe(true);
    await s.set(`panel:${RIGHT}`, false);
    expect(s.hasRole("toolbar", "Panels")).toBe(false);
  });

  test("canvas furniture follows chrome features", async () => {
    const s = await mount(undefined, "legacy");
    await s.set("chrome:rulers", false);
    expect(s.has("[data-h-ruler]")).toBe(false);
    expect(s.has("[data-v-ruler]")).toBe(false);
    expect(s.has("[data-doc-title-bar]")).toBe(true);
  });
});
