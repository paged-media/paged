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

// The workspace's own menu rows (the brief's 08.09; editor ADR 1248,
// MN-3): the whole PagedShell in happy-dom over the real engine. The
// workspace registers them while it is mounted, each where its placement
// table puts it; Window ▸ Workspace is a chooser with a checked row per workspace; choosing one switches to it.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  createEditorScope,
  memoryStorage,
  menuPlacements,
  MULTIPLE_DOCUMENTS_FEATURE,
  routeAddress,
  setEditorStorage,
  useRegistries,
  type ModeContribution,
  type ShellRegistries,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import { covers } from "@paged-media/test-kit";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { TestShell } from "../support/test-shell";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "panel-canvas",
    order: 0,
    slots: { left: "paged.pages" },
  },
  {
    id: "review",
    title: "Review",
    icon: "panel-canvas",
    order: 1,
    slots: { left: "paged.pages" },
  },
];

function Capture({ onRegistries }: { onRegistries(r: ShellRegistries): void }) {
  const registries = useRegistries();
  useEffect(() => {
    onRegistries(registries);
  }, [registries, onRegistries]);
  return null;
}

/** The workspace's own rows: its verbs, the document steps and Focus. */
const WORKSPACE_ROW =
  /^paged\.(workspace\..+|document\.(next|previous)|view\.focusWorkspaceOptions)$/;

afterEach(() => cleanup());

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

async function mount() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.newBlankDocument(612, 792);
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  let registries: ShellRegistries | null = null;
  await act(async () => {
    render(
      <TestShell
        client={client}
        scope={scope}
        embedded
        panels={[
          {
            id: "paged.pages",
            title: "Pages",
            component: () => <p>Pages</p>,
          },
        ]}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        // Window ▸ Documents is there where several may be open (ADR 1250).
        features={{ [MULTIPLE_DOCUMENTS_FEATURE]: true }}
      >
        <Capture
          onRegistries={(r) => {
            registries = r;
          }}
        />
      </TestShell>,
    );
  });
  await settle();
  return registries! as ShellRegistries;
}

describe("the workspace's menu rows (MN-3)", () => {
  test("every row of the docks, the documents and Focus options is registered where its table puts it", async () => {
    covers("menu:Window/Find panel…");
    covers("menu:Window/Reset current workspace…");
    covers("menu:Window/Documents/Next document");
    covers("menu:Window/Documents/Previous document");
    const registries = await mount();
    const live = new Map(
      registries.menus
        .routes()
        .map((r) => [`${r.command} ${r.route ?? "menu"}`, routeAddress(r)]),
    );
    const rows = menuPlacements().filter((r) => WORKSPACE_ROW.test(r.command));
    expect(rows.length).toBeGreaterThan(8);
    for (const row of rows)
      expect(live.get(`${row.command} ${row.route ?? "menu"}`)).toBe(
        routeAddress(row),
      );
  });

  test("Window ▸ Workspace chooses a workspace: a checked row each, the current one checked", async () => {
    const registries = await mount();
    const choices = registries.menus
      .routes()
      .filter((r) => r.command.startsWith("paged.workspace.choose."));
    expect(choices.map((r) => routeAddress(r))).toEqual([
      "Window/Workspace/Design",
      "Window/Workspace/Review",
    ]);
    const checked = () =>
      choices.map((r) =>
        typeof r.checked === "function" ? r.checked(null as never) : r.checked,
      );
    expect(checked()).toEqual([true, false]);
    await act(async () => {
      await registries.commands.invoke("paged.workspace.choose.review");
    });
    await settle();
    expect(checked()).toEqual([false, true]);
  });
});
