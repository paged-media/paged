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

import { escapeArbiterOf } from "../interaction/escape-arbiter";
import { isEnabled } from "../registries/types";
import { createFeatureStore, type FeatureStore } from "./features";
import { editorRootOf, ownsEvent } from "./editor-root";
import { applicationOf, keepsKindFiles } from "./documents/document-kind";
import { useEditorScope, useOwnEditorScope } from "./editor-scope";
import { useRegistriesPerDocument } from "./documents/registry-state";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";

import {
  createCommandRegistry,
  createEditContextRegistry,
  createDocumentKindRegistry,
  createExporterRegistry,
  createFrameSurfaceRegistry,
  createPresentationRegistry,
  createViewRegistry,
  createSubContextRegistry,
  createControlBarGroupRegistry,
  createControlGroupRegistry,
  createControlRegistry,
  createDocumentContextStore,
  createStatusItemRegistry,
  createMarginBandRegistry,
  createImporterRegistry,
  createKeybindingRegistry,
  keybindingEscapeHandler,
  createMenuRegistry,
  createObjectTypeRegistry,
  createOverlayRegistry,
  createModeRegistry,
  createPanelRegistry,
  createToolRegistry,
  createSearchProviderRegistry,
  type CommandRegistry,
  type EditContextRegistry,
  type DocumentKindRegistry,
  type ExporterRegistry,
  type FrameSurfaceRegistry,
  type PresentationRegistry,
  type ViewRegistry,
  type SubContextRegistry,
  type ControlBarGroupRegistry,
  type ControlGroupRegistry,
  type ControlRegistry,
  type DocumentContextStore,
  type StatusItemRegistry,
  type MarginBandRegistry,
  type ImporterRegistry,
  type KeybindingRegistry,
  type MenuRegistry,
  type ModeRegistry,
  type ObjectTypeRegistry,
  type OverlayRegistry,
  type PanelRegistry,
  type ToolRegistry,
  type SearchProviderRegistry,
} from "../registries";

/**
 * The shell registries. Lifetime is the shell's: created at mount,
 * kept across renders so dispose handles registered by panels /
 * overlays stay valid as React re-renders.
 */
export interface ShellRegistries {
  /** What the editor offers (docs/composable-editor.md §6): the feature
   *  gate every surface consults. Not security; see state/features.ts. */
  features: FeatureStore;
  panels: PanelRegistry;
  modes: ModeRegistry;
  commands: CommandRegistry;
  keybindings: KeybindingRegistry;
  menus: MenuRegistry;
  overlays: OverlayRegistry;
  tools: ToolRegistry;
  /** W3.2 — edit contexts (B-02): the registration door for a plugin's
   *  double-click-entered scoped editing modes. */
  editContexts: EditContextRegistry;
  /** W3.2 — object types (W-03): plugin-defined objects (a webFrame)
   *  whose double-click routes to an edit context. */
  objectTypes: ObjectTypeRegistry;
  /** K-2 / S-06 — document importers (file → plugin). The open +
   *  drag-drop flow consults this by extension before the default IDML
   *  load. */
  importers: ImporterRegistry;
  /** K-2 / S-06 — document exporters (plugin → file). The export panel
   *  lists these and pulls bytes on save. */
  exporters: ExporterRegistry;
  /** The modules' own documents (editor ADR 1266): an application's
   *  profile names the one it opens and saves. */
  documentKinds: DocumentKindRegistry;
  /** Frame surfaces (extensions ADR 334): a bundle's live editing surface
   *  for one of its edit contexts, mounted over the active frame. */
  frameSurfaces: FrameSurfaceRegistry;
  /** Control-bar groups (extensions ADR 348, editor ADR 298): a bundle's
   *  segment of the control bar while its edit context is active. */
  controlBarGroups: ControlBarGroupRegistry;
  /** The control bar's controls and their groups (extensions ADR 348
   *  amendment 2, editor ADR 1254): what the bar allocates, Customize
   *  pins and search finds. */
  controls: ControlRegistry;
  controlGroups: ControlGroupRegistry;
  /** Status-bar items (extensions ADR 348, editor ADR 298). */
  statusItems: StatusItemRegistry;
  /** Markup margin bands (extensions ADR 349 amendment 1, editor ADR
   *  300): balloons beside the pages while a bundle's context is active. */
  marginBands: MarginBandRegistry;
  /** The document context (extensions ADR 348): the plugin content type
   *  the open document is. Dropped when a document loads. */
  documentContext: DocumentContextStore;
  /** Presentations (extensions ADR 345, editor ADRs 304/305): a bundle's
   *  full-screen surfaces and the host's presenter. */
  presentations: PresentationRegistry;
  /** Module views (extensions ADR 345, editor ADR 306): a bundle's work
   *  surface shown in place of the canvas. */
  views: ViewRegistry;
  /** Sub-contexts (extensions ADR 349, editor ADR 301): a header, footer
   *  or note edited in place on a page. */
  subContexts: SubContextRegistry;
  /** Search providers (Direct Layout MN-2, editor ADR 1248): what the
   *  command palette finds besides commands, and the words commands are
   *  also found by. The editor's own surface, not the extension
   *  contract. */
  searchProviders: SearchProviderRegistry;
}

