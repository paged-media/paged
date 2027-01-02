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

// The host options the editor hands EVERY bundle it loads: the second
// argument of `loadBundle(getEditor, bundle, options)` (plugin-sdk's
// `CreateBundleHostOptions`). The SDK's adapter turns them into the
// `BundleHost` a bundle's `activate` receives, so this object decides which
// doors are live in the editor and what answers them (`host.supports()`
// reads its keys).
//
// It is built here, out of the `PluginBundles` effect in main.tsx, so the
// BundleHost contract tests (/tests/contracts/bundle-host/) build the SAME
// object the editor builds: what the editor wires, and what the tests prove,
// cannot drift apart. main.tsx keeps everything that needs React or the
// browser's module graph (the widget components, the schema-panel renderer,
// the worker URLs Vite resolves, the module manifest) and passes it in.

import type {
  ClipboardBackend,
  ConsentBackend,
  BlobStore,
  BindingProviderBackend,
  BundleAssetProvider,
  CreateBundleHostOptions,
  DataProviderBackend,
  DiagnosticsSink,
  NotifySink,
  DocumentsBackend,
  OpenDocumentsBackend,
  ModulesBackend,
  NativeDocumentBackend,
  SecretStoreBackend,
  ShellBackend,
  TextCaretBackend,
  TextSelectionBackend,
  DocumentContextBackend,
  ToolSettingsBackend,
  WillSaveBackend,
  WorkerBackend,
} from "@paged-media/plugin-sdk";
import {
  createActionRegistry,
  createWorkbookEditorRegistry,
  createDataProviderRegistry,
  createDataRegistry,
  createCommentAnchorRegistry,
  createMlRegistry,
} from "@paged-media/plugin-sdk";
import type { CanvasClient } from "@paged-media/client";
import type { OpenPanelOptions, PanelFocus } from "@paged-media/plugin-api";
import {
  activeStrings,
  defineMessages,
  defineTranslations,
} from "@paged-media/strings";

import {
  heldTypingStyle,
  scopeOf,
  type PagedEditor,
  type TypingStyle,
} from "@paged-media/shell";

import { holdForNext } from "../commands/text-format-commands";
import { TEXT_TURNS } from "../ui/text-editing/text-turns";
import { rawClient } from "../ui/typing-coalescer";
import { editorPublication } from "../contract/sign-off-state";
import { createHostConsole, journal } from "../document/journal-sink";
import { createEditorAssetSource } from "./plugin-asset-source";
import { createEditorBlobStore } from "./plugin-blob-store";
import { createEditorClipboardBackend } from "./plugin-clipboard";
import {
  createEditorModulesBackend,
  type ModuleManifest,
} from "./plugin-modules";
import type { PageDoors } from "./plugin-pages";
import {
  createEditorWorkerBackend,
  type BundleWorkerModuleResolver,
} from "./plugin-worker";
import { pickFiles } from "../document/shell-file-picker";
import { saveFileBytes } from "../document/shell-file-saver";

/** The members of the live editor handle (`usePaged()`) the options read.
 *  Read through `getEditor()` on every call, never captured: the handle is
 *  replaced on every render. */
export interface EditorHandleForHost {
  client: CanvasClient | null;
  toolSettings: {
    get(toolId: string): Readonly<Record<string, number | boolean | string>>;
    set(toolId: string, key: string, value: number | boolean | string): void;
    subscribe(toolId: string, listener: () => void): () => void;
  };
  contentSelection: {
    contentSelectionRef: {
      current: {
        storyId: string;
        start: number;
        end?: number;
        cell?: unknown;
      } | null;
    };
    /** Extensions ADR 348 — every content-selection change. */
    subscribeSelection?: (listener: () => void) => () => void;
    setContentSelection?: (selection: null) => void;
    /** What the caret holds for the text typed next (editor ADR 1262). */
    setTypingStyle?: (style: TypingStyle | null) => void;
  };
  /** Extensions ADR 348 — the document context the shell holds. */
  registries?: {
    documentContext?: {
      set(pluginId: string, type: string | null): boolean;
    };
  };
}

