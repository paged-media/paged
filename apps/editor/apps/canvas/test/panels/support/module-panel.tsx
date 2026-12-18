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

// A module's schema panel in the editor, over the real engines (Direct
// Layout MC, the schema renderer v2's acceptance tests): the panel harness
// opens the document in the editor's engine, the module's bundle loads
// through the SAME loader and host options the editor gives every bundle
// (its object model joins the editor's object registry, its schema panels
// the editor's panel registry), and the panel renders through the host's
// schema renderer. A deck is imported once by the module itself, in the
// SDK's headless host, and opened as the `.paged` document it makes.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  Activity,
  createElement,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";

import type { BundleHost, PagedBundle } from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  loadBundle,
  silentConsole,
  type HeadlessHost,
} from "@paged-media/plugin-sdk";
import {
  CatalogRegistryProvider,
  ObjectPropertyField,
  SchemaPanelRenderer,
  type ShellSchemaPanelRendererProps,
} from "@paged-media/shell";
import { crc32 } from "@paged-media/helpers";
import { requestListFocus } from "@paged-media/shell/state/list-focus";

import { appCatalogRegistry } from "../../../src/panels/catalog-registry";
import {
  createEditorHostOptions,
  hostOptionsForPlugin,
  type EditorHostOptionDeps,
} from "../../../src/plugins/plugin-host-options";
import { mountPanel, type MountOptions, type PanelHarness } from "../harness";

const ROOT = new URL("../../../../../../../", import.meta.url);
/** A path from the repository root. */
export const repoPath = (path: string) => fileURLToPath(new URL(path, ROOT));
/** The canvas app: its node_modules hold the engine (canvas-wasm). */
const ENGINE_FROM = fileURLToPath(new URL("../../../", import.meta.url));
const DEFAULT_FONT = readFileSync(
  fileURLToPath(new URL("../../../public/fonts/Inter.ttf", import.meta.url)),
);

/** Under happy-dom a module engine takes its browser boot, which fetches
 *  its wasm by URL: answer that fetch from the disk. Returns the restore. */
export function wasmFromDisk(): () => void {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      input instanceof URL
        ? input.href
        : typeof input === "string"
          ? input
          : input.url;
    if (url.endsWith(".wasm")) {
      const path = url.startsWith("file:") ? fileURLToPath(url) : url;
      return new Response(readFileSync(path));
    }
    return realFetch(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = realFetch;
  };
}

/** The SDK's headless host over the engine, the module loaded; `build`
 *  makes the document (an import, edits), whose `.paged` bytes come back. */
export async function headlessDocument(
  bundle: PagedBundle,
  build: (h: HeadlessHost, host: BundleHost) => Promise<void>,
): Promise<Uint8Array> {
  const h = await createHeadlessHost({
    console: silentConsole,
    resolveFrom: ENGINE_FROM,
    defaultFont: DEFAULT_FONT,
  } as Parameters<typeof createHeadlessHost>[0]);
  try {
    let host: BundleHost | null = null;
    h.loadBundle({
      ...bundle,
      activate: (bh: BundleHost) => {
        host = bh;
        return bundle.activate(bh);
      },
    } as PagedBundle);
    await build(h, host!);
    // The core export door (a module need not declare documents.export).
    return (await h.exportDocument("paged")).bytes;
  } finally {
    h.dispose();
  }
}

// ---- zip: parts edited or added, the others copied as they are

/** `zip` with the part `name` replaced by `edit` of its text (stored). */
export function replaceZipPart(
  zip: Uint8Array,
  name: string,
  edit: (text: string) => string,
): Uint8Array {
  return editZip(zip, { edit: { [name]: edit } });
}

/** `zip` with parts edited (`edit`, by their text) and added (`add`, by
 *  their bytes), stored; every other part is copied as it is. */
export function editZip(
  zip: Uint8Array,
  changes: {
    edit?: Record<string, (text: string) => string>;
    add?: Record<string, Uint8Array>;
  },
): Uint8Array {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // The end of central directory record.
  let eocd = zip.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("zip: no end of central directory");
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const entries: Array<{
    name: string;
    method: number;
    crc: number;
    usize: number;
    data: Uint8Array;
  }> = [];
  for (let i = 0; i < count; i++) {
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = dec.decode(zip.subarray(at + 46, at + 46 + nameLen));
    const method = view.getUint16(local + 8, true);
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const size = view.getUint32(at + 20, true);
    const start = local + 30 + localName + localExtra;
    let data = zip.subarray(start, start + size);
    let crc = view.getUint32(at + 16, true);
    let usize = view.getUint32(at + 24, true);
    let m = method;
    const edit = changes.edit?.[name];
    if (edit) {
      const raw =
        method === 0
          ? data
          : new Uint8Array(Bun.inflateSync(data as Uint8Array<ArrayBuffer>));
      data = enc.encode(edit(dec.decode(raw)));
      crc = crc32(data);
      usize = data.length;
      m = 0;
    }
    entries.push({ name, method: m, crc, usize, data });
    at += 46 + nameLen + extraLen + commentLen;
  }
  for (const [name, data] of Object.entries(changes.add ?? {}))
    entries.push({
      name,
      method: 0,
      crc: crc32(data),
      usize: data.length,
      data,
    });

  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const head = new Uint8Array(30 + nameBytes.length);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, 0x04034b50, true);
    hv.setUint16(4, 20, true);
    hv.setUint16(8, e.method, true);
    hv.setUint32(14, e.crc, true);
    hv.setUint32(18, e.data.length, true);
    hv.setUint32(22, e.usize, true);
    hv.setUint16(26, nameBytes.length, true);
    head.set(nameBytes, 30);
    const dir = new Uint8Array(46 + nameBytes.length);
    const dv = new DataView(dir.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(10, e.method, true);
    dv.setUint32(16, e.crc, true);
    dv.setUint32(20, e.data.length, true);
    dv.setUint32(24, e.usize, true);
    dv.setUint16(28, nameBytes.length, true);
    dv.setUint32(42, offset, true);
    dir.set(nameBytes, 46);
    parts.push(head, e.data);
    central.push(dir);
    offset += head.length + e.data.length;
  }
  const dirSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + dirSize + 22);
  let p = 0;
  for (const c of [...parts, ...central, end]) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

