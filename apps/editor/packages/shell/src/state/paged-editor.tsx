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

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type PropsWithChildren,
} from "react";

import { useEditorScope, type EditorScope } from "./editor-scope";
import { useCanvasClient } from "./canvas-client-context";
import { useCamera, type ViewportSize } from "./camera-context";
import { useDocument } from "./document-context";
import { useSelection } from "./selection-context";
import { useTool } from "./tool-context";
import { useScreenMode } from "./screen-mode-context";
import { useOverlaySignals } from "./overlay-signals-context";
import { useContentSelection } from "./content-selection-context";
import { useToolSettings } from "./tool-settings-context";
import {
  useBindingProviderHost,
  type ShellBindingProviderHost,
} from "../catalog/binding-providers";
import { useRegistryView } from "./live";
import {
  useOptionalEditContextStack,
  type EditContextFrame,
} from "./edit-context-stack";
import {
  RegistriesProvider,
  useRegistries,
  type ShellRegistries,
} from "./registries-context";

import type {
  CanvasClient,
  Mutation,
  ProviderTileWire,
  ResourceTilesNeededWire,
  SceneLayer,
} from "@paged-media/client";

/**
 * Aggregate handle: the single argument every panel + command
 * handler receives. Each field is a slice the consumer can pull
 * by name without subscribing to the rest. Stable identity across
 * renders is NOT guaranteed — consumers should destructure and
 * pin sub-slices via context hooks for re-render isolation.
 */
/** v66 — one RGBA8 image for the binary scene-layer lane: `width*height*4`
 *  bytes drawn at `dest` (`[x, y, w, h]`, frame-content points). */
export interface SceneImageInput {
  rgba: Uint8Array;
  width: number;
  height: number;
  dest: [number, number, number, number];
}

