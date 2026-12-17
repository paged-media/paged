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

// Headless conformance harness — IMPLEMENTED (B-13 RESOLVED, residuals
// below). The paper (§12.4) puts the conformance harness in the SDK
// tier: a headless host that activates a bundle, replays Operations
// against a REAL engine, and asserts on the result — no browser, no
// editor.
//
// What makes it real (not the fiction the old throw guarded against):
//   · the engine is the PUBLISHED @paged-media/canvas-wasm, booted in
//     Node (see ./wasm-loader.ts) — the same wasm the editor ships;
//   · the document/selection/diagnostics doors drive the SAME
//     `handleMessage` JSON envelope the editor worker drives, so a
//     bundle's mutations round-trip through the true parse→apply→inverse
//     path with true undo/redo;
//   · contribution registrations (tool/panel/command/keybinding/overlay)
//     become RECORDING no-ops — there is no UI to mount, but every
//     contribution is captured in an assertable log. That IS the
//     conformance semantics: replay against a real engine + an
//     assertable contribution log.
//
// DOORS — implemented vs recorded vs reserved:
//   · document.mutate / undo / redo / collection / meta / pathAnchors /
//     hitTest / elementGeometry / tree / getMetadata / setMetadata /
//     getDocumentMetadata / setDocumentMetadata (undoable, fans out like
//     any mutation) / onDidChange / onDidOpen — REAL (engine round-trip; `load()` fans
//     the engine's `documentLoaded` reply out like the editor worker).
//   · selection.get / set / onDidChange — REAL.
//   · assets.registerDocumentFont — REAL, and scoped like the editor's:
//     the face belongs to the open document and is gone before the next
//     load (`load()`, `newBlank()`, `documents.open`; ADR 330).
//   · diagnostics, storage, log, supports, manifest — REAL (in-memory,
//     identical to the in-process host).
//   · contribute.* (tool/panel/command/keybinding/overlay) — RECORDED
//     (captured in `contributions`; no host UI).
//   · overlay.setToolPreview / setToolPreviews / layer — RECORDED
//     (`lastToolPreview()`, `lastToolPreviews()`, `overlayLayers()`);
//     viewport.camera/pxToPt — RECORDED /
//     synthetic (no canvas; camera is a fixed identity unless set).
//   · contribute.editContext / objectType / importer / exporter /
//     schemaPanel — RECORDED (the harness hooks are the registration log).
//   · contribute.menu — a no-op headlessly (no menu registry is wired);
//     the host adapter still refuses an entry onto an undeclared command.
//
// THE TWO-WAY CHECK (`checkManifestConformance`, at the end of this file):
// the host adapter refuses to register what the manifest does not
// declare; the check adds the other direction — what the manifest
// declares and the bundle never registers.
//
// RESIDUALS (carried in plugin-draw/BREAKAGE_LOG.md B-13): gesture
// REPLAY (driving a tool's `gesture()` machine event-by-event against
// the headless engine) and overlay PREVIEW assertions are recorded
// no-ops, not yet replayed; tree/collection reads depend on the engine
// exposing them headlessly (they do, via the JSON channel).

import type {
  LossEntry,
  BundleHost,
  ExportPdfWireOptions,
  CanvasPointerEvent,
  EnteredEditContext,
  HostHandleRouter,
  PluginLogger,
  ToolSettingValue,
  WillSaveEvent,
  ClipboardPayload,
  CommandContribution,
  CollectionName,
  Disposable,
  DocumentMeta,
  EditContextContribution,
  ElementId,
  ElementGeometryItem,
  ExporterContribution,
  ControlBarGroupContribution,
  ControlContribution,
  ControlGroupContribution,
  StatusItemContribution,
  MarginBandContribution,
  TextSelection,
  ImporterContribution,
  KeybindingContribution,
  MainToWorkerKind,
  Mutation,
  ObjectTypeContribution,
  OverlayContribution,
  PagedBundle,
  PagedEditor,
  PanelContribution,
  PathAnchorsResult,
  PluginManifest,
  PresentationContribution,
  PresentationRegistry,
  PresentationState,
  ViewContribution,
  ViewRegistry,
  SubContextHit,
  SubContextProviderContribution,
  SubContextRegistry,
  SubContextSpec,
  SubContextState,
  SchemaPanelContribution,
  SelectionMode,
  ToolContribution,
  ToolPreviewShape,
  WorkerToMain,
} from "@paged-media/plugin-api";

import type { DocumentsBackend } from "./doors-documents.js";
import { exportPdfSession } from "./doors-pdf-export.js";
import {
  createBundleHost,
  createBindingProviderRegistry,
  createDataProviderRegistry,
  type BindingProviderBackend,
  type DataProviderBackend,
  type BlobStore,
  type ClipboardBackend,
  type NativeDocumentBackend,
  type TextSelectionBackend,
  type DocumentContextBackend,
  type SecretStoreBackend,
  type CreateBundleHostOptions,
  type ToolSettingsBackend,
  type WillSaveBackend,
} from "./host-impl.js";
import {
  createActionRegistry,
  createDataRegistry,
  type ActionBackend,
  type DataBackend,
} from "./doors-data-actions.js";
import { createMlRegistry, type MlBackend } from "./doors-ml.js";
import {
  createCommentAnchorRegistry,
  type CommentAnchorBackend,
} from "./doors-comments.js";
import {
  createWorkbookEditorRegistry,
  type WorkbookEditorBackend,
} from "./doors-workbooks.js";
import { API_GENERATION_RANGE, explainApiMismatch } from "./version.js";
import { mapBacking } from "./testing.js";
import { createCoreObjects } from "./core-objects.js";
import { documentChangeOf } from "./document-change.js";
import {
  createObjectRegistry,
  type ObjectRegistry,
} from "./object-registry.js";
import {
  runScriptWithObjects,
  type ScriptRunResult,
  type ScriptSend,
} from "./script-bridge.js";
import {
  loadHeadlessEngine,
  type HeadlessCanvasWorker,
  type LoadHeadlessEngineOptions,
} from "./wasm-loader.js";

/** One captured contribution — the assertable conformance log entry.
 *  `kind` is the surface; `value` is the contribution object verbatim
 *  (so a test can assert ids, titles, shortcuts, dock edges, …). */
export interface RecordedContribution {
  kind:
    | "tool"
    | "panel"
    | "schemaPanel"
    | "command"
    | "keybinding"
    | "overlay"
    | "editContext"
    | "objectType"
    | "importer"
    | "exporter"
    | "controlBarGroup"
    | "control"
    | "controlGroup"
    | "statusItem"
    | "marginBand"
    | "presentation"
    | "view";
  id: string;
  value:
    | ToolContribution
    | PanelContribution
    | SchemaPanelContribution
    | CommandContribution
    | KeybindingContribution
    | OverlayContribution
    | EditContextContribution
    | ObjectTypeContribution
    | ImporterContribution
    | ExporterContribution
    | ControlBarGroupContribution
    | ControlContribution
    | ControlGroupContribution
    | StatusItemContribution
    | MarginBandContribution
    | PresentationContribution
    | ViewContribution;
}

export interface HarnessOptions
  extends
    LoadHeadlessEngineOptions,
    Pick<
      CreateBundleHostOptions,
      | "console"
      | "storage"
      | "capabilityMode"
      | "assetSource"
      | "blobStore"
      | "clipboard"
      | "secrets"
      | "bindingProviders"
      | "dataProviders"
      | "data"
      | "actions"
      | "ml"
      | "commentAnchors"
      | "workbookEditors"
      | "objects"
      | "willSave"
      | "toolSettings"
      | "pages"
      | "shell"
    > {
  /** D-27 — back `host.text` with the ENGINE's shaper
   *  (`CanvasWorker.measureText`, the one the editor's worker calls)
   *  instead of the estimate, so `measureString` / `measureStrings`
   *  answer real widths against the loaded document's fonts and
   *  `supports("text.measure@1")` / `("text.measureStrings@1")` are true.
   *  Off by default: existing headless suites pinned the estimate. */
  engineShaper?: boolean;
  /** D-26 — the headless stand-in for the editor's keep/discard prompt.
   *  `host.documents.open` calls it ONLY when the active document has
   *  unsaved edits; resolve `false` to keep them (the door then answers
   *  `{ opened: false, reason: "declined" }`). Default: discard. */
  confirmReplace?: (request: {
    name: string | null;
    requester: { id: string; name: string };
  }) => boolean | Promise<boolean>;
  /** D-28 — the default font every load lays out with, the headless
   *  stand-in for the editor's `defaultFontProvider` (the editor passes
   *  `/fonts/Inter.ttf`). The engine lays text out, and reports a story
   *  `overset`, only when it has a font: without one nothing is laid out and
   *  every story reads `overset: false` (not measured). Passed to every
   *  load, `load()` and `host.documents.open` alike. Absent: no font, as
   *  before. */
  defaultFont?: Uint8Array;
  /** An ICC CMYK profile every load uses as its working space, as a
   *  command line's `--cmyk-profile` does: it converts CMYK for display and
   *  is the output intent of a PDF/X export. Passed to every load, like
   *  `defaultFont`. Absent: the document's declared profile, else naive
   *  CMYK, as before. */
  cmykProfile?: Uint8Array;
  /** The native-document door (`host.nativeDocument`): by default the
   *  harness backs it with the engine, as the editor does: the reads answer
   *  the core-owned `paged/core/` parts and `open` loads a native or
   *  importable package as the active document (fanned out like `load`),
   *  so `supports("document.readNative@1")` / `("document.openNative@1")`
   *  are true and an importer opens its file standalone. A backend given
   *  here replaces it; `false` wires none, the host without the door. */
  nativeDocument?: NativeDocumentBackend | false;
}

/** A headless will-save registry: listeners register per plugin and
 *  `fire()` awaits them all, the way the editor's save path does — so a
 *  bundle's commit-before-save is assertable without an editor. */
