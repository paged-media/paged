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

// Developer surfaces (the brief's §23): only a permitted development
// profile loads them. The editor's instance decides at registration, so a
// restricted session (a filler, a viewer) never has the console, even in a
// development build, even when its profile names it, and even when the
// layout it restores was saved with the console open: the whole shell over
// the real engine, its Window menu, its search and its commands.

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  createEditorScope,
  notifyPalette,
  resolveProfile,
  setChromeStorageScope,
  setEditorStorage,
  type EditorProfile,
  PagedShell,
  useRegistries,
  type ModeContribution,
  type ShellRegistries,
  type StorageAdapter,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import "../../src/app/strings";
import { registeredSurfaces } from "../../src/app/registered-surfaces";
import { profileAllowsDevelopmentPanels } from "../../src/panels/development-panels";
import { PRESETS } from "../../src/profiles/presets";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";

const REPL = "paged.repl";
const SHOW_REPL = `paged.panel.show.${REPL}`;
const DEVELOPER = [
  "paged.data-source",
  "paged.data-grid",
  "paged.schema-list-demo",
  "paged.schema-tree-demo",
  REPL,
];

const MODES: ModeContribution[] = [
  { id: "design", title: "Design", icon: "mode-design", order: 0 },
];

function Capture({ onReady }: { onReady(r: ShellRegistries): void }) {
  const registries = useRegistries();
  useEffect(() => {
    onReady(registries);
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

/** An editor's shell, its panels as the instance registers them, over the
 *  real engine and the given storage. */
async function mountEditor(profile: EditorProfile, storage: StorageAdapter) {
  // What `createEditorInstance` does, without the app's root: resolve the
  // profile, register what it permits in this development build, keep the
  // settings in `storage`.
  const resolved = resolveProfile(profile, PRESETS).profile;
  const scope = createEditorScope();
  setEditorStorage(scope, storage);
  setChromeStorageScope(scope, resolved.storageScope);
  const instance = { scope, surfaces: registeredSurfaces(resolved, true) };
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.newBlankDocument(612, 792);
  let registries: ShellRegistries | null = null;
  const view = render(
    <PagedShell
      client={client}
      scope={instance.scope}
      ownsPage={false}
      guardUnload={false}
      panels={[...instance.surfaces.panels]}
      tools={BUILT_IN_TOOLS}
      modes={MODES}
      initialMode="design"
      canvasComponent={() => <div data-test-canvas />}
    >
      <Capture
        onReady={(r) => {
          registries = r;
        }}
      />
    </PagedShell>,
  );
  await settle();
  const r = registries as ShellRegistries | null;
  if (!r) throw new Error("the shell did not mount");
  return { instance, registries: r, view };
}

describe("Developer surfaces", () => {
  test("a restricted session is no development profile, whatever its build", () => {
    expect(
      profileAllowsDevelopmentPanels({ role: "editor", features: {} }),
    ).toBe(true);
    expect(
      profileAllowsDevelopmentPanels({ role: "filler", features: {} }),
    ).toBe(false);
    expect(
      profileAllowsDevelopmentPanels({ role: "viewer", features: {} }),
    ).toBe(false);
    expect(
      profileAllowsDevelopmentPanels({
        role: "editor",
        features: { "panels:development": false },
      }),
    ).toBe(false);
  });

  test("23.01–23.05: a standard profile in a production build registers none of the developer surfaces; a development profile registers each, marked for the Development only label", () => {
    covers("panel:paged.repl");
    const full = resolveProfile({ extends: "full" }, PRESETS).profile;
    const production = registeredSurfaces(full, false).panels.map((p) => p.id);
    for (const id of DEVELOPER) expect(production).not.toContain(id);
    const development = registeredSurfaces(full, true).panels;
    for (const id of DEVELOPER) {
      const panel = development.find((p) => p.id === id);
      expect(panel?.devOnly).toBe(true);
    }
  });

  test("DL-23.05 — Restore a development layout containing the console in a restricted template profile: the console is absent from that layout, menus, search and direct command execution", async () => {
    covers("panel:paged.repl");
    const values = new Map<string, string>();
    const storage: StorageAdapter = {
      getItem: (k) => values.get(k) ?? null,
      setItem: (k, v) => void values.set(k, v),
      removeItem: (k) => void values.delete(k),
      keys: () => [...values.keys()],
    };

    // A development profile: the console is there, labelled, and opened
    // into the layout this storage keeps.
    const dev = await mountEditor({ extends: "full" }, storage);
    expect(dev.instance.surfaces.panels.map((p) => p.id)).toContain(REPL);
    await act(() => dev.registries.commands.invoke(SHOW_REPL));
    await settle();
    expect(
      dev.view.container
        .querySelector(`[data-panel-host="${REPL}"]`)
        ?.querySelector("[data-developer-surface]")?.textContent,
    ).toBe("Development only");
    // The layout is written after a short debounce.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    const saved = [...values.entries()].filter(([, v]) => v.includes(REPL));
    expect(saved.length).toBeGreaterThan(0);
    dev.view.unmount();
    cleanup();

    // The same storage under a restricted template profile, in the same
    // development build, naming the console in its own panel list too.
    const fill = await mountEditor(
      {
        extends: "full",
        role: "filler",
        panels: ["paged.template.form", REPL],
      },
      storage,
    );
    const ids = fill.instance.surfaces.panels.map((p) => p.id);
    for (const id of DEVELOPER) expect(ids).not.toContain(id);
    // Not in the restored layout.
    expect(
      fill.view.container.querySelector(`[data-panel-host="${REPL}"]`),
    ).toBeNull();
    // Not in a menu.
    const menuRows = fill.registries.menus
      .list()
      .filter((m) => m.command === SHOW_REPL || m.path.includes("REPL"));
    expect(menuRows).toEqual([]);
    // Not in search.
    await act(async () => notifyPalette(fill.instance.scope, "open"));
    const input = await waitFor(() => {
      const el = document.body.querySelector<HTMLInputElement>("[cmdk-input]");
      if (!el) throw new Error("no palette");
      return el;
    });
    act(() => {
      fireEvent.change(input, { target: { value: "REPL" } });
    });
    await settle();
    expect(
      document.body.querySelector(`[cmdk-item][data-value="${SHOW_REPL}"]`),
    ).toBeNull();
    // Not by direct command execution.
    expect(fill.registries.commands.get(SHOW_REPL)).toBeUndefined();
    let refused = false;
    await act(() =>
      fill.registries.commands.invoke(SHOW_REPL).catch(() => {
        refused = true;
      }),
    );
    expect(refused).toBe(true);
    await settle();
    expect(
      fill.view.container.querySelector(`[data-panel-host="${REPL}"]`),
    ).toBeNull();
  });
});