/** v66 — one tile patched into that image, origin in IMAGE pixels. */
export interface SceneImageTileInput {
  x: number;
  y: number;
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface PagedEditor {
  /** The worker client. Stable for the shell's lifetime. */
  client: CanvasClient;

  /** Document state — handle, snapshots, resolution, loading. */
  document: ReturnType<typeof useDocument>;

  /** Viewport camera + size. */
  camera: ReturnType<typeof useCamera>;

  /** Visual element selection. */
  selection: ReturnType<typeof useSelection>;

  /** Active-tool stack (base + spring-load overrides). */
  tool: ReturnType<typeof useTool>;

  /** Screen mode (Normal / Preview / Bleed / Slug / Presentation). */
  screenMode: ReturnType<typeof useScreenMode>;

  /** Transient overlay signals (marquee, snap lines, tool preview).
   *  Gesture handlers publish their in-progress preview here. */
  overlaySignals: ReturnType<typeof useOverlaySignals>;

  /** Tool-scoped settings store (T8 — Polygon sides/star inset, …).
   *  App-state keyed by tool id, NOT document mutations. Gesture
   *  handlers read it to parameterise the op they commit. */
  toolSettings: ReturnType<typeof useToolSettings>;

  /** The shared binding-provider registry (ADR-023), or null when the
   *  host wired none. A host tool asks it what the active edit context
   *  takes (extensions ADR 1104: the Eyedropper's target). */
  bindingProviders?: ShellBindingProviderHost | null;

  /** Text caret + range. */
  contentSelection: ReturnType<typeof useContentSelection>;

  /**
   * S-13 (K-7) font measurement. Delegates to the worker's real shaper
   * via `client.measureText`, satisfying the optional
   * `Api.PagedEditor.text` member the plugin-sdk host calls from
   * `host.text.measureString` (replacing its estimate fallback). All
   * values in POINTS; `descender` negative per OpenType.
   */
  text: {
    measure(
      family: string,
      style: string | null,
      text: string,
      sizePt: number,
    ): Promise<{ advance: number; ascender: number; descender: number }>;
    /** D-27 — many strings, one face + size, ONE worker round-trip
     *  (`client.measureTexts`); backs `host.text.measureStrings`. */
    measureMany(
      family: string,
      style: string | null,
      texts: readonly string[],
      sizePt: number,
    ): Promise<Array<{ advance: number; ascender: number; descender: number }>>;
  };

  /**
   * C-1 — in-frame plugin scene layers. Routes to the worker's
   * `submitSceneLayer` / `clearSceneLayer` channel (protocol v39),
   * satisfying the optional `Api.PagedEditor.sceneLayers` member the
   * plugin-sdk host calls from `host.contribute.sceneLayer()`.
   */
  sceneLayers: {
    /** `caller` (C-34) — the plugin whose render this is, filled by the
     *  SDK adapter from the manifest id. Optional: omitting it records
     *  no owner and enforces nothing, which is the prior behaviour.
     *  Protocol 68 — resolves with the engine's `fontFallbacks` (the text
     *  faces that drew in the default font), which the plugin-sdk host
     *  hands back from `SceneLayerSurface.submit`; a wired channel is
     *  also what makes it advertise `rendering.sceneLayer.faces@1`. */
    submit(
      elementId: string,
      layer: SceneLayer,
      caller?: string,
    ): Promise<{ fontFallbacks: readonly string[] }>;
    clear(elementId: string): Promise<void>;
    /** v66 — the binary scene-image lane (`client.submitSceneImageBinary`):
     *  the frame's scene layer becomes one RGBA8 image, sent as bytes. With
     *  `transfer` the buffer moves to the worker. Satisfies the optional
     *  `Api.PagedEditor.sceneLayers.submitImage` the plugin-sdk host routes
     *  `contribute.sceneLayer().submitImage` to
     *  (`rendering.sceneLayer.binary@1`). */
    submitImage(
      elementId: string,
      image: SceneImageInput,
      caller?: string,
      transfer?: boolean,
    ): Promise<void>;
    /** v66 — patch tiles of that image in place
     *  (`client.submitSceneImageTilesBinary`); only the pages showing the
     *  frame repaint. */
    submitImageTiles(
      elementId: string,
      tiles: readonly SceneImageTileInput[],
      caller?: string,
      transfer?: boolean,
    ): Promise<void>;
  };

  /**
   * v66 — the `.paged` parts doors as bytes (FULL `paged/…` paths). The
   * plugin-sdk host prefers these over the JSON `writePagedPart` /
   * `readPagedPart` messages, and routes `host.parts.delete` here.
   */
  parts: {
    write(path: string, bytes: Uint8Array, caller?: string): Promise<void>;
    read(path: string): Promise<Uint8Array | null>;
    delete(path: string, caller?: string): Promise<boolean>;
  };

  /**
   * v66 — the binary commit lane (`client.mutateWithBytes`): apply
   * `mutation` (a `batch` included) after handing `bytes` to its first
   * `replaceImageBytes` whose `bytes` is `[]`. With `transfer` the buffer
   * moves to the worker. Resolves with the reply `client.mutate` does.
   * Satisfies the optional `Api.PagedEditor.mutateWithBytes` the
   * plugin-sdk host routes `host.document.mutateWithBytes` to
   * (`document.mutateBinary@1`).
   */
  mutateWithBytes(
    mutation: Mutation,
    bytes: Uint8Array,
    transfer?: boolean,
  ): ReturnType<CanvasClient["mutateWithBytes"]>;

  /**
   * Extensions ADR 1105 — the engine's decoder over bytes
   * (`client.decodeImageBinary`). Satisfies the optional
   * `Api.PagedEditor.decodeImage` the plugin-sdk host routes
   * `host.assets.decodeImage` to (`assets.decodeImage@1`).
   */
  decodeImage(
    bytes: Uint8Array,
    maxDim?: number,
  ): ReturnType<CanvasClient["decodeImageBinary"]>;

  /**
   * Engine ADR 1004 amendment — `mutateWithBytes` applied INTO the undo step
   * `appliedSeq` names (`client.amendWithBytes`). Satisfies the optional
   * `Api.PagedEditor.amendWithBytes` the plugin-sdk host routes
   * `host.document.mutateWithBytes(…, { amend })` to.
   */
  amendWithBytes(
    appliedSeq: number,
    mutation: Mutation,
    bytes: Uint8Array,
    transfer?: boolean,
  ): ReturnType<CanvasClient["amendWithBytes"]>;

  /**
   * C-6 (I-06) — the renderer RESOURCE-PROVIDER channel. Routes to the
   * worker's `claimImageResource` / `submitResourceTiles` /
   * `releaseImageResource` messages (the v44 wire) and surfaces the
   * worker's `resourceTilesNeeded` events, satisfying the optional
   * `Api.PagedEditor.images` member the plugin-sdk host calls from
   * `host.images.claimImageResource()`. The SDK adapter owns the
   * needed→source→submit plumbing; this is the thin channel over
   * CanvasClient.
   */
  images: {
    claim(claim: {
      imageId: string;
      levels: number;
      tileSize: number;
      baseWidth: number;
      baseHeight: number;
      revision: number;
    }): Promise<void>;
    release(imageId: string): Promise<void>;
    submitTiles(
      imageId: string,
      level: number,
      tiles: ProviderTileWire[],
      generation: number,
    ): Promise<void>;
    onResourceTilesNeeded(
      listener: (need: ResourceTilesNeededWire) => void,
    ): () => void;
  };

  /**
   * ADR 024 — WHAT THE USER IS CURRENTLY EDITING. `null` at the
   * document root; the top frame when inside a plugin content type.
   *
   * This exists because its absence was the root cause of a whole
   * class of defect. `PagedEditor` is the handle every command
   * handler, panel and `when` predicate receives, so without a member
   * here a predicate literally COULD NOT ASK "what am I inside?" — and
   * the consequence was not theoretical: the Object menu's arrange and
   * group commands read the host element selection, which inside a
   * context IS the frame you entered, and silently reordered or
   * grouped the host frame while the user believed they were editing
   * its contents.
   *
   * READ-ONLY BY DESIGN — the frame, never the stack's verbs. A
   * command may ask where it is; moving the user between contexts is
   * the shell's business, and handing out `pop`/`commit` here would
   * make every handler a potential navigation.
   *
   * `null` also when the shell mounts outside an
   * `EditContextStackProvider` (the standalone-panel case), which is
   * indistinguishable from "at the document root" and correctly so:
   * both mean no context owns the surface.
   */
  editContext: EditContextFrame | null;

  /**
   * Extensions ADR 348 — the DOCUMENT CONTEXT: the plugin content type
   * the open document is (a Word document opened as the whole document),
   * held by that plugin (`host.shell.setDocumentContext`), or null. The
   * scoped contributions (control-bar groups, keybindings, status items,
   * context menus) follow `editContext ?? documentContext`
   * (`activeScopeContext`); nothing else reads it. Dropped when a
   * document loads.
   */
  documentContext: string | null;

  /** The four shell registries. */
  registries: ShellRegistries;

  /** This editor's own stores (plan task E1): what a command handler
   *  reaches its editor's palette, dialogs and toggles through. */
  scope: EditorScope;
}

/**
 * Wraps the registries provider with a stable `getEditor` thunk so
 * the command registry can resolve the current editor at `invoke`
 * time without React re-renders causing handler bindings to drift.
 *
 * Must be mounted *inside* the five state-context providers (it
 * reads from them).
 */
export function PagedEditorProvider({ children }: PropsWithChildren) {
  // Thunk hands the registry a way to materialize `PagedEditor` on
  // demand — defined before the inner consumer so the registry can
  // be constructed in a `useRef` (which fires once per mount).
  const editorRef = useRef<PagedEditor | null>(null);
  const getEditor = () => {
    const editor = editorRef.current;
    if (!editor) {
      throw new Error("PagedEditor accessed before mount");
    }
    return editor;
  };

  return (
    <RegistriesProvider getEditor={getEditor}>
      <PagedEditorBinder editorRef={editorRef}>{children}</PagedEditorBinder>
    </RegistriesProvider>
  );
}

/**
 * Inner component that has access to every context (registries +
 * the five state contexts) and assembles the `PagedEditor`. It
 * writes the assembled handle into `editorRef` so the registry's
 * `getEditor` thunk can read the current value.
 */
function PagedEditorBinder({
  editorRef,
  children,
}: PropsWithChildren<{
  editorRef: React.MutableRefObject<PagedEditor | null>;
}>) {
  const client = useCanvasClient();
  const document = useDocument();
  const camera = useCamera();
  const selection = useSelection();
  const tool = useTool();
  const screenMode = useScreenMode();
  const overlaySignals = useOverlaySignals();
  const contentSelection = useContentSelection();
  const toolSettings = useToolSettings();
  const bindingProviders = useBindingProviderHost();
  const registries = useRegistries();
  const scope = useEditorScope();
  // OPTIONAL on purpose: this binder can mount outside the stack
  // provider (standalone panels, tests), and "no provider" and "no
  // context active" are the same fact to every consumer.
  const editContextStack = useOptionalEditContextStack();
  const editContext = editContextStack?.active ?? null;
  const documentContext =
    useRegistryView(registries.documentContext).get()?.type ?? null;
  // A loaded document is a new document: whatever content type the last
  // one was, this one is not it until its plugin says so again.
  useEffect(() => {
    const store = registries.documentContext;
    return client.subscribe((msg) => {
      if ((msg as { kind?: string }).kind === "documentLoaded") store.clear();
    });
  }, [client, registries]);

  // eslint-disable-next-line no-restricted-syntax -- the component is not compiled yet (compiler-coverage.json) (ADR 229)
  const editor = useMemo<PagedEditor>(
    () => ({
      client,
      document,
      camera,
      selection,
      tool,
      screenMode,
      overlaySignals,
      contentSelection,
      toolSettings,
      bindingProviders,
      text: {
        measure: (family, style, str, sizePt) =>
          client.measureText(family, style, str, sizePt),
        measureMany: (family, style, texts, sizePt) =>
          client.measureTexts(family, style, texts, sizePt),
      },
      sceneLayers: {
        submit: (elementId, layer, caller) =>
          client.submitSceneLayer(elementId, layer, caller),
        clear: (elementId) => client.clearSceneLayer(elementId),
        submitImage: async (elementId, image, caller, transfer) => {
          await client.submitSceneImageBinary(
            elementId,
            image,
            caller,
            transfer,
          );
        },
        submitImageTiles: async (elementId, tiles, caller, transfer) => {
          await client.submitSceneImageTilesBinary(
            elementId,
            tiles,
            caller,
            transfer,
          );
        },
      },
      parts: {
        write: (path, bytes, caller) =>
          client.writePagedPartBinary(path, bytes, caller),
        read: (path) => client.readPagedPartBinary(path),
        delete: (path, caller) => client.deletePagedPart(path, caller),
      },
      decodeImage: (bytes, maxDim) => client.decodeImageBinary(bytes, maxDim),
      mutateWithBytes: (mutation, bytes, transfer) =>
        client.mutateWithBytes(mutation, bytes, transfer),
      amendWithBytes: (appliedSeq, mutation, bytes, transfer) =>
        client.amendWithBytes(appliedSeq, mutation, bytes, transfer),
      images: {
        claim: (claim) => client.claimImageResource(claim),
        release: (imageId) => client.releaseImageResource(imageId),
        submitTiles: (imageId, level, tiles, generation) =>
          client.submitResourceTiles(imageId, level, tiles, generation),
        onResourceTilesNeeded: (listener) =>
          client.onResourceTilesNeeded(listener),
      },
      editContext,
      documentContext,
      registries,
      scope,
    }),
    [
      scope,
      client,
      document,
      camera,
      selection,
      tool,
      screenMode,
      overlaySignals,
      contentSelection,
      toolSettings,
      bindingProviders,
      editContext,
      documentContext,
      registries,
    ],
  );
  // Written during render on purpose, before the children render: they
  // (the command registry's applicability checks in the menus, the palette
  // and the tool rail, through `getEditor()`) may read the handle while
  // they render, and a write after the commit would hand them the previous
  // one. It keeps this binder uncompiled (ADR 229).
  editorRef.current = editor;

  return (
    <EditorContextProvider editor={editor}>{children}</EditorContextProvider>
  );
}

// React-context surface for the editor handle. Distinct from the
// editorRef the command registry uses — components consume via the
// `usePaged` hook; the ref exists for non-React consumers
// (registry invoke handlers that fire outside React's lifecycle).
const EditorContext = createContext<PagedEditor | null>(null);

function EditorContextProvider({
  editor,
  children,
}: PropsWithChildren<{ editor: PagedEditor }>) {
  return (
    <EditorContext.Provider value={editor}>{children}</EditorContext.Provider>
  );
}

/**
 * Composite hook returning the aggregate editor handle. Panels
 * that only need a single slice should prefer the focused hook
 * (`useDocument`, `useCamera`, …) for finer re-render control.
 */
export function usePaged(): PagedEditor {
  const ctx = useContext(EditorContext);
  if (!ctx) {
    throw new Error("usePaged called outside PagedEditorProvider");
  }
  return ctx;
}

/**
 * The editor handle the components below see, with its `selection` taken
 * from the selection context where this renders when `pinned`: below
 * `SelectionPinned`, a panel that reads `paged.selection` sees the same
 * objects its bindings do. Unpinned, the handle passes through unchanged.
 * Commands keep the editor's own handle.
 */
export function PagedEditorSelection({
  pinned,
  children,
}: PropsWithChildren<{ pinned: boolean }>) {
  const paged = useContext(EditorContext);
  const selection = useSelection();
  const value = paged && pinned ? { ...paged, selection } : paged;
  return (
    <EditorContext.Provider value={value}>{children}</EditorContext.Provider>
  );
}

/** Same as `usePaged` but returns `null` outside the provider. */
export function useOptionalPaged(): PagedEditor | null {
  return useContext(EditorContext);
}

export type { ViewportSize };