export function inMemoryWillSave(): WillSaveBackend & {
  fire(): Promise<void>;
  count(): number;
} {
  const listeners = new Set<(e: WillSaveEvent) => Promise<void>>();
  return {
    register(_pluginId, listener) {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
    async fire() {
      await Promise.all([...listeners].map((l) => l({ format: "paged" })));
    },
    count: () => listeners.size,
  };
}

/** A headless tool-options store: what the editor's tool-options UI would
 *  hold, settable from a test with `set`. */
export function inMemoryToolSettings(): ToolSettingsBackend & {
  set(toolId: string, key: string, value: ToolSettingValue): void;
} {
  const values = new Map<string, Record<string, ToolSettingValue>>();
  const subs = new Map<string, Set<() => void>>();
  return {
    get: (toolId) => ({ ...(values.get(toolId) ?? {}) }),
    subscribe(toolId, listener) {
      const set = subs.get(toolId) ?? new Set();
      set.add(listener);
      subs.set(toolId, set);
      return () => void set.delete(listener);
    },
    set(toolId, key, value) {
      values.set(toolId, { ...(values.get(toolId) ?? {}), [key]: value });
      for (const l of subs.get(toolId) ?? []) l();
    },
  };
}

/** A headless in-memory `BlobStore` — per-plugin byte maps, so the
 *  conformance harness exercises `host.blob` (K-4 / S-08) without OPFS.
 *  Default-injected so `supports("storage.blob@1")` is true headlessly. */
export function inMemoryBlobStore(): BlobStore {
  const byPlugin = new Map<string, Map<string, Uint8Array>>();
  const dir = (id: string) => {
    let d = byPlugin.get(id);
    if (!d) byPlugin.set(id, (d = new Map()));
    return d;
  };
  return {
    async write(id, key, bytes) {
      dir(id).set(key, bytes.slice());
    },
    async read(id, key) {
      const v = dir(id).get(key);
      return v ? v.slice() : null;
    },
    async delete(id, key) {
      dir(id).delete(key);
    },
    async keys(id) {
      return Array.from(dir(id).keys());
    },
    async used(id) {
      let n = 0;
      for (const v of dir(id).values()) n += v.byteLength;
      return n;
    },
  };
}

/** A headless in-memory `ClipboardBackend` — a single shared payload slot,
 *  so the conformance harness exercises `host.clipboard` (K-6 / S-14)
 *  without a real system clipboard. Default-injected so
 *  `supports("clipboard@1")` is true headlessly. Round-trips the payload
 *  by value (a fresh object on read) so a consumer test can't mutate the
 *  stored copy. */
export function inMemoryClipboard(): ClipboardBackend {
  let slot: ClipboardPayload | null = null;
  return {
    // Carries the svg half (extensions ADR 341), so `clipboard.svg@1`
    // holds headlessly.
    svg: true,
    async read() {
      if (!slot) return null;
      // Clone so the reader can't mutate the stored grid.
      return {
        ...(slot.text !== undefined ? { text: slot.text } : {}),
        ...(slot.tabular
          ? { tabular: { rows: slot.tabular.rows.map((r) => [...r]) } }
          : {}),
        ...(slot.svg !== undefined ? { svg: slot.svg } : {}),
      };
    },
    async write(payload) {
      // HOST-3: a grid copy that brings no text gets its TSV text half
      // (tabs between cells, newlines between rows), as the editor's
      // backend writes it, so a paste into a plain editor lands something.
      const text =
        payload.text ??
        payload.tabular?.rows.map((r) => r.join("\t")).join("\n");
      slot = {
        ...(text !== undefined ? { text } : {}),
        ...(payload.tabular
          ? { tabular: { rows: payload.tabular.rows.map((r) => [...r]) } }
          : {}),
        ...(payload.svg !== undefined ? { svg: payload.svg } : {}),
      };
    },
  };
}

/** A headless in-memory `SecretStoreBackend` (D-11; rfc-credential-store) —
 *  per-plugin `ref→secret` maps, so the conformance harness exercises
 *  `host.secrets` set/exists/forget without a real keychain. Default-
 *  injected so `supports("secrets@1")` is true headlessly. It STORES the
 *  secret silently (no prompt) — the prompt is the EDITOR backing's job
 *  ("via host UI only"); a headless driver has no UI. Critically there is
 *  NO read-back path here either: the map is write-only from the door's
 *  perspective (`exists` is the only observation), upholding the no-`get`
 *  trust line even in the reference backing. */
export function inMemorySecretStore(): SecretStoreBackend {
  const byPlugin = new Map<string, Set<string>>();
  const dir = (id: string) => {
    let d = byPlugin.get(id);
    if (!d) byPlugin.set(id, (d = new Set()));
    return d;
  };
  return {
    async set(id, ref, _secret) {
      // The secret value is intentionally NOT retained by the harness —
      // only the fact that the ref is "held" — so a test can never recover
      // it (the no-get invariant, end to end).
      dir(id).add(ref);
    },
    async exists(id, ref) {
      return dir(id).has(ref);
    },
    async forget(id, ref) {
      dir(id).delete(ref);
    },
  };
}

/** What `createHeadlessHost` resolves to: a real engine-backed host plus
 *  the conformance affordances (load an IDML, read the contribution log,
 *  load a bundle, dispose honestly). */
export interface HeadlessHost {
  /** The BundleHost a bundle's `activate(host)` receives. */
  readonly host: BundleHost;
  /** The booted package version (`0.<protocol>.<patch>`). */
  readonly engineVersion: string;
  /** The wasm's reported protocol (the package minor). */
  readonly protocolVersion: number;
  /** Every contribution registered through `host.contribute.*`, in
   *  registration order. Cleared structurally on dispose. */
  readonly contributions: readonly RecordedContribution[];
  /** Contributions of one surface (e.g. `tools()` for the rail). */
  toolsContributed(): ToolContribution[];
  panelsContributed(): PanelContribution[];
  /** Declarative (schema) panels registered through
   *  `contribute.schemaPanel` — the W3.1 surface, recorded verbatim. */
  schemaPanelsContributed(): SchemaPanelContribution[];
  /** Edit contexts registered through `contribute.editContext` — the
   *  W3.2 surface (B-02), recorded verbatim (matcher fn included). */
  editContextsContributed(): EditContextContribution[];
  /** Object types registered through `contribute.objectType` — the W3.2
   *  surface (W-03), recorded verbatim. */
  objectTypesContributed(): ObjectTypeContribution[];
  /** Document importers registered through `contribute.importer` (K-2 /
   *  S-06), recorded verbatim (extensions + the `import()` callback). */
  importersContributed(): ImporterContribution[];
  /** Document exporters registered through `contribute.exporter` (K-2 /
   *  S-06), recorded verbatim. */
  exportersContributed(): ExporterContribution[];
  /** Control-bar groups registered through `contribute.controlBarGroup`
   *  (extensions ADR 348), recorded verbatim. The harness wires the
   *  registry, so `supports("controlBar.groups@1")` is true headlessly. */
  controlBarGroupsContributed(): ControlBarGroupContribution[];
  /** Controls and control groups registered through `contribute.control`
   *  and `contribute.controlGroup` (extensions ADR 348 amendment 2),
   *  recorded verbatim; `supports("controlBar.controls@1")` is true
   *  headlessly. */
  controlsContributed(): ControlContribution[];
  controlGroupsContributed(): ControlGroupContribution[];
  /** Status-bar items registered through `contribute.statusItem`. */
  statusItemsContributed(): StatusItemContribution[];
  /** Margin bands registered through `contribute.marginBand` (extensions
   *  ADR 349 amendment 1). */
  marginBandsContributed(): MarginBandContribution[];
  /** Presentations registered through `contribute.presentation`
   *  (extensions ADR 345). The harness wires a presenter that keeps the
   *  state and renders nothing (no DOM headlessly): `shell.present`
   *  answers presented on `"screen"`/`"window"` and on `"secondary"`. */
  presentationsContributed(): PresentationContribution[];
  /** Module views registered through `contribute.view`. */
  viewsContributed(): ViewContribution[];
  /** Extensions ADR 349 (C6) — play the editor's double-click on a page:
   *  the sub-context providers of `editContext` (default: the document
   *  context a bundle holds) are asked, and the first answer is entered.
   *  Resolves what was entered, or `null`. The harness wires the
   *  registry, so `supports("shell.subContext@1")` is true. */
  doubleClickPage(
    pageId: string,
    pagePoint: [number, number],
    editContext?: string,
  ): Promise<SubContextState | null>;
  /** The sub-context shown (`host.shell.enterSubContext` or a provider's
   *  answer), or `null`. */
  subContext(): SubContextState | null;
  /** Play Esc: leave the sub-context shown. */
  exitSubContext(): boolean;
  /** Extensions ADR 348 (C4) — play the editor's caret: the text
   *  selection `host.text.selection()` answers (content offsets), or
   *  `null`. Notifies `onDidChangeSelection` listeners. The harness wires
   *  the reader, so `supports("text.selection@1")` is true. */
  setTextSelection(selection: TextSelection | null): void;
  /** The document context a bundle holds (`host.shell.setDocumentContext`),
   *  or `null`. Loading a document drops it, as the editor does. */
  documentContext(): { pluginId: string; type: string } | null;
  /** The last tool preview a bundle pushed through
   *  `host.overlay.setToolPreview` (B-07). There is no overlay SURFACE
   *  headlessly, but the channel is RECORDED so conformance can assert a
   *  pen/anchor handler emits the cubic `ToolPreviewPath` variant (true
   *  Béziers) rather than a flattened polyline. `null` until set, and
   *  reset to `null` when the bundle clears its preview. */
  lastToolPreview(): ToolPreviewShape | null;
  /** K-9 — the last LIST a bundle pushed through
   *  `host.overlay.setToolPreviews`, or `null` when it cleared / never
   *  used the multi-shape door. The harness wires the multi-shape sink,
   *  so `supports("overlay.multiPreview@1")` is true headlessly and a
   *  bundle's "geometry AND label at once" claim is assertable without a
   *  browser. `lastToolPreview()` tracks the list's FIRST shape. */
  lastToolPreviews(): readonly ToolPreviewShape[] | null;
  /** W-20 — every LIVE overlay layer (`host.overlay.layer`), in stack
   *  order (bottom-most first), keyed `<manifest id>/<layer id>`, with the
   *  shapes it holds now (`[]` once cleared). A disposed layer is gone. */
  overlayLayers(): ReadonlyArray<{
    key: string;
    shapes: readonly ToolPreviewShape[];
  }>;
  /** Extensions ADR 1103 — play the host's Selection tool on a drag from
   *  `from` to `to` (page-local pt of `pageId`; the harness camera is at
   *  1x and a page's origin at 0). The press goes first to the bundles'
   *  handle routers, as the editor's tool does: when a handle set with an
   *  `onHostDrag` listener answers it, the listener hears `onStart`,
   *  `steps` moves (default 4) along the line, then `onEnd`, or
   *  `onCancel` with `cancel: true`. Returns true when a handle took the
   *  press; false when the press would have been the host's own (a move
   *  or a marquee, which the harness does not play). */
  dragWithSelectionTool(
    pageId: string,
    from: [number, number],
    to: [number, number],
    options?: {
      steps?: number;
      modifiers?: Partial<CanvasPointerEvent["modifiers"]>;
      cancel?: boolean;
    },
  ): boolean;
  /** Extensions ADR 1103 — what a host Selection tool press at a point
   *  lands on among the bundles' handles (with its cursor), or `null`. */
  selectionToolHandleAt(
    pageId: string,
    pagePoint: [number, number],
  ): { cursor?: unknown } | null;
  /** W-19 — play the SHELL's part on a pointer entry: call the registered
   *  edit context's `onEnter` with `ctx` (which may carry `pageId` /
   *  `pagePoint` / `contentPoint`, as the editor fills them). The harness
   *  advertises `editContext.enterPoint@1`. Returns `false` when no
   *  context of `ctx.type` is registered. */
  enterEditContext(ctx: EnteredEditContext): boolean;
  /** ADR-023 phase A — the SHARED binding-provider registry this host
   *  injected. It is the HOST side of the seam, so a conformance test
   *  plays the part the editor's shared panel plays in phase C: enter
   *  the bundle's edit context, then `readProperty` / `readCollection` /
   *  `applyMutation` through here and assert the bundle answered (and
   *  that a path it does not declare comes back as a typed refusal to
   *  fall through to core). */
  readonly bindingProviders: BindingProviderBackend;
  /** ADR 323 — the SHARED object registry every bundle host here routes
   *  through (core addresses over this engine + every loaded bundle's
   *  kinds). The ungated host side: what the Node CLI, a Boa bridge or a
   *  conformance test calls. */
  readonly objects: ObjectRegistry;
  /** Run a `paged.*` Boa script against the loaded document with the
   *  async host bridge armed (ADR 323, engine protocol 71): its `plugin:`
   *  addresses are answered by `objects`, so core and plugin writes of one
   *  script land as ONE undo step. */
  runScript(
    source: string,
    options?: { budget?: unknown },
  ): Promise<ScriptRunResult>;
  /** The SHARED data-provider registry (D-09) injected into every bundle
   *  host here, so a provider bundle and a consumer bundle rendezvous
   *  headlessly and `supports("dataProviders@1")` is true. */
  readonly dataProviders: DataProviderBackend;
  /** The SHARED data backend (`data@1`, extensions ADR 343) every bundle
   *  host here shares, so a serving bundle (or `fakeDataService`) and its
   *  consumers meet headlessly. */
  readonly data: DataBackend;
  /** The SHARED action registry (`actions@1`, ADR 344). */
  readonly actions: ActionBackend;
  /** The SHARED ML backend (`ml.*@1`, extensions ADR 1100): register a
   *  provider (`fakeMlProvider`, `mlHostProvider`) and every bundle host
   *  here reaches it. */
  readonly ml: MlBackend;
  /** The SHARED comment anchor registry (`contribute.commentAnchor@1`,
   *  extensions ADR 1101): a bundle's resolvers land here; `resolve(item,
   *  address)` is what the host panel asks. */
  readonly commentAnchors: CommentAnchorBackend;
  /** The SHARED workbook editor registry (`workbooks@1`, extensions ADR
   *  1102): every bundle host here registers into and opens from it, so a
   *  provider bundle and a consumer bundle loaded together meet; a test with
   *  no provider registers `fakeWorkbookEditor()`. */
  readonly workbookEditors: WorkbookEditorBackend;
  /** The will-save registry this host injected: `fire()` runs every
   *  bundle's `document.onWillSave` listener and awaits them, as a save
   *  would. */
  readonly willSave: ReturnType<typeof inMemoryWillSave>;
  /** The tool-options store this host injected: `set()` stands in for the
   *  editor's tool-options UI, and `host.tools` reads it back. */
  readonly toolSettings: ReturnType<typeof inMemoryToolSettings>;
  /** Load an IDML package into the headless document. Resolves to the
   *  loaded page ids (or throws on a parse failure). */
  load(idml: Uint8Array): Promise<string[]>;
  /** Start a new blank document: one page of the given size in points,
   *  laid out with `defaultFont` when one was given. Resolves to its page
   *  ids, fanned out to subscribers like `load`. */
  newBlank(widthPt: number, heightPt: number): Promise<string[]>;
  /** ADR 324 — the core EXPORT door the Node CLI (and a conformance test)
   *  calls: the active document as `.paged` (`exportPaged`), `.idml`
   *  (`exportIdml`, `linkBase` for relative links) or PDF (`exportPdfSession`, the loop
   *  `host.documents.exportPdf` runs; `pdf` is the wire's
   *  `ExportPdfWireOptions`). Rejects with the engine's error. Plugin
   *  formats go through `exportersContributed()`. */
  exportDocument(
    format: "paged" | "idml" | "pdf",
    options?: { pdf?: Record<string, unknown>; linkBase?: string | null },
  ): Promise<{
    bytes: Uint8Array;
    diagnostics: string[];
    /** What the `.idml` package does not carry, one `LossEntry` each (an
     *  `idml.<area>.<what>` code, the items, the sentence as `message`;
     *  engine ADR 1097). Absent for the other formats. */
    lost?: LossEntry[];
  }>;
  /** D-26 — every document a bundle opened through `host.documents.open`,
   *  in order (declined opens are not listed). */
  openedDocuments(): ReadonlyArray<{
    name: string | null;
    requester: string;
    pageIds: string[];
  }>;
  /** Activate a bundle against this host (apiVersion-negotiated). Several
   *  bundles may be loaded at once (each gets its own host bound to its
   *  manifest; they meet through the shared registries — objects, data
   *  providers, binding providers). `host` is the LAST loaded bundle's.
   *  The returned disposer runs that bundle's teardown. */
  loadBundle(bundle: PagedBundle): Disposable;
  /** Tear down: bundle teardown + facade teardown + free the wasm. The
   *  honesty contract — after dispose the contribution log is empty and
   *  the engine handle is released. */
  dispose(): void;
}

/** Reserved alias kept for source/back-compat — see `createHeadlessHost`. */
export type HeadlessHostHandle = HeadlessHost;

let seqCounter = 1;

/** One face in the engine's document font registry, as the harness client
 *  sent it: `owner` is the document it was given for, `null` the session. */
interface RegistryFace {
  family: string;
  style: string | null;
  bytes: number[];
  owner: string | null;
}

/** ADR 330 — the two halves of every document load: `begin` drops the
 *  open document's faces (and answers them), `end` takes the load's reply
 *  and gives them back when the load failed. */
interface DocumentLoads {
  begin(): RegistryFace[];
  end(reply: WorkerToMain, dropped: RegistryFace[]): void;
}

/**
 * Build a `PagedEditor` over the wasm `CanvasWorker`. The engine
 * `handleMessage` is SYNCHRONOUS (JSON in, JSON reply out, seq-matched);
 * the client contract is async, so each call wraps the synchronous reply
 * in a resolved promise. Subscriptions: the headless engine has no
 * unsolicited push channel, so `subscribe` listeners are driven by the
 * adapter itself — it fans out the reply of every `mutate/undo/redo`,
 * every `send` that committed a change (a gesture's commit, a script run)
 * and `setElementSelection` to subscribers (the same envelopes the editor
 * worker would post back), which is what `document.onDidChange` /
 * `selection.onDidChange` consume.
 */
function makeEngineEditor(
  worker: HeadlessCanvasWorker,
  recorder: RecordedContribution[],
  onToolPreview: (value: ToolPreviewShape | null) => void,
  onToolPreviews: (value: readonly ToolPreviewShape[] | null) => void,
  overlayLayers: Map<string, readonly ToolPreviewShape[]>,
  engineShaper = false,
): {
  editor: PagedEditor;
  fanOut: (reply: WorkerToMain) => void;
  loads: DocumentLoads;
} {
  const protocol = worker.protocolVersion;
  const listeners = new Set<(msg: WorkerToMain) => void>();

  const fanOut = (reply: WorkerToMain): void => {
    for (const l of listeners) l(reply);
  };

  /** Send one JSON envelope through the engine and parse the reply. */
  const dispatch = (kind: string, payload?: unknown): WorkerToMain => {
    const envelope = JSON.stringify(
      payload === undefined
        ? { seq: seqCounter++, protocol, kind }
        : { seq: seqCounter++, protocol, kind, payload },
    );
    const raw = worker.handleMessage(envelope);
    return JSON.parse(raw) as WorkerToMain;
  };

  // ADR 330 — a document face lives as long as its document. The engine
  // keeps ONE document font registry, seeds every later load from it and
  // can only empty it whole, so this client keeps what is in it: each face
  // with the document it belongs to (`null`: the session's, every face not
  // given through `registerDocumentFont`). Before a load the registry is
  // rebuilt without the open document's faces, so the next document never
  // lays out with them; a load that fails gives them back.
  const registry: RegistryFace[] = [];
  let openDocId: string | null = null;
  const documentScope = (payload: unknown): boolean =>
    ((payload as { scope?: string } | null | undefined)?.scope ??
      "document") === "document";
  const registerFace = (face: RegistryFace): boolean => {
    const reply = dispatch("registerFont", {
      family: face.family,
      style: face.style,
      bytes: face.bytes,
      scope: "document",
    });
    if (reply.kind !== "fontRegistered") return false;
    registry.push(face);
    return true;
  };
  /** Keep the ledger in step with a message the engine answered. */
  const note = (kind: string, payload: unknown, reply: WorkerToMain): void => {
    if (
      kind === "registerFont" &&
      reply.kind === "fontRegistered" &&
      documentScope(payload)
    ) {
      const p = payload as {
        family: string;
        style?: string | null;
        bytes: number[];
      };
      registry.push({
        family: p.family,
        style: p.style ?? null,
        bytes: p.bytes,
        owner: null,
      });
    } else if (
      kind === "clearFontRegistry" &&
      reply.kind === "fontRegistryCleared" &&
      documentScope(payload)
    ) {
      registry.length = 0;
    }
  };
  const loads: DocumentLoads = {
    begin() {
      const dropped = registry.filter((f) => f.owner !== null);
      if (dropped.length === 0) return dropped;
      const keep = registry.filter((f) => f.owner === null);
      registry.length = 0;
      dispatch("clearFontRegistry");
      for (const face of keep) registerFace(face);
      return dropped;
    },
    end(reply, dropped) {
      if (reply.kind === "documentLoaded") {
        openDocId = reply.payload.docId;
        return;
      }
      // The open document is still open: its faces come back.
      for (const face of dropped) registerFace(face);
    },
  };

  const recordingRegistry = <
    T extends Extract<RecordedContribution["value"], { id: string }>,
    K extends Exclude<RecordedContribution["kind"], "keybinding">,
  >(
    kind: K,
  ) => ({
    register(contribution: T): Disposable {
      const entry: RecordedContribution = {
        kind,
        id: contribution.id,
        value: contribution,
      };
      recorder.push(entry);
      return {
        dispose() {
          const i = recorder.indexOf(entry);
          if (i >= 0) recorder.splice(i, 1);
        },
      };
    },
  });

  // Keybindings register without a stable id in the real shell; synthesize
  // one for the log so teardown can target it.
  let keybindingSeq = 0;
  const keybindingRegistry = {
    register(contribution: KeybindingContribution): Disposable {
      const entry: RecordedContribution = {
        kind: "keybinding",
        id: `${contribution.command}#${keybindingSeq++}`,
        value: contribution,
      };
      recorder.push(entry);
      return {
        dispose() {
          const i = recorder.indexOf(entry);
          if (i >= 0) recorder.splice(i, 1);
        },
      };
    },
  };

  let elementSelection: ElementId[] = [];
  let toolPreview: ToolPreviewShape | null = null;
  let toolPreviews: readonly ToolPreviewShape[] | null = null;

  const client: PagedEditor["client"] = {
    async mutate(mutation: Mutation): Promise<WorkerToMain> {
      const reply = dispatch("mutate", mutation);
      fanOut(reply);
      return reply;
    },
    async undo(): Promise<WorkerToMain> {
      const reply = dispatch("undo");
      fanOut(reply);
      return reply;
    },
    async redo(): Promise<WorkerToMain> {
      const reply = dispatch("redo");
      fanOut(reply);
      return reply;
    },
    async collection<T>(name: CollectionName): Promise<readonly T[]> {
      const reply = dispatch("requestCollection", { name });
      if (reply.kind === "collectionReply") {
        const items = (reply.payload as { items: unknown }).items;
        return Array.isArray(items) ? (items as T[]) : [];
      }
      return [];
    },
    async documentMeta(): Promise<DocumentMeta> {
      const reply = dispatch("requestDocumentMeta");
      if (reply.kind === "documentMetaReply") {
        return reply.payload.meta;
      }
      throw new Error(`unexpected reply: ${reply.kind}`);
    },
    async pathAnchors(id: ElementId): Promise<PathAnchorsResult | null> {
      const reply = dispatch("requestPathAnchors", { id });
      if (reply.kind === "pathAnchors") {
        return reply.payload.result;
      }
      return null;
    },
    async elementGeometry(ids: ElementId[]): Promise<ElementGeometryItem[]> {
      const reply = dispatch("requestElementGeometry", { ids });
      if (reply.kind === "elementGeometry") {
        return (reply.payload as { items: ElementGeometryItem[] }).items;
      }
      return [];
    },
    async setElementSelection(
      ids: ElementId[],
      mode: SelectionMode,
    ): Promise<ElementId[]> {
      const reply = dispatch("setElementSelection", { ids, mode });
      if (reply.kind === "elementSelectionApplied") {
        fanOut(reply);
        return reply.payload.ids;
      }
      throw new Error(`unexpected reply: ${reply.kind}`);
    },
    async send(message: MainToWorkerKind): Promise<WorkerToMain> {
      const m = message as { kind: string; payload?: unknown };
      if (m.kind === "loadDocument" || m.kind === "newBlankDocument") {
        const dropped = loads.begin();
        const loaded = dispatch(m.kind, m.payload);
        loads.end(loaded, dropped);
        return loaded;
      }
      const reply = dispatch(m.kind, m.payload);
      note(m.kind, m.payload, reply);
      // A reply that committed a change (a gesture's `gestureCommitted`, a
      // script's `scriptResult` unless it only read, a raw
      // `mutate`/`undo`/`redo`) reaches the subscribers, as the editor's
      // client hands every reply to them (ADR 327). Pure reads (hitTest,
      // requestSceneTree, a read-only script, …) do not.
      if (documentChangeOf(reply) !== null) fanOut(reply);
      return reply;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async registerDocumentFont(family, bytes, style) {
      if (openDocId === null)
        throw new Error("no document is open to give the face to");
      const face: RegistryFace = {
        family,
        style,
        bytes: Array.from(bytes),
        owner: openDocId,
      };
      const reply = dispatch("registerFont", {
        family,
        style,
        bytes: face.bytes,
        scope: "document",
      });
      if (reply.kind === "fontRegistered") registry.push(face);
      return reply;
    },
  };

  const editor: PagedEditor = {
    client,
    registries: {
      tools: recordingRegistry<ToolContribution, "tool">("tool"),
      panels: recordingRegistry<PanelContribution, "panel">("panel"),
      commands: recordingRegistry<CommandContribution, "command">("command"),
      keybindings: keybindingRegistry,
      overlays: recordingRegistry<OverlayContribution, "overlay">("overlay"),
      importers: recordingRegistry<ImporterContribution, "importer">(
        "importer",
      ),
      exporters: recordingRegistry<ExporterContribution, "exporter">(
        "exporter",
      ),
      controlBarGroups: recordingRegistry<
        ControlBarGroupContribution,
        "controlBarGroup"
      >("controlBarGroup"),
      controls: recordingRegistry<ControlContribution, "control">("control"),
      controlGroups: recordingRegistry<
        ControlGroupContribution,
        "controlGroup"
      >("controlGroup"),
      statusItems: recordingRegistry<StatusItemContribution, "statusItem">(
        "statusItem",
      ),
      marginBands: recordingRegistry<MarginBandContribution, "marginBand">(
        "marginBand",
      ),
      // Extensions ADR 345 — a presenter and a view registry that keep
      // state only: headlessly nothing is drawn.
      presentations: recordingPresenter(
        recordingRegistry<PresentationContribution, "presentation">(
          "presentation",
        ),
      ),
      views: recordingViews(
        recordingRegistry<ViewContribution, "view">("view"),
      ),
      // Extensions ADR 349 — the editor's sub-context state, headlessly.
      subContexts: createHeadlessSubContexts(),
    },
    selection: {
      get elementSelection() {
        return elementSelection;
      },
      setElementSelection(ids: ElementId[]) {
        elementSelection = ids;
      },
      setElementGeometry() {
        /* no overlay layer headlessly */
      },
    },
    camera: { camera: { scale: 1, tx: 0, ty: 0 } },
    overlaySignals: {
      setToolPreview(value: ToolPreviewShape | null) {
        toolPreview = value;
        // No overlay SURFACE headlessly, but the channel is RECORDED so
        // conformance can assert the cubic ToolPreviewPath variant (B-07).
        onToolPreview(toolPreview);
      },
      // K-9 — the MULTI-shape sink. Wiring it headlessly is what makes
      // `supports("overlay.multiPreview@1")` true in the harness, so a
      // bundle's "geometry AND label at once" claim is conformance-
      // assertable without a browser. One slot: the list also updates
      // `lastToolPreview()` (to its first shape) so an older assertion
      // still reads something true rather than a stale value.
      setToolPreviews(value: readonly ToolPreviewShape[] | null) {
        toolPreviews = value && value.length > 0 ? value : null;
        toolPreview = toolPreviews ? toolPreviews[0] : null;
        onToolPreviews(toolPreviews);
        onToolPreview(toolPreview);
      },
      // W-20 — the retained layers. A Map keeps first-insertion order,
      // which is the stack order the editor renders; a re-set keeps the
      // key's place.
      setOverlayLayer(key: string, shapes: readonly ToolPreviewShape[]) {
        overlayLayers.set(key, shapes);
      },
      removeOverlayLayer(key: string) {
        overlayLayers.delete(key);
      },
    },
    // No tool spine + no content caret headlessly — both are inert
    // members of the narrow handle, present so the cast is total.
    tool: {
      setBaseTool() {
        /* no rail headlessly */
      },
    },
    contentSelection: { contentSelection: null },
  };

  // D-27 — the engine shaper, opt-in (HarnessOptions.engineShaper). The
  // same `CanvasWorker.measureText` the editor's worker serves; a null
  // answer (no document / unresolved face) is zeroed like the editor's.
  const measureText = worker.measureText?.bind(worker);
  if (engineShaper && measureText) {
    const zero = { advance: 0, ascender: 0, descender: 0 };
    const one = (
      family: string,
      style: string | null,
      t: string,
      sizePt: number,
    ) => {
      const m = measureText(family, style, t, sizePt);
      return m
        ? { advance: m.advance, ascender: m.ascender, descender: m.descender }
        : zero;
    };
    editor.text = {
      async measure(family, style, t, sizePt) {
        return one(family, style, t, sizePt);
      },
      async measureMany(family, style, texts, sizePt) {
        return texts.map((t) => one(family, style, t, sizePt));
      },
    };
  }

  // Extensions ADR 1105 — the engine's decoder, as the editor's worker
  // serves it (`host.assets.decodeImage`).
  const decodeImageDirect = worker.decodeImageDirect?.bind(worker);
  if (decodeImageDirect) {
    editor.decodeImage = async (bytes, maxDim) =>
      decodeImageDirect(bytes, maxDim) ?? null;
  }

  return { editor, fanOut, loads };
}

/**
 * Build a headless, engine-backed `BundleHost`. Async because booting
 * the wasm is async. The returned handle drives the conformance loop:
 * load an IDML, activate a bundle, assert its contribution log, run real
 * mutations, and dispose honestly.
 *
 * Resolves B-13 (RESOLVED + residuals — see module header). Replaces the
 * v0 throw: the harness now stands on a real engine, so a bundle can no
 * longer "pass against fiction".
 */
export async function createHeadlessHost(
  options: HarnessOptions = {},
): Promise<HeadlessHost> {
  const engine = await loadHeadlessEngine(options);
  const worker = engine.worker;
  const contributions: RecordedContribution[] = [];
  // Last preview pushed through `overlay.setToolPreview` — recorded so
  // a bundle's pen/anchor handler can be asserted to emit the cubic
  // `ToolPreviewPath` variant rather than a flattened polyline (B-07).
  let lastPreview: ToolPreviewShape | null = null;
  // K-9 — the LIST a bundle pushed through `overlay.setToolPreviews`.
  let lastPreviews: readonly ToolPreviewShape[] | null = null;
  const overlayLayerMap = new Map<string, readonly ToolPreviewShape[]>();
  const { editor, fanOut, loads } = makeEngineEditor(
    worker,
    contributions,
    (value) => {
      lastPreview = value;
    },
    (value) => {
      lastPreviews = value;
    },
    overlayLayerMap,
    options.engineShaper === true,
  );
  // Extensions ADR 1103 — the host Selection tools' route to the bundles'
  // handle sets. Wired, so `supports("overlay.handles.hostDrag@1")` is
  // true headlessly and `dragWithSelectionTool` plays the tool.
  const handleRouters = new Map<string, HostHandleRouter>();
  editor.overlaySignals.setHandleRouter = (key, router) => {
    if (router) handleRouters.set(key, router);
    else handleRouters.delete(key);
  };

  const subContexts =
    editor.registries.subContexts ?? createHeadlessSubContexts();
  /** Load bytes into the engine; the raw reply (documentLoaded or not). */
  const loadDirect = (bytes: Uint8Array): WorkerToMain => {
    const dropped = loads.begin();
    const reply = JSON.parse(
      options.cmykProfile
        ? worker.loadDocumentDirect(
            seqCounter++,
            bytes,
            options.defaultFont,
            options.cmykProfile,
          )
        : options.defaultFont
          ? worker.loadDocumentDirect(seqCounter++, bytes, options.defaultFont)
          : worker.loadDocumentDirect(seqCounter++, bytes),
    ) as WorkerToMain;
    loads.end(reply, dropped);
    if (reply.kind === "documentLoaded") {
      try {
        worker.runResolveJson();
      } catch {
        /* resolve is best-effort */
      }
    }
    return reply;
  };
  const loadFailure = (reply: WorkerToMain): Error => {
    const errKind =
      reply.kind === "loadFailed" ? reply.payload.error.kind : reply.kind;
    return new Error(`headless load failed (${reply.kind}: ${errKind})`);
  };

  // Extensions ADR 348 — the caret the test plays and the document
  // context a bundle holds, shared across the harness's hosts.
  let textSel: TextSelection | null = null;
  const textSelListeners = new Set<() => void>();
  const textSelection: TextSelectionBackend = {
    read: () => textSel,
    subscribe(listener) {
      textSelListeners.add(listener);
      return () => textSelListeners.delete(listener);
    },
  };
  let docContext: { pluginId: string; type: string } | null = null;
  const documentContext: DocumentContextBackend = {
    set(pluginId, type) {
      if (type === null) {
        if (docContext?.pluginId === pluginId) docContext = null;
        return true;
      }
      docContext = { pluginId, type };
      return true;
    },
  };
  // D-26 — the headless documents backend: exportPaged through the engine,
  // open = the keep/discard decision (only when dirty) + a direct load whose
  // `documentLoaded` reply is FANNED OUT to subscribers, as the editor's
  // client broadcasts it (a bundle that resets on a document switch sees
  // this one too).
  const opened: Array<{
    name: string | null;
    requester: string;
    pageIds: string[];
  }> = [];
  const documentsBackend: DocumentsBackend = {
    async exportPaged() {
      const reply = await editor.client.send({
        kind: "exportPaged",
        payload: {},
      });
      if (reply.kind === "pagedExported")
        return Uint8Array.from(reply.payload.bytes);
      if (reply.kind === "pagedPartFailed")
        throw new Error(reply.payload.error);
      throw new Error(`unexpected reply: ${reply.kind}`);
    },
    async open(bytes, request) {
      let dirty = false;
      try {
        dirty = (await editor.client.documentMeta()).dirty;
      } catch {
        dirty = false; // no document: nothing to lose
      }
      if (
        dirty &&
        options.confirmReplace &&
        !(await options.confirmReplace(request))
      ) {
        return { opened: false, reason: "declined" };
      }
      const reply = loadDirect(bytes);
      if (reply.kind !== "documentLoaded") throw loadFailure(reply);
      docContext = null;
      fanOut(reply);
      opened.push({
        name: request.name,
        requester: request.requester.id,
        pageIds: reply.payload.pageIds,
      });
      return { opened: true, pageIds: reply.payload.pageIds };
    },
  };

  // The headless native-document backend, the editor's
  // (`plugin-native-document.ts`) over the engine: the reads go through the
  // core part wire ops at the well-known `paged/core/` paths, `open` is a
  // direct load whose `documentLoaded` reply is fanned out, as `load` does.
  // No replace question: the importer that opens is the caller's own act.
  const CORE_PARTS_PREFIX = "paged/core/";
  const readCorePart = async (path: string): Promise<Uint8Array | null> => {
    try {
      const reply = (await editor.client.send({
        kind: "readPagedPart",
        payload: { path },
      } as MainToWorkerKind)) as WorkerToMain;
      if (reply.kind !== "pagedPartRead" || !reply.payload.found) return null;
      return Uint8Array.from(reply.payload.bytes);
    } catch {
      return null;
    }
  };
  const nativeDocumentBackend: NativeDocumentBackend | undefined =
    options.nativeDocument === false
      ? undefined
      : (options.nativeDocument ?? {
          readModel: () =>
            readCorePart(`${CORE_PARTS_PREFIX}model/document.pgm`),
          readComposition: () =>
            readCorePart(`${CORE_PARTS_PREFIX}composition/document.pgd`),
          async listParts(prefix) {
            const rel = (prefix ?? "").replace(/^\/+/, "");
            try {
              const reply = (await editor.client.send({
                kind: "listPagedParts",
                payload: { prefix: CORE_PARTS_PREFIX + rel },
              } as MainToWorkerKind)) as WorkerToMain;
              return reply.kind === "pagedPartList" ? reply.payload.paths : [];
            } catch {
              return [];
            }
          },
          async open(bytes) {
            const reply = loadDirect(bytes);
            if (reply.kind !== "documentLoaded") throw loadFailure(reply);
            docContext = null;
            objects.core?.invalidate();
            fanOut(reply);
          },
        });

  // A placeholder manifest until a bundle is loaded; `loadBundle`
  // rebuilds the host bound to the bundle's own manifest so the
  // namespace rule + metadata key derive correctly.
  /** Loaded bundles, in load order (several may be live at once). */
  const loaded: Array<{ id: string; host: BundleHost; dispose(): void }> = [];
  let currentHost: BundleHost | null = null;
  let disposed = false;

  // The NEUTRAL driver host runs PERMISSIVE ('warn'): it is the test
  // driver that registers arbitrary contributions + drives every door
  // directly, not a subject of the capability gate. A LOADED bundle is
  // the subject — it gets the option's mode (default 'enforce'), so
  // conformance proves the bundle's manifest declarations are complete.
  // One in-memory blob store shared across the harness's hosts (so a
  // reloaded bundle sees its own persisted bytes — K-4 / S-08), unless a
  // test injects its own.
  const blobStore = options.blobStore ?? inMemoryBlobStore();
  // One in-memory clipboard shared across the harness's hosts (K-6 / S-14),
  // unless a test injects its own — so a consumer's copy→paste round-trips
  // headlessly and `supports("clipboard@1")` is true.
  const clipboard = options.clipboard ?? inMemoryClipboard();
  // One in-memory credential store shared across the harness's hosts (D-11),
  // unless a test injects its own — so a bundle's set→exists→forget door is
  // exercisable headlessly and `supports("secrets@1")` is true. Reference-
  // only: the value is never retained (the no-get trust line, end to end).
  const secrets = options.secrets ?? inMemorySecretStore();
  // ONE shared binding-provider registry across the harness's hosts
  // (ADR-023 phase A), unless a test injects its own — so a bundle's
  // provider registration, its context-driven activation, and the host-
  // side resolution are all exercisable headlessly and
  // `supports("bindings.provider@1")` is true. It has to be shared for
  // the same reason the editor shares one: resolution is CROSS-bundle.
  const bindingProviders =
    options.bindingProviders ?? createBindingProviderRegistry();
  // ADR 323 / D-09 — the object registry and the data-provider registry,
  // shared across the harness's hosts for the same reason: routing and
  // rendezvous are CROSS-bundle.
  const dataProviders = options.dataProviders ?? createDataProviderRegistry();
  // Extensions ADRs 343, 344 — the data door and the action registry, shared
  // the same way.
  const data = options.data ?? createDataRegistry();
  const actions = options.actions ?? createActionRegistry();
  // Extensions ADR 1100 — the ML backend, shared the same way.
  const ml = options.ml ?? createMlRegistry();
  const commentAnchors =
    options.commentAnchors ?? createCommentAnchorRegistry();
  const workbookEditors =
    options.workbookEditors ?? createWorkbookEditorRegistry();
  const objects =
    options.objects ??
    createObjectRegistry({
      core: createCoreObjects(() => editor, {
        protocol: engine.protocolVersion,
      }),
      log: options.console ?? console,
    });
  // Protocol 66 batch — the save hook and the tool-options store, shared
  // across the harness's hosts like the stores above. A test-injected
  // backend replaces the in-memory one but loses `fire` / `set`, so the
  // handle always exposes the in-memory pair it can drive.
  const willSave = inMemoryWillSave();
  const toolSettings = inMemoryToolSettings();
  // One storage for the harness's hosts, private to it: without one the
  // adapter falls back to `localStorage`, which a browser-like realm
  // (happy-dom) shares between tests.
  const storage = options.storage ?? mapBacking();

  const buildHost = (
    manifest: PluginManifest,
    mode: CreateBundleHostOptions["capabilityMode"],
  ) =>
    createBundleHost(() => editor, manifest, {
      console: options.console,
      storage,
      blobStore,
      clipboard,
      secrets,
      bindingProviders,
      dataProviders,
      data,
      actions,
      ml,
      commentAnchors,
      workbookEditors,
      objects,
      willSave: options.willSave ?? willSave,
      toolSettings: options.toolSettings ?? toolSettings,
      capabilityMode: mode,
      textSelection,
      documentContext,
      // W-06 — a recordable fake asset source the conformance harness
      // can pass so a bundle's `@font-face` byte path is exercisable
      // headlessly (the editor's real adapter currently serves null;
      // DESIGN.md §13.4). Absent → the no-bytes door.
      assetSource: options.assetSource,
      // W-19 — `enterEditContext()` below delivers the entering point the
      // way the editor shell does, so the harness vouches for it.
      editContextEnterPoint: true,
      documents: documentsBackend,
      nativeDocument: nativeDocumentBackend,
      // v70 — page navigation, when the test supplies a backend (absent:
      // `supports("viewport.pages@1")` is false, as before).
      pages: options.pages,
      // Extensions ADR 348 amendment 1 — a test's shell backend (a
      // recorder of `openPanel` with its target); absent, as before.
      ...(options.shell ? { shell: options.shell } : {}),
      // Record the SCHEMA verbatim at registration — the panel registry
      // only ever sees the synthesized React panel, so the conformance
      // log gets the schema through this adapter seam (no host renderer
      // headlessly; visibility/enabled gates are asserted off `bindings`
      // directly, not through a mounted UI).
      onSchemaPanelRegistered: (c) => {
        const entry: RecordedContribution = {
          kind: "schemaPanel",
          id: c.id,
          value: c,
        };
        contributions.push(entry);
        return {
          dispose() {
            const i = contributions.indexOf(entry);
            if (i >= 0) contributions.splice(i, 1);
          },
        };
      },
      // W3.2 — the editContext/objectType registries are not wired
      // headlessly (no shell stack / chrome), so the adapter takes the
      // recording-stub path and these hooks ARE the registration log.
      onEditContextRegistered: (c) => {
        const entry: RecordedContribution = {
          kind: "editContext",
          id: c.type,
          value: c,
        };
        contributions.push(entry);
        return {
          dispose() {
            const i = contributions.indexOf(entry);
            if (i >= 0) contributions.splice(i, 1);
          },
        };
      },
      onObjectTypeRegistered: (c) => {
        const entry: RecordedContribution = {
          kind: "objectType",
          id: c.type,
          value: c,
        };
        contributions.push(entry);
        return {
          dispose() {
            const i = contributions.indexOf(entry);
            if (i >= 0) contributions.splice(i, 1);
          },
        };
      },
    });

  // Eager neutral host so `host` is available before a bundle is loaded
  // (tests that drive document/selection doors directly, without a
  // bundle, e.g. metadata-gate coverage). Uses a neutral harness id.
  // The neutral manifest declares BROAD capabilities: the conformance
  // host must be able to drive every document/render door directly
  // (the capability gate is enforced from a loaded BUNDLE's manifest,
  // which is what conformance asserts — the neutral host is the test
  // driver, not the subject).
  const NEUTRAL: PluginManifest = {
    id: "media.paged.harness",
    name: "harness",
    version: "0.0.0",
    apiVersion: API_GENERATION_RANGE,
    capabilities: {
      document: { read: "broad", write: "broad" },
      rendering: ["overlay", "hitTest", "sceneLayer"],
      keybindings: true,
      storage: { blob: true },
      secrets: { sources: true },
      documents: { export: true, open: true },
    },
    // Broad contribution declarations so the neutral DRIVER host (which
    // registers arbitrary contributions directly in 'warn' mode) never
    // trips the capability gate. A loaded BUNDLE is the subject — its
    // OWN manifest is enforced.
    contributes: {
      editContexts: [
        { type: "vectorGraphic", entry: "doubleClick" },
        { type: "webFrame", entry: "doubleClick" },
      ],
      objectTypes: [{ type: "webFrame", bakedFallback: "rectangle" }],
      importers: ["media.paged.harness.importer.xlsx"],
      exporters: ["media.paged.harness.exporter.xlsx"],
    },
  };
  let { host, dispose: disposeHostFacades } = buildHost(NEUTRAL, "warn");
  currentHost = host;
  /** Re-arm the neutral driver host once no bundle is loaded, so the
   *  document doors stay usable. */
  const rearmNeutral = (): void => {
    ({ host, dispose: disposeHostFacades } = buildHost(NEUTRAL, "warn"));
    currentHost = host;
  };

  const headless: HeadlessHost = {
    get host() {
      return currentHost!;
    },
    engineVersion: engine.version,
    protocolVersion: engine.protocolVersion,
    contributions,
    toolsContributed() {
      return contributions
        .filter((c) => c.kind === "tool")
        .map((c) => c.value as ToolContribution);
    },
    panelsContributed() {
      return contributions
        .filter((c) => c.kind === "panel")
        .map((c) => c.value as PanelContribution);
    },
    schemaPanelsContributed() {
      return contributions
        .filter((c) => c.kind === "schemaPanel")
        .map((c) => c.value as SchemaPanelContribution);
    },
    editContextsContributed() {
      return contributions
        .filter((c) => c.kind === "editContext")
        .map((c) => c.value as EditContextContribution);
    },
    objectTypesContributed() {
      return contributions
        .filter((c) => c.kind === "objectType")
        .map((c) => c.value as ObjectTypeContribution);
    },
    importersContributed() {
      return contributions
        .filter((c) => c.kind === "importer")
        .map((c) => c.value as ImporterContribution);
    },
    exportersContributed() {
      return contributions
        .filter((c) => c.kind === "exporter")
        .map((c) => c.value as ExporterContribution);
    },
    controlBarGroupsContributed() {
      return contributions
        .filter((c) => c.kind === "controlBarGroup")
        .map((c) => c.value as ControlBarGroupContribution);
    },
    controlsContributed() {
      return contributions
        .filter((c) => c.kind === "control")
        .map((c) => c.value as ControlContribution);
    },
    controlGroupsContributed() {
      return contributions
        .filter((c) => c.kind === "controlGroup")
        .map((c) => c.value as ControlGroupContribution);
    },
    statusItemsContributed() {
      return contributions
        .filter((c) => c.kind === "statusItem")
        .map((c) => c.value as StatusItemContribution);
    },
    marginBandsContributed() {
      return contributions
        .filter((c) => c.kind === "marginBand")
        .map((c) => c.value as MarginBandContribution);
    },
    presentationsContributed() {
      return contributions
        .filter((c) => c.kind === "presentation")
        .map((c) => c.value as PresentationContribution);
    },
    viewsContributed() {
      return contributions
        .filter((c) => c.kind === "view")
        .map((c) => c.value as ViewContribution);
    },
    async doubleClickPage(pageId, pagePoint, editContext) {
      const type = editContext ?? docContext?.type;
      if (!type) return null;
      return subContexts.resolve({ editContext: type, pageId, pagePoint });
    },
    subContext() {
      return subContexts.current();
    },
    exitSubContext() {
      return subContexts.exit();
    },
    setTextSelection(sel) {
      textSel = sel ? { ...sel } : null;
      for (const fn of [...textSelListeners]) fn();
    },
    documentContext() {
      return docContext;
    },
    lastToolPreview() {
      return lastPreview;
    },
    lastToolPreviews() {
      return lastPreviews;
    },
    overlayLayers() {
      return [...overlayLayerMap].map(([key, shapes]) => ({ key, shapes }));
    },
    dragWithSelectionTool(pageId, from, to, opts) {
      const mods = {
        shift: false,
        alt: false,
        cmd: false,
        ctrl: false,
        ...opts?.modifiers,
      };
      const at = (
        p: [number, number],
        maxDelta: number,
      ): CanvasPointerEvent => ({
        pageId,
        pagePoint: [p[0], p[1]],
        docPoint: [p[0], p[1]],
        modifiers: mods,
        maxDelta,
        button: 0,
        target: null,
        pressure: 0.5,
        tiltX: 0,
        tiltY: 0,
        pointerType: "mouse",
      });
      const router = [...handleRouters.values()].find((r) =>
        r.down(at(from, 0)),
      );
      if (!router) return false;
      const steps = Math.max(1, opts?.steps ?? 4);
      const dist = Math.hypot(to[0] - from[0], to[1] - from[1]);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        router.move(
          at(
            [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t],
            dist * t,
          ),
        );
      }
      if (opts?.cancel) router.cancel();
      else router.up(at(to, dist));
      return true;
    },
    selectionToolHandleAt(pageId, pagePoint) {
      for (const r of handleRouters.values()) {
        const hit = r.hit(pageId, pagePoint);
        if (hit) return hit;
      }
      return null;
    },
    enterEditContext(ctx: EnteredEditContext): boolean {
      const entry = contributions.find(
        (c) => c.kind === "editContext" && c.id === ctx.type,
      );
      if (!entry) return false;
      (entry.value as EditContextContribution).onEnter?.(ctx);
      return true;
    },
    bindingProviders,
    objects,
    runScript(source, opts) {
      return runScriptWithObjects(
        editor.client.send.bind(editor.client) as unknown as ScriptSend,
        objects,
        source,
        opts,
      );
    },
    dataProviders,
    data,
    actions,
    ml,
    commentAnchors,
    workbookEditors,
    willSave,
    toolSettings,
    async load(idml: Uint8Array): Promise<string[]> {
      // loadDirect mirrors the worker's post-load resolve step. The editor
      // worker broadcasts the load reply to every subscriber
      // (`document.onDidOpen`, the parent index); so does the harness.
      const reply = loadDirect(idml);
      if (reply.kind === "documentLoaded") {
        docContext = null;
        objects.core?.invalidate();
        fanOut(reply);
        return reply.payload.pageIds;
      }
      throw loadFailure(reply);
    },
    async newBlank(widthPt: number, heightPt: number): Promise<string[]> {
      const reply = (await editor.client.send({
        kind: "newBlankDocument",
        payload: {
          widthPt,
          heightPt,
          font: options.defaultFont ? Array.from(options.defaultFont) : null,
        },
      } as MainToWorkerKind)) as WorkerToMain;
      if (reply.kind === "documentLoaded") {
        docContext = null;
        objects.core?.invalidate();
        fanOut(reply);
        return reply.payload.pageIds;
      }
      throw loadFailure(reply);
    },
    async exportDocument(format, exportOptions = {}) {
      const send = (kind: string, payload: unknown) =>
        editor.client.send({ kind, payload } as MainToWorkerKind) as Promise<{
          kind: string;
          payload: any;
        }>;
      if (format === "paged") {
        return { bytes: await documentsBackend.exportPaged(), diagnostics: [] };
      }
      if (format === "idml") {
        const reply = await send("exportIdml", {
          linkBase: exportOptions.linkBase ?? null,
        });
        if (reply.kind === "idmlExported") {
          return {
            bytes: Uint8Array.from(reply.payload.idmlBytes as number[]),
            diagnostics: [],
            ...(reply.payload.lost
              ? { lost: reply.payload.lost as LossEntry[] }
              : {}),
          };
        }
        throw new Error(
          reply.kind === "exportIdmlFailed"
            ? String(reply.payload.error)
            : `unexpected reply: ${reply.kind}`,
        );
      }
      const pdf = await exportPdfSession(
        (message) => editor.client.send(message),
        (exportOptions.pdf ?? {}) as ExportPdfWireOptions,
      );
      return { bytes: pdf.bytes, diagnostics: pdf.diagnostics };
    },
    openedDocuments() {
      return opened;
    },
    loadBundle(bundle: PagedBundle): Disposable {
      const { manifest } = bundle;
      const mismatch = explainApiMismatch(manifest.apiVersion);
      if (mismatch !== null) {
        throw new Error(
          `headless host: ${manifest.id}@${manifest.version} requires ` +
            `plugin-api "${manifest.apiVersion}": ${mismatch}`,
        );
      }
      if (loaded.some((b) => b.id === manifest.id)) {
        throw new Error(
          `headless host: ${manifest.id} is already loaded — dispose it first`,
        );
      }
      // The first bundle retires the neutral driver host.
      if (loaded.length === 0) disposeHostFacades();
      // A host bound to the bundle's manifest, so the namespace rule and
      // the `x-paged:<id>` metadata key derive from the real id. The bundle
      // is the capability subject — enforce its declarations (default), so
      // conformance catches an undeclared-use bundle.
      const built = buildHost(manifest, options.capabilityMode ?? "enforce");
      let handle: { dispose(): void };
      try {
        handle = bundle.activate(built.host);
      } catch (err) {
        built.dispose();
        if (loaded.length === 0) rearmNeutral();
        throw err;
      }
      const entry = {
        id: manifest.id,
        host: built.host,
        dispose() {
          const i = loaded.indexOf(entry);
          if (i < 0) return;
          loaded.splice(i, 1);
          try {
            handle.dispose();
          } finally {
            built.dispose();
            if (loaded.length === 0) rearmNeutral();
            else currentHost = loaded[loaded.length - 1]!.host;
          }
        },
      };
      loaded.push(entry);
      currentHost = built.host;
      return { dispose: () => entry.dispose() };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        if (loaded.length > 0) {
          for (const b of [...loaded].reverse()) b.dispose();
        }
        disposeHostFacades();
      } finally {
        // Contribution log emptied structurally by facade teardown; free
        // the wasm so the handle is honestly released.
        contributions.length = 0;
        lastPreview = null;
        if (!options.objects) objects.core?.dispose();
        worker.free();
      }
    },
  };

  return headless;
}

