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

// The whole editor in happy-dom over the real engine, as `mountEditor`
// builds it: the instance `createEditorInstance` makes from a profile (the
// standard one, `full`, by default; a production build unless asked), the
// shell with every panel, tool and mode the instance registers, and the
// app's own `PluginBundles` loading the profile's module bundles through
// the editor's bundle loader and host options. A rig names the bundles it
// loads (each module's engine wasm is read from the disk where the
// browser would fetch it); the shell, its menus, its search and its docks
// are the standard editor's.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useEffect, useLayoutEffect } from "react";

import { CanvasClient, type DocumentHandle } from "@paged-media/client";
import {
  PagedShell,
  notifyPalette,
  useDocument,
  usePaged,
  useRegistries,
  type PagedEditor,
  type ShellRegistries,
} from "@paged-media/shell";

import "../../../src/app/strings";
import {
  EditorInstanceProvider,
  type EditorInstance,
} from "../../../src/app/instance";
import { createEditorInstance } from "../../../src/app/mount";
import { PluginBundles } from "../../../src/app/plugin-bundles";
import { EngineWorker, headlessEngine } from "../../panels/engine-worker";
import { wasmFromDisk } from "../../panels/support/module-panel";

export async function settle(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** Wait until `ok` holds, settling between tries. */
export async function until(ok: () => boolean, tries = 200): Promise<void> {
  for (let i = 0; i < tries && !ok(); i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  if (!ok()) throw new Error("the editor never got there");
}

function Capture({
  handle,
  onReady,
}: {
  handle: DocumentHandle;
  onReady(r: ShellRegistries, paged: PagedEditor): void;
}) {
  const registries = useRegistries();
  const paged = usePaged();
  // The blank document is the shell's open document, as the chrome's own
  // New would make it.
  const { setHandle } = useDocument();
  useLayoutEffect(() => setHandle(handle), [handle, setHandle]);
  useEffect(() => {
    onReady(registries, paged);
  });
  return null;
}

export interface StandardEditor {
  instance: EditorInstance;
  registries: ShellRegistries;
  client: CanvasClient;
  container: HTMLElement;
  /** The editor handle as the shell renders it now (its tool, selection,
   *  edit context). */
  paged(): PagedEditor;
  /** Open the palette and type `query`; the result rows by command id. */
  search(query: string): Promise<HTMLElement[]>;
  dispose(): void;
}

export interface StandardEditorOptions {
  /** A preset id; default `full`, the standard editor. */
  profile?: string;
  /** A development build (its developer panels); default production. */
  devTools?: boolean;
  /** The module bundles to load, by id (the profile's others are not). */
  bundles: readonly string[];
  /** The Direct Layout workspace (its tool bar and rail); default the
   *  cockpit. */
  directLayout?: boolean;
}

export async function mountStandardEditor(
  options: StandardEditorOptions,
): Promise<StandardEditor> {
  const made = createEditorInstance({
    profile: options.profile ?? "full",
    devTools: options.devTools === true,
  });
  const instance: EditorInstance = {
    ...made,
    surfaces: {
      ...made.surfaces,
      bundles: made.surfaces.bundles.filter((b) =>
        options.bundles.includes(b.id),
      ),
    },
  };
  const restoreFetch = wasmFromDisk();
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle = await client.newBlankDocument(612, 792);
  let registries: ShellRegistries | null = null;
  let paged: PagedEditor | null = null;
  const view = render(
    <EditorInstanceProvider instance={instance}>
      <PagedShell
        client={client}
        scope={instance.scope}
        ownsPage={false}
        guardUnload={false}
        panels={instance.surfaces.panels}
        tools={instance.surfaces.tools}
        modes={instance.surfaces.modes}
        panelRail={instance.surfaces.panelRail}
        initialMode={instance.surfaces.initialMode}
        features={instance.profile.features}
        canvasComponent={() => <div data-test-canvas />}
        bindingProviders={instance.services.bindingProviders}
        objectModel={instance.services.objects.model}
        directLayout={
          options.directLayout ? { preview: true, url: true } : undefined
        }
      >
        <PluginBundles />
        <Capture
          handle={handle}
          onReady={(r, p) => {
            registries = r;
            paged = p;
          }}
        />
      </PagedShell>
    </EditorInstanceProvider>,
  );
  await settle();
  // The boot lane's bundles activate before a document is used.
  await until(() => instance.services.boot.isSettled());
  await until(() =>
    options.bundles.every((id) =>
      (instance.services.bundles.activator()?.active() ?? []).includes(id),
    ),
  );
  await settle();
  const r = registries as ShellRegistries | null;
  if (!r) throw new Error("the shell did not mount");
  return {
    instance,
    registries: r,
    client,
    container: view.container,
    paged: () => paged!,
    async search(query) {
      await act(async () => notifyPalette(instance.scope, "open"));
      await until(() => document.body.querySelector("[cmdk-input]") !== null);
      const input =
        document.body.querySelector<HTMLInputElement>("[cmdk-input]")!;
      act(() => {
        fireEvent.change(input, { target: { value: query } });
      });
      await settle();
      return [...document.body.querySelectorAll<HTMLElement>("[cmdk-item]")];
    },
    dispose() {
      view.unmount();
      cleanup();
      restoreFetch();
    },
  };
}