/** What the editor app supplies; everything else is built here. */
export interface EditorHostOptionDeps {
  /** The live editor handle (main.tsx: `pagedRef.current`). */
  getEditor: () => EditorHandleForHost | null | undefined;
  /** The editor's panel placement (main.tsx: `cockpitActions`). */
  panels: {
    openPanel?: ((id: string) => void) | null;
    closeTab?: ((id: string) => void) | null;
  };
  /** Extensions ADR 348 amendment 1 — point a panel at its target before
   *  `openPanel` shows it (`host.shell.openPanel(id, { target })`). */
  panelTarget?: (panelId: string, target: string) => void;
  /** Amendment 4 — the list row the focus returns to as `openPanel` shows
   *  the panel (`host.shell.openPanel(id, { focus })`). */
  panelFocus?: (panelId: string, focus: PanelFocus) => void;
  /** The shell's edit-context entry by type, the one a double-click takes. */
  enterEditContext: NonNullable<ShellBackend["enterEditContext"]>;
  /** Leave the active edit context of a type (extensions ADR 334). */
  exitEditContext?: ShellBackend["exitEditContext"];
  /** The file picker and saver; default the editor's own (a transient
   *  `<input type=file>`, an anchor download). */
  pickFile?: ShellBackend["pickFile"];
  saveFile?: NonNullable<ShellBackend["saveFile"]>;
  /** The print dialog on a PDF a module made. */
  printPdf?: ShellBackend["printPdf"];
  /** The host widgets (React components main.tsx owns). */
  widgets: NonNullable<CreateBundleHostOptions["widgets"]>;
  /** The host's schema-panel renderer (main.tsx's `HostSchemaPanelRenderer`). */
  schemaPanelRenderer: NonNullable<
    CreateBundleHostOptions["schemaPanelRenderer"]
  >;
  /** Bundle worker modules → served URLs (Vite's `?worker&url` imports). */
  workerResolvers: Record<string, BundleWorkerModuleResolver>;
  /** The build's module manifest (`virtual:paged-modules`) and the page origin. */
  moduleManifest: ModuleManifest;
  origin: string;
  /** The editor's instances mount.tsx shares with its dialogs and panels. */
  consent: ConsentBackend;
  secrets: SecretStoreBackend;
  documents: DocumentsBackend;
  /** The documents open, and which is on screen (extensions ADR 1117). */
  openDocuments?: OpenDocumentsBackend;
  nativeDocument: NativeDocumentBackend;
  bindingProviders: BindingProviderBackend;
  willSave: WillSaveBackend;
  objects: NonNullable<CreateBundleHostOptions["objects"]>;
  diagnosticsSink: DiagnosticsSink;
  /** The editor's operation feedback (extensions ADR 1107, `host.notify`). */
  notifySink: NotifySink;
  /** The editor's page and text doors (`./plugin-pages.ts`). */
  pages: PageDoors;
}

/** The shared host options plus the backends main.tsx also exposes as test
 *  affordances (`__textCaret`, `__modules`). */
export interface EditorHostOptions {
  shared: Omit<CreateBundleHostOptions, "console">;
  textCaret: TextCaretBackend;
  modules: ModulesBackend;
  assetSource: BundleAssetProvider;
  blobStore: BlobStore;
  clipboard: ClipboardBackend;
  workers: WorkerBackend;
  dataProviders: DataProviderBackend;
  toolSettings: ToolSettingsBackend;
}