// ------------------------------------------------- the two-way check

/** The manifest categories the two-way check compares. Each is a
 *  `contributes.*` list (or, for `keybindings`, the
 *  `capabilities.keybindings` flag) against what activation registered
 *  through the matching `host.contribute.*` door. `partTypes` is not one:
 *  it declares what the bundle persists, and no door registers it. */
export type ContributionCategory =
  | "tools"
  | "panels"
  | "commands"
  | "keybindings"
  | "editContexts"
  | "objectTypes"
  | "importers"
  | "exporters"
  | "presentations"
  | "views"
  | "objectModelKinds"
  | "objectModelCommands";

export const CONTRIBUTION_CATEGORIES: readonly ContributionCategory[] = [
  "tools",
  "panels",
  "commands",
  "keybindings",
  "editContexts",
  "objectTypes",
  "importers",
  "exporters",
  "presentations",
  "views",
  "objectModelKinds",
  "objectModelCommands",
];

/** One category's drift, ids sorted. */
export interface CategoryDrift {
  /** The manifest declares it; the bundle never registered it. */
  declaredNotRegistered: string[];
  /** The bundle registered it; the manifest does not declare it. Under
   *  the default `'enforce'` mode the host adapter refuses these at
   *  registration, so the check activates in `'warn'` to see them all. */
  registeredNotDeclared: string[];
}