// ---- the panel

/** The host's schema renderer, as the editor injects it. */
function HostSchemaPanelRenderer(props: ShellSchemaPanelRendererProps) {
  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <SchemaPanelRenderer {...props} />
    </CatalogRegistryProvider>
  );
}

export type ModulePanelHarness<S> = PanelHarness<S> & {
  /** The module's bundle host (its bindings, its object model). */
  bundleHost: BundleHost;
  /** Unmount the panel and mount it again (a reopen). */
  reopen(): Promise<void>;
  /** With `dock`: the tab shown (what the module's `openPanel` opened). */
  activeTab(): string | null;
  /** With `pages`: the page the module went to last. */
  pageShown(): string | null;
};

/** Mount `panelId`, a schema panel `bundle` contributes, on `document`. */
export async function mountModulePanel<S = undefined>(
  bundle: PagedBundle,
  panelId: string,
  options: MountOptions<S> & {
    /** Registrations before the bundle loads (host commands). */
    before?: MountOptions<S>["registries"];
    /** The right dock's tabs, as the editor keeps them (ADR 240): each a
     *  panel of the bundle, mounted, the inactive ones in a hidden
     *  <Activity> (state, DOM and scroll kept), each scrolling in its own
     *  container; the module's `openPanel` shows one. `panelId` first. */
    dock?: readonly string[];
    /** The editor's page navigation as a page shown (`goToPage` records
     *  it; supports("viewport.pages@1") is true). Default none. */
    pages?: boolean;
  },
): Promise<ModulePanelHarness<S>> {
  // The panel shown in the harness's slot: an element made outside render.
  let shown: ReactNode = null;
  let active: string | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of listeners) l();
  };
  const show = (c: ComponentType | null) => {
    shown = c ? createElement(c) : null;
    emit();
  };
  function Slot() {
    return useSyncExternalStore(
      (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      () => shown,
    );
  }
  const h = await mountPanel(Slot, {
    ...options,
    id: options.id ?? "test.module-panel",
    registries: options.before ?? options.registries,
  });
  // The dock: every tab mounted, the active one visible.
  const dockOf = (ids: readonly string[]) => {
    const tabs = ids.map((id) => {
      const c = h.registries.panels.get(id);
      if (!c) throw new Error(`module panel: no panel ${id}`);
      return { id, component: c.component as ComponentType };
    });
    function Dock() {
      const at = useSyncExternalStore(
        (l) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => active,
      );
      return (
        <>
          {tabs.map((tab) => (
            <Activity
              key={tab.id}
              mode={tab.id === at ? "visible" : "hidden"}
              name={tab.id}
            >
              <div
                data-dock-panel={tab.id}
                style={{ overflowY: "auto", height: 600 }}
              >
                {createElement(tab.component)}
              </div>
            </Activity>
          ))}
        </>
      );
    }
    return Dock;
  };
  let pageShown: string | null = null;
  const pageListeners = new Set<(page: string | null) => void>();
  const pagesBackend = {
    goToPage(page: string) {
      pageShown = page;
      for (const l of pageListeners) l(page);
      return true;
    },
    activePage: () => pageShown,
    onDidChangeActivePage(l: (page: string | null) => void) {
      pageListeners.add(l);
      return () => void pageListeners.delete(l);
    },
  };
  const openTab = (id: string) => {
    if (!options.dock?.includes(id)) return;
    active = id;
    emit();
  };
  const deps = {
    getEditor: () => h.paged,
    panels: { openPanel: openTab },
    // Extensions ADR 348 amendment 4, wired as the editor wires it.
    panelFocus: (panelId: string, focus: { id: string; query?: string }) =>
      requestListFocus(h.scope, panelId, focus),
    enterEditContext: () => false,
    widgets: { PropertyField: ObjectPropertyField },
    schemaPanelRenderer: HostSchemaPanelRenderer,
    workerResolvers: {},
    moduleManifest: { modules: {} },
    origin: "http://localhost",
    pages: options.pages ? { pages: pagesBackend } : {},
    objects: h.objects.registry,
  } as unknown as EditorHostOptionDeps;
  const { shared } = createEditorHostOptions(deps);
  let host: BundleHost | null = null;
  const loaded = loadBundle(
    () => h.paged as never,
    {
      ...bundle,
      activate: (bh: BundleHost) => {
        host = bh;
        return bundle.activate(bh);
      },
    } as PagedBundle,
    hostOptionsForPlugin(shared, bundle.manifest.id),
  );
  if (!loaded.active)
    throw new Error(`module panel: ${String(loaded.activationError)}`);
  const contribution = h.registries.panels.get(panelId);
  if (!contribution) throw new Error(`module panel: no panel ${panelId}`);
  const mounted = options.dock
    ? dockOf(options.dock)
    : (contribution.component as ComponentType);
  if (options.dock) active = panelId;
  await h.act(() => show(mounted));
  await h.settle();
  return Object.assign(h, {
    bundleHost: host!,
    async reopen() {
      await h.act(() => show(null));
      await h.act(() => show(mounted));
      await h.settle();
    },
    activeTab: () => active,
    pageShown: () => pageShown,
  });
}