/** Build the options every bundle host in the editor gets. */
export function createEditorHostOptions(
  deps: EditorHostOptionDeps,
): EditorHostOptions {
  const { getEditor } = deps;
  // Shell actions the host APP owns (the panel placement) —
  // injected so the SDK's adapter stays a pure function over the editor
  // handle.
  const shell: ShellBackend = {
    openPanel: (id: string, options?: OpenPanelOptions) => {
      if (options?.target) deps.panelTarget?.(id, options.target);
      if (options?.focus) deps.panelFocus?.(id, options.focus);
      deps.panels.openPanel?.(id);
    },
    closePanel: (id: string) => deps.panels.closeTab?.(id),
    // K-5 / S-11: the host file picker — a bundle gets the chosen files'
    // bytes (read at this boundary; no DOM File crosses the contract).
    pickFile: deps.pickFile ?? ((options) => pickFiles(options)),
    // K-10: the WRITE half of the file door — a bundle hands bytes + a
    // suggested name and the host delivers them through the same
    // anchor-download the Export Center uses for plugin exporters
    // (shell-file-saver.ts owns that mechanism). Answers false rather than
    // throwing when delivery fails. Flips supports("shell.saveFile@1") true.
    saveFile: deps.saveFile ?? ((options) => saveFileBytes(options)),
    ...(deps.printPdf ? { printPdf: deps.printPdf } : {}),
    // v66 — enter a bundle's own edit context without a double-click (an
    // "Adjust image" command, an importer that just placed one). The SDK
    // refuses a type the calling bundle did not register.
    enterEditContext: deps.enterEditContext,
    // Extensions ADR 334 — leave a bundle's own active context (a frame
    // surface's ✓ / Back button). Flips supports("shell.exitEditContext@1").
    ...(deps.exitEditContext ? { exitEditContext: deps.exitEditContext } : {}),
  };
  // v66 — tool options a bundle declared are written by the host's
  // tool-options popover; `host.tools.settings` reads them back.
  const toolSettings: ToolSettingsBackend = {
    get: (toolId: string) => getEditor()?.toolSettings.get(toolId) ?? {},
    subscribe: (toolId: string, listener: () => void) =>
      getEditor()?.toolSettings.subscribe(toolId, listener) ?? (() => {}),
    // Extensions ADR 348, amendment 3 — a bundle's readout (the SDK lets
    // only a key its tool declared `readout: true` through).
    set: (toolId: string, key: string, value: number | boolean | string) =>
      getEditor()?.toolSettings.set(toolId, key, value),
  };
  // W-06: the ASSET SOURCE that backs `host.assets.getFontFace`, served from
  // the engine's font registry over the requestFontFaceBytes wire pair;
  // since protocol 69 it also registers scene-layer faces (W-15), and the
  // SDK keys its list of live faces by this object, so it is ONE source for
  // every bundle.
  const assetSource = createEditorAssetSource(
    () => getEditor()?.client ?? null,
  );
  // K-4 / S-08: the OPFS-backed blob store behind host.blob.
  const blobStore = createEditorBlobStore();
  // K-6 / S-14: the system-clipboard backend behind host.clipboard (TSV
  // text/plain and a text/html <table> for a grid). The SDK door owns the
  // "full"/"vector"/"none" capability tiers.
  const clipboard = createEditorClipboardBackend();
  // C-9: the caret reader behind host.text.caret(). The caret lives in
  // EDITOR state, not the engine: this reads the LIVE content-selection ref
  // (the same state useTextEditing writes). Collapsed caret → its offset;
  // RANGE → its start (where a replace inserts); cell-qualified (table
  // cell) → null — cell-local offsets must not leak as story-local (the
  // documented v1 gap). The offset is the engine text-op convention
  // (`ContentSelection` story-local offsets, what `insertText.offset`
  // consumes).
  const textCaret: TextCaretBackend = {
    read: (): { storyId: string; offset: number } | null => {
      const sel =
        getEditor()?.contentSelection.contentSelectionRef.current ?? null;
      if (!sel || sel.cell) return null;
      return { storyId: sel.storyId, offset: sel.start };
    },
  };
  // Extensions ADR 348 (C4): the selection reader behind host.text's
  // selection doors — the same live ref as the caret, with its end, and
  // the shell's change signal. A cell-qualified selection reads null (the
  // C-9 gap).
  const textSelection: TextSelectionBackend = {
    read: () => {
      const sel =
        getEditor()?.contentSelection.contentSelectionRef.current ?? null;
      if (!sel || sel.cell) return null;
      return {
        storyId: sel.storyId,
        start: sel.start,
        end: sel.end ?? sel.start,
      };
    },
    subscribe: (listener) => {
      // The handle is replaced on every render, its provider's listener
      // set is not: subscribing through the current one reaches it.
      const off = getEditor()?.contentSelection.subscribeSelection?.(listener);
      return off ?? (() => {});
    },
    clear: () => {
      const at = getEditor()?.contentSelection;
      if (at?.contentSelectionRef.current) at.setContentSelection?.(null);
    },
    // What a caret holds for the text typed next (editor ADR 1262): the same
    // for a module's bar as for the editor's own.
    held: () => {
      const client = getEditor()?.client;
      const sel = textSelection.read();
      const held = client && sel && heldTypingStyle(rawClient(client), sel);
      return held ? (held.formats ?? []) : [];
    },
    inTurn: (task) => scopeOf(getEditor()).get(TEXT_TURNS).takeWithText(task),
    hold: async (writes) => {
      const editor = getEditor();
      const hold = editor?.contentSelection.setTypingStyle;
      if (!editor?.client || !hold) return writes;
      return holdForNext(
        { client: editor.client, getSelection: textSelection.read, hold },
        writes,
      );
    },
  };
  // Extensions ADR 348: the shell's document context (the content type the
  // open document is), held per plugin and dropped on a document load.
  const documentContext: DocumentContextBackend = {
    set: (pluginId, type) =>
      getEditor()?.registries?.documentContext?.set(pluginId, type) ?? false,
  };
  // K-3 / S-07 / I-02: the worker backend behind host.workers. The SDK door
  // owns the capability gate, the count cap, the SAB byte budget and
  // teardown; this resolves a bundle's DECLARED module path to a served URL
  // and constructs the Worker. A plugin id with no resolver (or an unknown
  // module path) rejects honestly.
  const workers = createEditorWorkerBackend(deps.workerResolvers);
  // ADR 223 / plugin-sdk ADR 326: the module door behind host.modules —
  // answered from the build's module manifest (the module host in a
  // deployed build, /@fs/ in dev, with sha384 for Subresource Integrity).
  const modules = createEditorModulesBackend(deps.moduleManifest, deps.origin);
  // D-09 (paged.data §7.1): ONE shared cross-plugin data-provider registry,
  // so a provider plugin (paged.data publishing a governed query) and a
  // consumer plugin (paged.sheet sourcing a sheet from it) rendezvous
  // through it — never by direct contact.
  const dataProviders = createDataProviderRegistry();
  // Extensions ADRs 343, 344 (PM-0015): the document's data door, served by
  // one bundle (paged.data) and read, written and bound by any, and the ONE
  // action registry every bundle registers into and runs from.
  const data = createDataRegistry();
  const actions = createActionRegistry();
  // Extensions ADR 1100, editor ADR 290: the ONE ML backend; the editor's ML
  // service registers its providers (Tier-A models, the local image host)
  // into it.
  const ml = createMlRegistry();
  // Extensions ADR 1101: the ONE registry of comment anchor resolvers; the
  // canvas's comment pins ask it where a module's address (a sheet's cell)
  // points, and every bundle host contributes into it.
  const commentAnchors = createCommentAnchorRegistry();
  // Extensions ADR 1102: the ONE workbook editor registry. paged.sheet
  // offers its grid there; paged.slide opens a chart's workbook in it (the
  // chart data sheet), so a chart's data is edited on the sheet's own grid
  // and engine.
  const workbookEditors = createWorkbookEditorRegistry();

  const shared: Omit<CreateBundleHostOptions, "console"> = {
    shell,
    widgets: deps.widgets,
    // §12.8 — the PropertyField renders LIST and STRUCT values (`items` /
    // `fields`), editing through plugin-sdk `editValue`: flips
    // supports("widgets.propertyField.values@1") true.
    propertyFieldValues: true,
    toolSettings,
    willSave: deps.willSave,
    assetSource,
    blobStore,
    clipboard,
    textCaret,
    textSelection,
    documentContext,
    workers,
    // ADR 223 — the module door.
    modules,
    dataProviders,
    // Flip supports("data@1") and supports("actions@1").
    data,
    actions,
    // Flips supports("ml.<capability>@1") while a provider is healthy.
    ml,
    // Flips supports("contribute.commentAnchor@1").
    commentAnchors,
    // Flips supports("workbooks@1") and supports("contribute.workbookEditor@1").
    workbookEditors,
    // ADR 023 phase A/C — the app's ONE binding-provider registry (host
    // panels read the same instance).
    bindingProviders: deps.bindingProviders,
    // ADR 323 — the ONE object registry (`../document/object-model.ts`): every
    // bundle's `contribute.objectModel` registers into it and its
    // `host.objects` routes across bundles. Flips supports("objects.shared@1").
    objects: deps.objects,
    // Extensions ADR 333 — a bundle's words in the editor's language: its
    // messages and translations join the editor's catalogue. Flips
    // supports("strings@1").
    strings: editorStrings,
    // D-03 — the network-consent door (default-deny without it; the OUTER
    // wall is the CSP connect-src).
    consent: deps.consent,
    // D-11 — the reference-only credential store (set/exists/forget, NO get).
    secrets: deps.secrets,
    // ADR-022 Phase 3 — the whole-native-document door.
    nativeDocument: deps.nativeDocument,
    // D-26 — flips supports("documents.open@1") true.
    documents: deps.documents,
    openDocuments: deps.openDocuments,
    // Extensions ADR 1114 — the sign-off dialog; flips
    // supports("publication.signOff@1"). The live handle is a PagedEditor.
    publication: editorPublication(
      () => deps.getEditor() as PagedEditor | null | undefined,
    ),
    // v70 — page navigation and the active page (`viewport.pages@1`).
    pages: deps.pages.pages,
    // Taking the user to a range of text — an outline entry, a find hit
    // (`viewport.revealText@1`).
    text: deps.pages.text,
    diagnosticsSink: deps.diagnosticsSink,
    // Extensions ADR 1107 — `host.notify` reaches the editor's one
    // feedback service (a toast, Problems); flips supports("notify@1").
    notifySink: deps.notifySink,
    // ADR 025 / HOST-4 — `host.journal` records into the editor's ONE
    // journal (the Journal panel, the bug-report export). The SDK has
    // checked the code is namespaced under the bundle's id; flips
    // supports("journal@1") true.
    journal: {
      record: (_bundleId, entry) => journal.record(entry),
    },
    schemaPanelRenderer: deps.schemaPanelRenderer,
    // W-19 — the shell's pointer entries (double-click, the Type-tool click
    // on owned content) hand the entering point to `onEnter`
    // (use-edit-context-entry.tsx), so this host vouches for
    // supports("editContext.enterPoint@1").
    editContextEnterPoint: true,
    // Editor ADR 285 — the History panel lists an active context's steps.
    editContextHistorySteps: true,
    // Extensions ADR 1106 — the shell leaves a context through one exit
    // resolver that reads its `exitPolicy` (state/context-exit.ts).
    editContextExitPolicy: true,
    // Extensions ADR 1116 — the store applies a draft and keeps it on a
    // failed apply, the question offers its copy and lists its pending
    // work (state/edit-context-store.ts); the controller starts a context
    // by its `entryMode` and arms a requested tool.
    editContextDraft: true,
    editContextEntryMode: true,
  };
  return {
    shared,
    textCaret,
    modules,
    assetSource,
    blobStore,
    clipboard,
    workers,
    dataProviders,
    toolSettings,
  };
}

/** The editor's catalogue behind `host.strings`: a bundle's key is
 *  `<plugin id>.<name>`, so its namespace is the plugin id. */
const editorStrings: NonNullable<CreateBundleHostOptions["strings"]> = {
  locale: () => activeStrings().locale,
  define(key, english) {
    const dot = key.lastIndexOf(".");
    defineMessages(key.slice(0, dot), { [key.slice(dot + 1)]: english });
  },
  translate: (locale, key, text) => defineTranslations(locale, { [key]: text }),
  t: (key, params) => activeStrings().t(key, params),
};

/** ADR 025 §4a — identical doors for every bundle, but a PER-PLUGIN console
 *  so `host.log` is attributed at the source rather than parsed back out of
 *  the `[id]` prefix the SDK prints. The sink censuses (severity + a site
 *  hash), never mirrors, the text. */
export function hostOptionsForPlugin(
  shared: EditorHostOptions["shared"],
  pluginId: string,
): CreateBundleHostOptions {
  return { ...shared, console: createHostConsole(pluginId) };
}