/** A declared id the check excuses, and why. For a registration the check
 *  cannot drive (it waits on something no headless host can produce).
 *  `reason` is required: an allowance that cannot say why is a blanket
 *  ignore. */
export interface ManifestAllowance {
  category: ContributionCategory;
  id: string;
  /** Which direction it excuses. Default `"declaredNotRegistered"`. */
  direction?: keyof CategoryDrift;
  reason: string;
}

export interface ManifestConformanceOptions extends HarnessOptions {
  /** Runs after activation and before the comparison: drive the trigger a
   *  lazy registration waits on (load a document, enter an edit context
   *  through `h.enterEditContext`, invoke a command, …). A trigger that
   *  is a host capability is driven through the harness options instead
   *  (e.g. `pages` makes `supports("viewport.pages@1")` true). */
  drive?: (h: HeadlessHost, host: BundleHost) => void | Promise<void>;
  /** Declared ids excused from the comparison, each with its reason.
   *  Allowances that match no drift come back in `unusedAllowances`. */
  allow?: readonly ManifestAllowance[];
  /** Activate on this headless host instead of booting one (the check
   *  then leaves it running). Its contribution log may already hold other
   *  bundles' entries; only the ones this activation adds are compared. */
  host?: HeadlessHost;
}

export interface ManifestConformanceReport {
  /** The bundle's manifest id. */
  bundle: string;
  categories: Record<ContributionCategory, CategoryDrift>;
  /** The allowances that excused a drift entry. */
  excused: ManifestAllowance[];
  /** Allowances that matched nothing — a gap that closed, or a typo. */
  unusedAllowances: ManifestAllowance[];
  /** What the host adapter logged while the bundle activated in `'warn'`
   *  mode (each one is a refusal under `'enforce'`). Empty when the caller
   *  passed its own `console`, which then receives them. */
  warnings: string[];
  /** Every category empty after the allowances, and no unused allowance. */
  ok: boolean;
}

