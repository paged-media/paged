/*
 * This file is part of paged (https://paged.media).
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

// The shared mount of the doc panels' component specs (`*.dom.test.tsx`,
// run by `bun run test:dom`, which preloads happy-dom).
//
// One headless host on the real engine and the bundle activated on it the
// way the editor arranges it: a native-document door that loads the package
// the bundle produces as the active document, and (optionally) a shell with
// a file picker that answers the file a spec hands it.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type {
  BundleHost,
  Notification,
  PanelContribution,
  PluginManifest,
  SchemaPanelContribution,
} from "@paged-media/plugin-api";
import {
  createBundleHost,
  createHeadlessHost,
  type HeadlessHost,
  type ShellBackend,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";
import { act, render } from "@testing-library/react";

import { docBundle } from "../../src";
import { fixture } from "../conformance/harness";
import { schemaPanelComponent } from "./schema-renderer";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));
export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** The editor's text and page doors, played by the spec (the editor owns
 *  the caret, the camera and the page in view): a caret the spec sets,
 *  `revealText` that selects the range and turns to the page the ENGINE
 *  lays it out on (the find reply's page), and the page in view. */
export interface EditorDoors {
  /** The text selection (a caret when `start === end`). */
  selection: { storyId: string; start: number; end: number } | null;
  setSelection(next: { storyId: string; start: number; end: number }): void;
  /** The page in view, by id. */
  activePage: string | null;
  /** Every reveal, in order. */
  reveals: Array<{ storyId: string; start: number; end: number }>;
}

export interface DocHarness {
  h: HeadlessHost;
  /** The editor's doors, when the harness was asked for them. */
  editor: EditorDoors | null;
  /** The bundle's own host (its object model). */
  host: BundleHost;
  /** What the next pick answers (the shell's picker), when there is one. */
  nextPick: Array<{ name: string; bytes: Uint8Array }>;
  /** Files the bundle handed the shell to save, and the edit contexts it
   *  left, when the harness was asked for the shell's doors. */
  saved: Array<{ suggestedName: string; bytes: Uint8Array }>;
  exits: Array<{ type: string; commit: boolean }>;
  /** The document context the bundle holds (`null`: none). */
  documentContext: string | null;
  /** Panels the bundle asked the shell to open. */
  opened: string[];
  /** What the bundle told the user through `host.notify`, in order. */
  notified: Notification[];
  /** File ▸ Open of a fixture through the bundle's importer. */
  open(name: string): Promise<void>;
  panel(id: string): PanelContribution;
  schemaPanel(id: string): SchemaPanelContribution;
  dispose(): void;
}

/** The page the engine lays `range` out on: the first rectangle of its
 *  selection geometry (a caret's too). */
async function pageOfRange(
  h: HeadlessHost,
  range: { storyId: string; start: number; end: number },
): Promise<string | null> {
  const reply = (await h.host.editor.client.send({
    kind: "requestSelectionGeometry",
    payload: { selection: range },
  } as never)) as { payload?: { rects?: Array<{ pageId?: string }> } };
  return reply.payload?.rects?.[0]?.pageId ?? null;
}

/** Lay every page out, as the editor does while the pages are shown: a
 *  Word section grows a page at a time as its text is laid out. */
export async function settlePages(h: HeadlessHost): Promise<string[]> {
  let last = -1;
  let ids: string[] = [];
  for (let i = 0; i < 50; i++) {
    const pages = (await h.host.document.collection("pages")) as Array<{
      selfId: string;
    }>;
    for (const p of pages)
      await h.host.editor.client.send({
        kind: "requestPage",
        payload: { pageId: p.selfId, lod: "live" },
      } as never);
    ids = pages.map((p) => p.selfId);
    if (ids.length === last) break;
    last = ids.length;
  }
  return ids;
}

/** A face to lay text out with (the editor's default font): without one
 *  the engine lays nothing out, and no text has a page. */
const INTER = new URL(
  "../../../../../../engine/core/corpus/fonts/Inter.ttf",
  import.meta.url,
);

