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

// One editor shell over a real engine, mounted as an embedding host mounts
// it: in its own element, owning neither the page nor its unload question,
// with memory storage. For the embedded-editor tests.

import { act, render } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";

import { CanvasClient, type Role } from "@paged-media/client";
import {
  REGION_IDS,
  createEditorScope,
  documentRecordOf,
  memoryStorage,
  setEditorStorage,
  useOptionalPaged,
  useRegistries,
  type EditorScope,
  type ModeContribution,
  type PagedEditor,
  type ResolvedRegion,
  type ShellObjectModelHost,
  type ShellRegistries,
  type StorageAdapter,
} from "@paged-media/shell";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { TestShell } from "../support/test-shell";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "mode-design",
    order: 0,
    slots: { left: "test.left" },
  },
];

export async function settle() {
  for (let i = 0; i < 8; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
}

function Capture({
  onReady,
}: {
  onReady(r: ShellRegistries, paged: PagedEditor | null): void;
}) {
  const registries = useRegistries();
  const paged = useOptionalPaged();
  useEffect(() => {
    onReady(registries, paged);
  });
  return null;
}

export const regions = (actions: readonly string[]) =>
  Object.fromEntries(
    REGION_IDS.map((id) => [
      id,
      id === "actions-bar"
        ? ({ kind: "list", items: actions } satisfies ResolvedRegion)
        : ({ kind: "all", exclude: [], append: [] } satisfies ResolvedRegion),
    ]),
  ) as Record<(typeof REGION_IDS)[number], ResolvedRegion>;

export interface Mounted {
  scope: EditorScope;
  registries: ShellRegistries;
  paged: PagedEditor;
  root: HTMLElement;
  unmount(): void;
}

export async function mountShell(
  actions: readonly string[],
  options: {
    bytes?: Uint8Array;
    role?: Role;
    features?: Readonly<Record<string, boolean>>;
    children?: ReactNode;
    /** Where the host page puts the editor; the page's body by default. */
    container?: HTMLElement;
    /** The editor's settings store (memory by default). */
    storage?: StorageAdapter;
    /** Runs on the editor's scope before the shell first renders, as
     *  `createEditor` sets the host's policy. */
    before?: (scope: EditorScope) => void;
    /** The object model the editor's fields read and write, as the app
     *  hands its own to the shell (`app/root.tsx`). None by default. */
    objectModel?: (scope: EditorScope) => ShellObjectModelHost;
  } = {},
): Promise<Mounted & { client: CanvasClient; engine: EngineWorker }> {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle = options.bytes
    ? await client.loadDocument(options.bytes.slice())
    : await client.newBlankDocument(612, 792);
  if (options.role)
    await client.setSessionPolicy({ role: options.role, overrides: [] });
  const scope = createEditorScope();
  setEditorStorage(scope, options.storage ?? memoryStorage());
  // Opened, as the editor's loader leaves it.
  documentRecordOf(scope).setHandle(handle);
  options.before?.(scope);
  const host = document.createElement("div");
  (options.container ?? document.body).append(host);
  let registries: ShellRegistries | null = null;
  let paged: PagedEditor | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        scope={scope}
        embedded
        regions={regions(actions)}
        {...(options.role
          ? { sessionPolicy: { role: options.role, overrides: [] } }
          : {})}
        {...(options.features ? { features: options.features } : {})}
        {...(options.objectModel
          ? { objectModel: options.objectModel(scope) }
          : {})}
        panels={[
          { id: "test.left", title: "Left", component: () => <p>left</p> },
        ]}
        modes={MODES}
        canvasComponent={() => <button data-test-canvas>canvas</button>}
      >
        <Capture
          onReady={(r, p) => {
            registries = r;
            paged = p;
          }}
        />
        {options.children}
      </TestShell>,
      { container: host },
    );
  });
  await settle();
  const root = host.querySelector<HTMLElement>("[data-paged-editor]");
  if (!registries || !paged || !root)
    throw new Error("the shell did not mount");
  return {
    client,
    engine,
    scope,
    registries,
    paged,
    root,
    unmount: () => {
      view.unmount();
      host.remove();
      client.dispose();
    },
  };
}