/** What a bundle registered, per category, as the check reads it back. */
export type RegisteredContributions = Record<
  ContributionCategory,
  readonly string[]
>;

/** A `panels[]` entry that is a `*.panel.json` path is a design prototype
 *  the host does not interpret (see `PluginContributions.panels`), not an
 *  id the bundle promises to register. */
const isPanelPrototype = (entry: string): boolean =>
  entry.endsWith(".panel.json");

/**
 * The comparison itself, pure: the manifest's declarations against what
 * was registered. `checkManifestConformance` feeds it from a real
 * activation; it is exported so a host with its own recording can reuse
 * it.
 */
export function diffManifestContributions(
  manifest: PluginManifest,
  registered: RegisteredContributions,
  allow: readonly ManifestAllowance[] = [],
): Omit<ManifestConformanceReport, "bundle" | "warnings"> {
  const c = manifest.contributes ?? {};
  const declared: Record<ContributionCategory, readonly string[]> = {
    tools: c.tools ?? [],
    panels: (c.panels ?? []).filter((p) => !isPanelPrototype(p)),
    commands: c.commands ?? [],
    // A flag, not a list: declared means "this bundle registers keybindings".
    keybindings:
      manifest.capabilities?.keybindings === true
        ? ["capabilities.keybindings"]
        : [],
    editContexts: (c.editContexts ?? []).map((e) => e.type),
    objectTypes: (c.objectTypes ?? []).map((e) => e.type),
    importers: c.importers ?? [],
    exporters: c.exporters ?? [],
    presentations: c.presentations ?? [],
    views: c.views ?? [],
    objectModelKinds: (c.objectModel?.kinds ?? []).map((k) => k.kind),
    objectModelCommands: (c.objectModel?.commands ?? []).map((k) => k.id),
  };
  for (const a of allow) {
    if (!a.reason || a.reason.trim() === "") {
      throw new Error(
        `checkManifestConformance: the allowance for ${a.category} "${a.id}" has no reason`,
      );
    }
  }
  const used = new Set<ManifestAllowance>();
  const excused: ManifestAllowance[] = [];
  const excuse = (
    category: ContributionCategory,
    direction: keyof CategoryDrift,
    id: string,
  ): boolean => {
    const a = allow.find(
      (x) =>
        x.category === category &&
        x.id === id &&
        (x.direction ?? "declaredNotRegistered") === direction,
    );
    if (!a) return false;
    if (!used.has(a)) excused.push(a);
    used.add(a);
    return true;
  };
  const categories = {} as Record<ContributionCategory, CategoryDrift>;
  for (const cat of CONTRIBUTION_CATEGORIES) {
    const d = new Set(declared[cat]);
    let r = new Set(registered[cat]);
    // Keybindings carry no id to list: one registration satisfies the
    // flag; without the flag, each registration is reported by itself.
    if (cat === "keybindings" && d.size > 0 && r.size > 0) {
      r = new Set(d);
    }
    categories[cat] = {
      declaredNotRegistered: [...d]
        .filter((id) => !r.has(id) && !excuse(cat, "declaredNotRegistered", id))
        .sort(),
      registeredNotDeclared: [...r]
        .filter((id) => !d.has(id) && !excuse(cat, "registeredNotDeclared", id))
        .sort(),
    };
  }
  const unusedAllowances = allow.filter((a) => !used.has(a));
  const ok =
    unusedAllowances.length === 0 &&
    CONTRIBUTION_CATEGORIES.every(
      (cat) =>
        categories[cat].declaredNotRegistered.length === 0 &&
        categories[cat].registeredNotDeclared.length === 0,
    );
  return { categories, excused, unusedAllowances, ok };
}