export async function docHost(
  options: { picker?: boolean; editor?: boolean; doors?: boolean } = {},
): Promise<DocHarness> {
  const h = await createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: silent,
    // The editor's doors need laid-out text: the page a range is on.
    ...(options.editor
      ? { defaultFont: new Uint8Array(readFileSync(INTER)) }
      : {}),
  });
  const nextPick: Array<{ name: string; bytes: Uint8Array }> = [];
  const opened: string[] = [];
  const notified: Notification[] = [];
  const saved: Array<{ suggestedName: string; bytes: Uint8Array }> = [];
  const exits: Array<{ type: string; commit: boolean }> = [];
  let documentContext: string | null = null;
  // The schema panels the bundle registers, verbatim (the host adapter's
  // registration hook; the headless harness uses the same one).
  const schemaPanels: SchemaPanelContribution[] = [];
  const shell = {
    openPanel: (id: string) => void opened.push(id),
    closePanel: () => {},
    pickFile: async () =>
      nextPick.splice(0).map((f) => ({ ...f, mimeType: DOCX_MIME })),
    // The doors Direct Layout's Word bar uses (09.60), when asked for.
    ...(options.doors
      ? {
          saveFile: async (f: { suggestedName: string; bytes: Uint8Array }) => {
            saved.push({ suggestedName: f.suggestedName, bytes: f.bytes });
            return true;
          },
          // The active context is the Word document's.
          exitEditContext: async (type: string, o: { commit: boolean }) => {
            if (type !== "wordDocument") return false;
            exits.push({ type, commit: o.commit });
            return true;
          },
        }
      : {}),
  } as unknown as ShellBackend;
  const selectionListeners = new Set<() => void>();
  const pageListeners = new Set<(pageId: string | null) => void>();
  const editor: EditorDoors | null = options.editor
    ? {
        selection: null,
        activePage: null,
        reveals: [],
        setSelection(next) {
          editor!.selection = next;
          for (const l of [...selectionListeners]) l();
        },
      }
    : null;
  const turnTo = (pageId: string | null) => {
    if (!editor || pageId === editor.activePage) return;
    editor.activePage = pageId;
    for (const l of [...pageListeners]) l(pageId);
  };
  const editorBackends = editor
    ? {
        textSelection: {
          read: () => editor.selection,
          subscribe: (l: () => void) => {
            selectionListeners.add(l);
            return () => void selectionListeners.delete(l);
          },
        },
        text: {
          async revealText(
            range: { storyId: string; start: number; end: number },
            select: boolean,
          ) {
            editor.reveals.push(range);
            const page = await pageOfRange(h, range);
            if (page) turnTo(page);
            if (select) editor.setSelection(range);
            return true;
          },
        },
        pages: {
          goToPage: async (pageId: string) => {
            turnTo(pageId);
            return true;
          },
          activePage: () => editor.activePage,
          onDidChangeActivePage: (l: (pageId: string | null) => void) => {
            pageListeners.add(l);
            return () => void pageListeners.delete(l);
          },
        },
      }
    : {};
  const handle = createBundleHost(
    () => h.host.editor,
    docBundle.manifest as PluginManifest,
    {
      console: silent,
      onSchemaPanelRegistered: (c) => void schemaPanels.push(c),
      notifySink: { notify: (_bundle, n) => void notified.push(n) },
      ...(options.picker || options.doors ? { shell } : {}),
      ...(options.doors
        ? {
            documentContext: {
              set: (_plugin: string, type: string | null) => {
                documentContext = type;
                return true;
              },
            },
          }
        : {}),
      ...editorBackends,
      nativeDocument: {
        readModel: async () => null,
        readComposition: async () => null,
        listParts: async () => [],
        open: async (bytes) => {
          await h.load(bytes);
        },
      },
    },
  );
  const host = handle.host;
  const bundle = docBundle.activate(host);
  await h.newBlank(612, 792);
  return {
    h,
    host,
    editor,
    nextPick,
    opened,
    notified,
    saved,
    exits,
    get documentContext() {
      return documentContext;
    },
    async open(name) {
      const importer = h
        .importersContributed()
        .find((c) => c.id === "media.paged.doc.importer.docx")!;
      await importer.import({
        name,
        bytes: fixture(name),
        mimeType: DOCX_MIME,
      });
    },
    panel(id) {
      const p = h.panelsContributed().find((c) => c.id === id);
      if (!p) throw new Error(`no panel ${id}`);
      return p;
    },
    schemaPanel(id) {
      const c = schemaPanels.find((p) => p.id === id);
      if (!c) throw new Error(`no schema panel ${id}`);
      return c;
    },
    dispose() {
      bundle.dispose();
      handle.dispose();
      h.dispose();
    },
  };
}

export function mount(panel: PanelContribution) {
  const Component = panel.component;
  return render(
    <Component paged={undefined as never} api={undefined as never} />,
  );
}

export function mountSchema(d: DocHarness, id: string) {
  const Component = schemaPanelComponent(d.host, d.schemaPanel(id));
  return render(
    <Component paged={undefined as never} api={undefined as never} />,
  );
}

/** Run `fn` inside `act`, then let the engine's replies and React settle. */
export async function drive(fn: () => unknown): Promise<void> {
  await act(async () => {
    await fn();
  });
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
}