const Context = createContext<ShellRegistries | null>(null);

/**
 * The shell's registry set, outside React: what `RegistriesProvider`
 * mounts, and what a headless editor (the editor's `tests/headless`
 * harness) builds without a DOM. `getEditor` is the command registry's
 * handler argument and the keybinding registry's `when` state.
 */
export function createShellRegistries(
  getEditor: () => unknown,
  options: {
    /** Whether a key event is this editor's (its root's); absent, every
     *  key on the page (a headless editor, a test). */
    ownsKey?: (event: KeyboardEvent) => boolean;
    /** `false`: the keybindings do not listen on the window until
     *  `keybindings.attach()`, so building the set has no side effect
     *  (`RegistriesProvider` builds it in a state initializer and attaches
     *  from its mount effect). Absent: they listen from the start. */
    listen?: boolean;
    /** The document kind whose files this editor keeps (editor ADR 1266);
     *  absent: Paged documents. */
    documentKind?: () => string | null;
  } = {},
): ShellRegistries {
  const panels = createPanelRegistry();
  const features = createFeatureStore(
    getEditor,
    (id, getState) =>
      !id.startsWith("panel:") ||
      isEnabled(panels.get(id.slice(6))?.when, getState),
  );
  const commands = createCommandRegistry(getEditor, features);
  // Pass `getEditor` as the keybinding state thunk too, so `when`
  // predicates (e.g. the tool-shortcut text-suppression guard) read
  // the live editor handle.
  const keybindings = createKeybindingRegistry(
    commands,
    getEditor,
    features,
    options.ownsKey,
    { listen: options.listen },
  );
  // Tools are supplied by the app via `<PagedShell tools={...}>` and
  // registered in ShellChrome (mirrors panels/overlays), so the rail
  // contains zero hardcoded entries. Bundles add more via
  // `useRegistries().tools.register(...)`.
  const tools = createToolRegistry();
  return {
    features,
    panels,
    modes: createModeRegistry(),
    commands,
    keybindings,
    menus: createMenuRegistry(),
    overlays: createOverlayRegistry(),
    tools,
    editContexts: createEditContextRegistry(),
    objectTypes: createObjectTypeRegistry(),
    importers: createImporterRegistry(),
    exporters: createExporterRegistry(),
    documentKinds: createDocumentKindRegistry(options.documentKind),
    frameSurfaces: createFrameSurfaceRegistry(),
    presentations: createPresentationRegistry(),
    views: createViewRegistry(),
    subContexts: createSubContextRegistry(),
    controlBarGroups: createControlBarGroupRegistry(),
    controls: createControlRegistry(),
    controlGroups: createControlGroupRegistry(),
    statusItems: createStatusItemRegistry(),
    marginBands: createMarginBandRegistry(),
    documentContext: createDocumentContextStore(),
    searchProviders: createSearchProviderRegistry(),
  };
}

/**
 * Mounts the four registry instances at the shell root. The command
 * registry needs a `getEditor` thunk so its `invoke` can pass the
 * current `PagedEditor` into handlers; the caller (typically the
 * PagedEditor provider) supplies it.
 */
export function RegistriesProvider({
  getEditor,
  children,
}: PropsWithChildren<{ getEditor: () => unknown }>) {
  const scope = useEditorScope();
  // One registry set for the provider's life: the identity consumers and
  // the dispose handles registered by panels and overlays rely on. React
  // may call the initializer twice (Strict Mode) and keep one result, so
  // building the set has no side effect: the keybindings listen from the
  // mount effect below, not from creation.
  const [registries] = useState(() =>
    createShellRegistries(getEditor, {
      // The keybindings answer the keys of this editor's root only.
      ownsKey: (event) => ownsEvent(editorRootOf(scope), event),
      documentKind: () =>
        keepsKindFiles(scope)
          ? (applicationOf(scope)?.documentKind ?? null)
          : null,
      listen: false,
    }),
  );

  // Keydown listener lifecycle — symmetric attach/detach so
  // StrictMode's mount→unmount→mount cycle re-installs the listener
  // (the registry instance survives in the state; only the listener
  // is torn down at unmount).
  useEffect(() => {
    const keybindings = registries.keybindings;
    keybindings.attach();
    return () => {
      keybindings.detach();
    };
  }, [registries]);

  useRegistriesPerDocument(useOwnEditorScope(), registries);

  // A guarded binding on Escape (a module's transient mode: the Format
  // Painter's loaded brush) answers through this editor's Escape arbiter,
  // in its tier, rather than after it (editor ADR 1207, amendment
  // 2026-11-15).
  useEffect(
    () =>
      escapeArbiterOf(scope).register(
        keybindingEscapeHandler(registries.keybindings, registries.commands),
      ),
    [registries, scope],
  );

  return <Context.Provider value={registries}>{children}</Context.Provider>;
}

export function useRegistries(): ShellRegistries {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error("useRegistries called outside RegistriesProvider");
  }
  return ctx;
}

/** The registries, or null outside a RegistriesProvider (a controller
 *  mounted standalone in a unit test). */
export function useOptionalRegistries(): ShellRegistries | null {
  return useContext(Context);
}