/**
 * The TWO-WAY manifest ↔ registration check. The host adapter already
 * refuses a registration the manifest does not declare; nothing caught a
 * manifest promising a tool (or panel, command, importer, object kind, …)
 * that the bundle never registers. This activates `bundle` against a
 * recording headless host, plays `options.drive`, lets one macrotask run
 * (a registration queued behind a resolved promise or a zero timeout is
 * seen), and compares what was registered with what the manifest
 * declares, per category.
 *
 * The bundle activates in `'warn'` mode unless `capabilityMode` says
 * otherwise, so an undeclared registration is reported instead of
 * aborting activation at the first one.
 *
 * Runner-agnostic: it returns the report; asserting on it (`ok`, or the
 * per-category lists) is the caller's.
 */
export async function checkManifestConformance(
  bundle: PagedBundle,
  options: ManifestConformanceOptions = {},
): Promise<ManifestConformanceReport> {
  const { drive, allow = [], host: given, ...harnessOptions } = options;
  const warnings: string[] = [];
  const quiet: PluginLogger = {
    debug() {},
    info() {},
    warn(message: string) {
      warnings.push(message);
    },
    error(message: string, ...args: unknown[]) {
      console.error(message, ...args);
    },
  };
  const h =
    given ??
    (await createHeadlessHost({
      ...harnessOptions,
      console: harnessOptions.console ?? quiet,
      capabilityMode: harnessOptions.capabilityMode ?? "warn",
    }));
  const before = new Set(h.contributions);
  let loaded: Disposable | null = null;
  try {
    loaded = h.loadBundle(bundle);
    if (drive) await drive(h, h.host);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    const mine = h.contributions.filter((e) => !before.has(e));
    const ids = (...kinds: RecordedContribution["kind"][]): string[] => [
      ...new Set(mine.filter((e) => kinds.includes(e.kind)).map((e) => e.id)),
    ];
    const id = bundle.manifest.id;
    const prefix = `plugin:${id}/`;
    const kinds = (await h.objects.kinds())
      .filter((k) => k.owner === id)
      .map((k) =>
        k.kind.startsWith(prefix) ? k.kind.slice(prefix.length) : k.kind,
      );
    const commands = (await h.objects.commands())
      .filter((k) => k.owner === id)
      .map((k) => k.id);
    const registered: RegisteredContributions = {
      tools: ids("tool"),
      // A schema panel registers both a synthesized React panel and its
      // schema; one id either way.
      panels: ids("panel", "schemaPanel"),
      commands: ids("command"),
      keybindings: mine
        .filter((e) => e.kind === "keybinding")
        .map(
          (e) =>
            `${(e.value as KeybindingContribution).key} → ${(e.value as KeybindingContribution).command}`,
        ),
      editContexts: ids("editContext"),
      objectTypes: ids("objectType"),
      importers: ids("importer"),
      exporters: ids("exporter"),
      presentations: ids("presentation"),
      views: ids("view"),
      objectModelKinds: [...new Set(kinds)],
      objectModelCommands: [...new Set(commands)],
    };
    return {
      bundle: id,
      ...diffManifestContributions(bundle.manifest, registered, allow),
      warnings,
    };
  } finally {
    loaded?.dispose();
    if (!given) h.dispose();
  }
}

// ------------------------------------------- presentations and views

/** Extensions ADR 345 — the harness presenter: the registry's recording
 *  plus the presentation state, no surface. */
function recordingPresenter(registry: {
  register(c: PresentationContribution): Disposable;
}): PresentationRegistry {
  const ids = new Set<string>();
  let current: PresentationState | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  return {
    secondary: true,
    register(c) {
      ids.add(c.id);
      const d = registry.register(c);
      return {
        dispose() {
          ids.delete(c.id);
          if (current?.id === c.id) {
            current = null;
            emit();
          }
          d.dispose();
        },
      };
    },
    async present(request) {
      if (!ids.has(request.id))
        return { presented: false, reason: "unknown presentation" };
      current = {
        id: request.id,
        target: request.target,
        options: request.options ?? {},
      };
      emit();
      return { presented: true, target: request.target };
    },
    async exit() {
      if (!current) return;
      current = null;
      emit();
    },
    current: () => current,
    onChange(handler) {
      listeners.add(handler);
      return { dispose: () => void listeners.delete(handler) };
    },
  };
}

/** Extensions ADR 345 (C5) — the harness view registry. */
/**
 * Extensions ADR 349 (C6) — the sub-context registry as the editor keeps
 * it, without the chrome: providers per edit context in registration
 * order, and the one sub-context shown.
 */
function createHeadlessSubContexts(): SubContextRegistry {
  const providers: Array<{
    pluginId: string;
    c: SubContextProviderContribution;
  }> = [];
  let shown: SubContextState | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  const enter = (pluginId: string, spec: SubContextSpec): boolean => {
    shown = { ...spec, pluginId };
    emit();
    return true;
  };
  return {
    register(pluginId, c) {
      const entry = { pluginId, c };
      providers.push(entry);
      return {
        dispose() {
          const i = providers.indexOf(entry);
          if (i >= 0) providers.splice(i, 1);
        },
      };
    },
    async resolve(hit: SubContextHit) {
      for (const p of providers.filter(
        (e) => e.c.editContext === hit.editContext,
      )) {
        const spec = await p.c.resolve({ ...hit });
        if (spec) {
          enter(p.pluginId, spec);
          return shown;
        }
      }
      return null;
    },
    enter,
    exit(pluginId) {
      if (!shown || (pluginId !== undefined && shown.pluginId !== pluginId))
        return false;
      shown = null;
      emit();
      return true;
    },
    current: () => shown,
    onChange(handler) {
      listeners.add(handler);
      return { dispose: () => void listeners.delete(handler) };
    },
  };
}

function recordingViews(registry: {
  register(c: ViewContribution): Disposable;
}): ViewRegistry {
  const ids = new Set<string>();
  let active: string | null = null;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  return {
    register(c) {
      ids.add(c.id);
      const d = registry.register(c);
      return {
        dispose() {
          ids.delete(c.id);
          if (active === c.id) {
            active = null;
            emit();
          }
          d.dispose();
        },
      };
    },
    show(id) {
      if (id !== null && !ids.has(id)) return false;
      if (active === id) return false;
      active = id;
      emit();
      return true;
    },
    active: () => active,
    onChange(handler) {
      listeners.add(handler);
      return { dispose: () => void listeners.delete(handler) };
    },
  };
}
