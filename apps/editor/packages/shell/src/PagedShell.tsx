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

// The shell root. Composes every provider, registers the supplied
// panels + the built-in file-open command, hosts the chrome
// (header, warnings, command palette), and mounts the fixed cockpit
// layout as the main work area.
//
// Apps render `<PagedShell client={...} panels={...}>{integration}</PagedShell>`
// where `integration` is a (renderless) component that uses the
// editor hooks to install canvas-app-specific keyboard / camera /
// text-editing behavior. Keeping that outside PagedShell preserves
// the shell's app-agnostic surface — the canvas-specific hooks
// import from `apps/canvas/src/ui/` without dragging shell into
// canvas internals.

import { t, useStrings } from "@paged-media/strings";
import {
  MODIFIER_HINTS_COMMAND,
  modifierHintsAlways,
  setModifierHintsAlways,
} from "./overlays/modifier-hints";
import { MODIFIER_HINTS } from "./chrome/messages";
import { COMMANDS, FEEDBACK_ACTIONS, LOAD } from "./state/messages";
import {
  debugHandlesEnabled,
  debugHandlesOf,
  setDebugHandle,
} from "./state/debug-handles";
import { EditorRoot } from "./state/editor-root";
import {
  createEditorScope,
  EditorScopeProvider,
  scopeOf,
  useEditorScope,
  type EditorScope,
} from "./state/editor-scope";
import { EditorDocumentUnitProvider } from "./state/document-unit";
import React, {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type PropsWithChildren,
  type ReactNode,
} from "react";

import type { CanvasClient } from "@paged-media/client";
import { supportsSharedArrayBuffer } from "@paged-media/client";
// ADR 025 — the journal ring. Lives in `client` (React-free) precisely so
// both this package and the canvas app reach the SAME buffer.
import { journal, errorIdent, identOf } from "@paged-media/client";
import type { WorkerToMain } from "@paged-media/client";

import {
  CanvasClientProvider,
  useCanvasClient,
} from "./state/canvas-client-context";
import { CameraProvider } from "./state/camera-context";
import { InteractionProvider } from "./interaction/interaction-provider";
import { EngineFailureNotice } from "./chrome/EngineFailureNotice";
import {
  ContentSelectionProvider,
  useContentSelection,
} from "./state/content-selection-context";
import { useDocumentMeta } from "./catalog/use-collection";
import {
  setOpenFileHandle,
  type WritableFileHandle,
} from "./state/open-file-handle";
import { attachFileSource } from "./state/document-source";
import { DocumentProvider, useDocument } from "./state/document-context";
import { usePageThumbnails } from "./state/page-thumbnails";
import {
  InstrumentationProvider,
  useInstrumentation,
} from "./state/instrumentation-context";
import { OverlaySignalsProvider } from "./state/overlay-signals-context";
import { GuideDragProvider } from "./state/guide-drag-context";
import { ThreadingProvider } from "./state/threading-context";
import { TableSelectionProvider } from "./state/table-selection-context";
import { SelectionProvider, useSelection } from "./state/selection-context";
import { ToolProvider, useOptionalTool } from "./state/tool-context";
import { ScreenModeProvider } from "./state/screen-mode-context";
import { ThemeProvider, useTheme } from "./state/theme-context";
import { useOptionalPaged } from "./state/paged-editor";
import { Header } from "./chrome/Header";
import { ContextToolbar } from "./chrome/ContextToolbar";
import { EditContextBreadcrumb } from "./chrome/EditContextBreadcrumb";
import { ModeSwitcher } from "./chrome/ModeSwitcher";
import { PanelRail, type PanelRailItem } from "./chrome/PanelRail";
import {
  WorkflowModeProvider,
  useWorkflowMode,
  type WorkflowMode,
} from "./state/workflow-mode-context";
import type { MenuItemContribution } from "./registries/menu";
import type { ModeContribution } from "./registries/mode";
import { ToolSettingsProvider } from "./state/tool-settings-context";
import { FormattingAffectsProvider } from "./state/formatting-affects-context";
import {
  EditContextStackProvider,
  useOptionalEditContextStack,
} from "./state/edit-context-stack";
import { EditContextController } from "./state/edit-context-controller";
import { SubContextController } from "./state/sub-context-controller";
import {
  BindingProviderProvider,
  type ShellBindingProviderHost,
} from "./catalog/binding-providers";
import { ObjectModelProvider, useObjectModel } from "./catalog/object-model";
import type { ShellObjectModelHost } from "./catalog/object-model-types";
import { PagedEditorProvider } from "./state/paged-editor";
import { useRegistries } from "./state/registries-context";
import { ActionsProvider } from "./actions/actions-context";
import { CommandPalette } from "./chrome/CommandPalette";
import { openAssistant } from "./ai/assistant-session";
import { DemoOverlay, DemoSpotlight } from "./demo/overlay";
import { runDemoScriptWithHandle } from "./demo/runner";
import { ReplaceDocumentPrompt } from "./chrome/ReplaceDocumentPrompt";
import { SaveStateController } from "./state/save-state-controller";
import { pickerTypes, writesBackTo } from "./state/picker-types";
import { DropIntentOverlay } from "./overlays/drop-intent-overlay";
import type { DropIntent } from "./state/drop-intent";
import { RecoveryController } from "./state/recovery-controller";
import { RecoveryPrompt } from "./chrome/RecoveryPrompt";
import { useSaveState } from "./state/save-status";
import { DIALOG_NAMES, DialogErrorBoundary } from "./chrome/ContainedError";
import { ExportPdfDialog } from "./chrome/ExportPdfDialog";
import { setMutationReportSink } from "./state/mutate-reported";
import {
  NewDocumentDialog,
  notifyNewDocumentDialog,
} from "./chrome/NewDocumentDialog";
import { buildNewDocumentDialogCommand } from "./state/commands/new-document";
import { ToolRail } from "./chrome/ToolRail";
import { ScreenModeSelector } from "./chrome/ScreenModeSelector";
import { RailFillStroke } from "./chrome/FillStrokeCluster";
import { SoftProofToggle } from "./chrome/SoftProofToggle";
import { CockpitLayout } from "./cockpit/CockpitLayout";
import { useDensityCommands } from "./state/density";
import { useContrastCommands } from "./state/contrast";
import {
  useFocusWorkspace,
  useFocusWorkspaceCommand,
} from "./cockpit/focus-workspace";
import {
  useAdaptiveWorkspaceCommand,
  useRightDrawer,
  useWorkspaceClass,
} from "./cockpit/workspace-class";
import {
  CockpitStateProvider,
  useCockpitActions,
  useOptionalCockpitState,
} from "./cockpit/cockpit-state-context";
import {
  PAGED_FILE_OPEN_IDML,
  buildNewDocumentCommand,
  buildNewFromBriefCommand,
  mintBlankDocument,
  buildOpenIdmlCommand,
  dropFile,
  dropFileAs,
} from "./state/commands/file-commands";
import {
  buildExportAseCommand,
  buildImportAseCommand,
} from "./state/commands/library-commands";
import {
  buildExportPdfCommand,
  PAGED_FILE_EXPORT_PDF,
} from "./state/commands/export-commands";
import {
  PALETTE_TOGGLE_COMMAND,
  PALETTE_TOGGLE_KEYBINDING,
  PALETTE_TOGGLE_KEYBINDING_CTRL,
  PAGED_PALETTE_TOGGLE,
} from "./state/commands/built-in-commands";
import {
  buildToolbarContributions,
  contentSelectionInactive,
} from "./state/commands/tool-commands";
import { canvasHasPointerFocus } from "./focus/canvas-surface";
import {
  TAB_HIDES_PANELS_COMMAND,
  TOGGLE_CHROME_COMMAND,
  setTabHidesPanels,
  tabHidesPanels,
} from "./focus/tab-hides-panels";
import { installRegistryDerivedContributions } from "./state/commands/registry-derived";
import { useSpringLoadedTools } from "./tools/use-spring-loaded-tools";
import {
  useOperationFeedback,
  type OperationReport,
} from "./state/operation-feedback";
import { FeedbackToasts } from "./chrome/FeedbackToasts";
import type { PagedEditor } from "./state/paged-editor";
import type { OverlayContribution } from "./registries/overlay";
import {
  WINDOW_CATEGORIES,
  type PanelContribution,
  type PanelProps,
  type WindowCategory,
} from "./registries/panel";
import { panelBelongsHere } from "./registries/types";
import type { ToolContribution } from "./registries/tool";
import type { Disposable } from "./registries/types";
import { useFps } from "./hooks/useFps";
import { chooseFiles } from "./lib/file-chooser";
import type {
  CanvasFurniture,
  CompactLayout,
  RegionId,
  ResolvedRegion,
} from "./profile/types";
import { ActionsBar } from "./chrome/RegionItems";
import { useRegistryView } from "./state/live";
import type { FeatureId } from "./state/features";
import { SessionPolicyProvider } from "./state/session-role";
import { useCompactLayout } from "./state/compact";
import { ViewSettingsSync } from "./state/view-settings-sync";
import type { SessionPolicy } from "@paged-media/client";

const DEFAULT_SESSION: SessionPolicy = { role: "editor", overrides: [] };
import {
  ChromeRegionsProvider,
  chromeRegionsOf,
  useChromeRegions,
} from "./state/chrome-regions";

export interface PagedShellProps {
  client: CanvasClient;
  /** Panel contributions to register at shell startup. */
  panels: PanelContribution[];
  /** Overlay contributions to register at shell startup. Same
   *  pattern as `panels` — apps decide which overlays to mount,
   *  bundles add more via the registry. */
  overlays?: OverlayContribution[];
  /** Tool contributions to register at shell startup. The left
   *  ToolRail renders the ToolRegistry; same data-driven pattern as
   *  `panels` / `overlays`. */
  tools?: ToolContribution[];
  /** Optional extra chrome inserted into the header between the
   * menu bar and the file picker. Apps use this for shell-host-
   * specific controls (zoom indicator, color profile selector,
   * fps badge, …) that don't fit the panel-or-menu pattern. */
  headerExtras?: ReactNode;
  /** Notices shown in a strip under the header and the edit-context
   *  breadcrumb, above the work area (a document opened as what it is
   *  not edited as: the template notice, ADR 293). Each renders nothing
   *  when it has nothing to say. */
  notices?: ReactNode;
  /** Cockpit — workflow-mode contributions (Design / Content /
   * Prepress / Data layout / Review / Export). Same data-driven
   * pattern as `panels`; the ModeSwitcher renders the registry. */
  modes?: ModeContribution[];
  /** Cockpit — the right-edge panel launcher's entries. Each must
   * name a REGISTERED panel id. Empty/omitted hides the rail. */
  panelRail?: PanelRailItem[];
  /** Cockpit — the document viewport component (apps/canvas's
   * CanvasPanel). Required for the fixed cockpit layout: the canvas
   * is a SLOT, not a dockview panel. */
  canvasComponent?: ComponentType<PanelProps>;
  /** Solo mode — force the starting workflow mode and skip persistence.
   *
   *  An app registering exactly one mode must not inherit the mode a
   *  previous ordinary session left in localStorage: the cockpit reads
   *  `slots` off the ACTIVE mode, so an unregistered id renders no left
   *  panel and an empty right dock. */
  initialMode?: WorkflowMode;

  /** Solo mode — mint a blank document of this size ONCE at boot.
   *
   *  Without it a solo app opens on an empty canvas and EVERY plugin
   *  menu entry is greyed: the SDK synthesises
   *  `when: state => handle && pageCount > 0` for every
   *  `contribute.menu` entry, so paged.draw's 72 items are dead until a
   *  document exists. Nothing else auto-creates one — `File ▸ New` is
   *  the only caller.
   *
   *  Deliberately NOT routed through `File ▸ New`: that asks to discard
   *  first, which is a nonsense modal on a fresh app and, under
   *  Playwright (dialogs auto-dismiss when unhandled), a silent no-op
   *  that would leave the menus dead with no visible cause. */
  initialDocumentSizePt?: readonly [number, number];
  /** ADR 023 phase C — the app's ONE shared binding-provider registry
   *  (built with plugin-sdk's `createBindingProviderRegistry` and
   *  injected into every bundle host). Published to the panel tree so a
   *  HOST-owned panel can resolve its values through the ACTIVE plugin
   *  edit context, falling through to core. Omitted/null = every panel
   *  reads core, which is exactly right for a shell that loads no
   *  bundles. */
  bindingProviders?: ShellBindingProviderHost | null;
  /** ADR 323 — the app's ONE shared object registry (`host.objects`,
   *  built with plugin-sdk's `createObjectRegistry` and injected into
   *  every bundle host), plus the two app-side helpers a field needs.
   *  Published to the panel tree for `PropertyField` and to
   *  `__canvas.objects` for `editor.*` automation. Omitted/null = every
   *  schema-driven field renders disabled. */
  objectModel?: ShellObjectModelHost | null;
  /** The editor profile's regions (docs/composable-editor.md §5.2): a
   *  region that is null is not rendered and reserves no space. Omitted =
   *  every region, the editor as it always was. */
  regions?: Readonly<Record<RegionId, ResolvedRegion | null>>;
  /** The profile's canvas furniture: title bar, rulers, thumbnails. */
  canvasFurniture?: Partial<CanvasFurniture>;
  /** The profile's layout below the compact breakpoint (editor ADR 294).
   *  Omitted = a desktop editor at every width. */
  compactLayout?: CompactLayout | null;
  /** The profile's feature switches, set once when the shell mounts
   *  (docs/composable-editor.md §6). Later changes go through
   *  `useRegistries().features`. */
  features?: Readonly<Record<string, boolean>>;
  /** The session's role and overrides, handed to the engine (engine ADR
   *  1001). Omitted = an editor, the engine's default. */
  sessionPolicy?: SessionPolicy;
  /** The host keeps the role: a role change (Preview as filler, Author
   *  template) goes here and comes back as `sessionPolicy`. */
  onSessionRoleChange?: (role: SessionPolicy["role"]) => void;
  /** The editor's own stores (plan task E1). The host passes one when it
   *  reaches them from outside the tree; omitted, the shell makes its own. */
  scope?: EditorScope;
  /** The editor is the page: keys typed with nothing focused are its from
   *  the start. Default true, a shell on its own page; an embedded editor
   *  passes false and takes them once it is pointed at or focused
   *  (state/editor-root.tsx). */
  ownsPage?: boolean;
  /** Ask before the page unloads with unsaved edits (`beforeunload`).
   *  Default true; an embedding host decides for its own page. */
  guardUnload?: boolean;
}

/**
 * Top-level shell. Wraps the chrome in every provider so consumers
 * (including the `integration` child) have access to the editor
 * hooks. `client` is created by the app and passed in — PagedShell
 * doesn't own the worker lifecycle.
 */
export function PagedShell({
  client,
  panels,
  overlays,
  tools,
  headerExtras,
  notices,
  modes,
  panelRail,
  canvasComponent,
  bindingProviders,
  objectModel,
  initialMode,
  initialDocumentSizePt,
  regions,
  canvasFurniture,
  compactLayout,
  features,
  sessionPolicy,
  onSessionRoleChange,
  scope,
  ownsPage = true,
  guardUnload = true,
  children,
}: PropsWithChildren<PagedShellProps>) {
  const chromeRegions = chromeRegionsOf(
    regions,
    canvasFurniture,
    compactLayout ?? null,
    // The host's own tools: every other one came from a bundle, which is
    // what the rail's `@bundles` entry offers.
    new Set((tools ?? []).map((t) => t.id)),
  );
  const [ownScope] = useState(createEditorScope);
  return (
    <EditorScopeProvider scope={scope ?? ownScope}>
      <DebugErrorBoundary label="paged-shell" scope={scope ?? ownScope}>
        <EditorDocumentUnitProvider>
          <CanvasClientProvider client={client}>
            <ChromeRegionsProvider value={chromeRegions}>
              <SessionPolicyProvider
                policy={sessionPolicy ?? DEFAULT_SESSION}
                {...(onSessionRoleChange
                  ? { onRoleChange: onSessionRoleChange }
                  : {})}
              >
                <ThemeProvider>
                  <EditorRoot ownsPage={ownsPage}>
                    <InteractionProvider>
                      <CameraProvider>
                        <DocumentProvider>
                          {/* ToolProvider above SelectionProvider: the selection
                           *  context's `activeTool` facade reads the tool stack. */}
                          <ToolProvider>
                            <WorkflowModeProvider initialMode={initialMode}>
                              <ScreenModeProvider>
                                <ToolSettingsProvider>
                                  <FormattingAffectsProvider>
                                    <SelectionProvider>
                                      <ContentSelectionProvider>
                                        <OverlaySignalsProvider>
                                          {/* W2.8 — guide creation/drag state, shared
                                  by the ruler hit zones, the controller,
                                  and the guide overlay. */}
                                          <GuideDragProvider>
                                            {/* W2.9 — text-frame threading state
                                    (ports + loaded cursor + controller). */}
                                            <ThreadingProvider>
                                              {/* W3.A2 — table cell selection,
                                      shared by the canvas hit handler,
                                      the Table panel, and the cell
                                      overlay. */}
                                              <TableSelectionProvider>
                                                <InstrumentationProvider>
                                                  {/* W3.2 — the edit-context stack
                                        (B-02/W-03): the active scoped-
                                        editing-mode stack + breadcrumb +
                                        write-scope. Above PagedEditor so
                                        chrome + canvas integration can
                                        read it. */}
                                                  <EditContextStackProvider>
                                                    {/* ADR 023 phase C — the binding-
                                        provider seam. Deliberately
                                        INSIDE the edit-context stack:
                                        a provider's lifetime is that
                                        stack's, and reading them in
                                        that order is the point. */}
                                                    <BindingProviderProvider
                                                      host={
                                                        bindingProviders ?? null
                                                      }
                                                    >
                                                      <ObjectModelProvider
                                                        host={
                                                          objectModel ?? null
                                                        }
                                                      >
                                                        <PagedEditorProvider>
                                                          {/* Actions — the command recorder.
                                        INSIDE PagedEditorProvider (it
                                        needs the registries) and OUTSIDE
                                        ShellChrome, because the right
                                        dock unmounts inactive tabs: a
                                        recorder living in its own panel
                                        would stop recording the moment
                                        the user switched tabs to do the
                                        thing they were recording. */}
                                                          <ActionsProvider>
                                                            <SeedFeatures
                                                              features={
                                                                features
                                                              }
                                                            />
                                                            {/* Editor ADR 287 — the View menu's
                                        mode and snapping, handed to the
                                        engine. */}
                                                            <ViewSettingsSync />
                                                            <ShellChrome
                                                              panels={panels}
                                                              overlays={
                                                                overlays
                                                              }
                                                              tools={tools}
                                                              headerExtras={
                                                                headerExtras
                                                              }
                                                              notices={notices}
                                                              modes={modes}
                                                              panelRail={
                                                                panelRail
                                                              }
                                                              canvasComponent={
                                                                canvasComponent
                                                              }
                                                              initialDocumentSizePt={
                                                                initialDocumentSizePt
                                                              }
                                                              guardUnload={
                                                                guardUnload
                                                              }
                                                            >
                                                              {children}
                                                            </ShellChrome>
                                                          </ActionsProvider>
                                                        </PagedEditorProvider>
                                                      </ObjectModelProvider>
                                                    </BindingProviderProvider>
                                                  </EditContextStackProvider>
                                                </InstrumentationProvider>
                                              </TableSelectionProvider>
                                            </ThreadingProvider>
                                          </GuideDragProvider>
                                        </OverlaySignalsProvider>
                                      </ContentSelectionProvider>
                                    </SelectionProvider>
                                  </FormattingAffectsProvider>
                                </ToolSettingsProvider>
                              </ScreenModeProvider>
                            </WorkflowModeProvider>
                          </ToolProvider>
                        </DocumentProvider>
                      </CameraProvider>
                    </InteractionProvider>
                  </EditorRoot>
                </ThemeProvider>
              </SessionPolicyProvider>
            </ChromeRegionsProvider>
          </CanvasClientProvider>
        </EditorDocumentUnitProvider>
      </DebugErrorBoundary>
    </EditorScopeProvider>
  );
}

// U11, UX audit F-18 — Window-menu grouping. A host panel is listed under
// its `windowCategory` (InDesign's categories: Color, Styles, Type &
// Tables, Object & Layout, Interactive, Output, Utilities; `Workspace`
// for the few one click deep), else under the category its
// `defaultGroup` (the dock-group vocabulary) maps to; a plugin panel —
// one whose bundle stamped its display name on it (`source`) — under that
// bundle's name in Plugins. MenuBar sorts a menu's items by `order` and
// renders a separator whenever the adjacent `group` label changes, so
// encoding the category's rank in `order` yields visually grouped
// sections in WINDOW_CATEGORIES' order; plugin sources land after the
// named ones in approximate alphabetical order (first three characters —
// ties keep registration order).
const DEFAULT_GROUP_CATEGORY: Readonly<Record<string, WindowCategory>> = {
  cockpit: "Workspace",
  chrome: "Workspace",
  workspace: "Workspace",
  structure: "Object & Layout",
  styles: "Styles",
  text: "Type & Tables",
  properties: "Object & Layout",
  inspector: "Utilities",
  object: "Object & Layout",
  output: "Output",
  console: "Utilities",
};

function windowMenuGroup(p: PanelContribution): {
  label: string;
  order: number;
} {
  const source = (p as { source?: string }).source;
  if (typeof source === "string" && source.trim()) {
    const label = source.trim();
    const c = (i: number) => (label.toUpperCase().charCodeAt(i) || 0) & 0x7f;
    return { label, order: 1000 + c(0) * 0x4000 + c(1) * 0x80 + c(2) };
  }
  const label: WindowCategory =
    p.windowCategory ??
    (p.defaultGroup ? DEFAULT_GROUP_CATEGORY[p.defaultGroup] : undefined) ??
    "Utilities";
  return { label, order: WINDOW_CATEGORIES.indexOf(label) * 10 };
}

/** "paged.draw" / "media.paged.draw" → "Draw"; a display name passes. */
function pluginDisplayName(source: string): string {
  if (!/^[a-z0-9.-]+$/.test(source)) return source;
  const last = source.split(".").filter(Boolean).pop() ?? source;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

/**
 * Inner shell — reads from the contexts and renders the actual
 * chrome. Registers the supplied panels + the file-open command at
 * mount; runs the consolidated worker-message subscribe; publishes
 * fps into the instrumentation context.
 */
function ShellChrome({
  panels,
  overlays,
  tools,
  headerExtras,
  notices,
  modes,
  panelRail,
  canvasComponent,
  initialDocumentSizePt,
  guardUnload,
  children,
}: PropsWithChildren<{
  panels: PanelContribution[];
  overlays?: OverlayContribution[];
  tools?: ToolContribution[];
  headerExtras?: ReactNode;
  notices?: ReactNode;
  modes?: ModeContribution[];
  panelRail?: PanelRailItem[];
  canvasComponent?: ComponentType<PanelProps>;
  initialDocumentSizePt?: readonly [number, number];
  guardUnload: boolean;
}>) {
  const scope = useEditorScope();
  const cockpitActions = useCockpitActions();
  const client = useCanvasClient();
  const chrome = useChromeRegions();
  // A fill shape on a phone (editor ADR 294): one finger pans and a tap
  // selects, so the tool rail gives way to the canvas.
  const compactLayout = useCompactLayout();
  // The Focus workspace (cockpit/focus-workspace.ts): only the canvas and
  // the tool rail stay; the chrome below is hidden, not unmounted, so
  // leaving it brings the layout back as it was.
  useFocusWorkspaceCommand();
  // Edit ▸ Settings ▸ Interface density (state/density.ts) and the
  // adaptive workspace's switch (cockpit/workspace-class.ts).
  useDensityCommands();
  // Edit ▸ Settings ▸ Contrast (state/contrast.ts).
  useContrastCommands();
  useAdaptiveWorkspaceCommand();
  const focus = useFocusWorkspace();
  // A narrow workspace (cockpit/workspace-class.ts) shows the right dock as
  // a drawer: the panel rail opens it.
  const narrow = useWorkspaceClass() === "narrow";
  const [drawerOpen, setDrawerOpen] = useRightDrawer();
  const actionsRegion = chrome.region("actions-bar");
  const actionsItems =
    actionsRegion === null
      ? []
      : actionsRegion.kind === "list"
        ? actionsRegion.items
        : actionsRegion.append;
  const objectModel = useObjectModel();
  const { handle, snapshotsReady, setHandle, setResolution } = useDocument();
  const {
    elementSelection,
    setElementSelection,
    elementGeometry,
    setElementGeometry,
    activeTool,
    setActiveTool,
    activeGroup,
    setActiveGroup,
  } = useSelection();
  const { theme, setTheme } = useTheme();
  const { mode: workflowMode, setMode: setWorkflowMode } = useWorkflowMode();
  const paged = useOptionalPaged();
  // Journey-oracle introspection (dev only). The cockpit tab state +
  // edit-context stack live BELOW this component (CockpitStateProvider
  // wraps shellBody), so they're unobservable from the `__canvas` block
  // here. A child `<DebugContextProbe>` rendered inside that provider
  // writes them into this ref; `__canvas.debugContext()` reads it.
  const debugContextRef = useRef<DebugContextSnapshot>({
    panels: { open: [], active: null },
    editContext: null,
    inspectorContext: null,
    tools: { base: null, effective: null, registered: [] },
    commands: [],
    keybindings: [],
  });
  const {
    contentSelection,
    setContentSelection,
    setCaret,
    setSelectionRects,
    contentSelectionRef,
  } = useContentSelection();
  const { gpuActive, setFps, setGpuActive, setLayoutCacheStats } =
    useInstrumentation();
  const registries = useRegistries();

  // Concept 1 (T2) — Space → Hand, Cmd → Direct Selection, Cmd+Space →
  // Zoom spring-loading onto the active-tool stack.
  useSpringLoadedTools();

  const [status, setStatus] = useState<string>("initialising worker…");
  // Editor ADR "Operation feedback" — what was a list of warnings under
  // the header, append-only for the session, goes to the one toast
  // channel (and, for an unresolved document issue, to Problems).
  const feedback = useOperationFeedback();
  const pushWarning = (w: string) => {
    feedback.report(shellWarning(w));
  };
  // A write nobody waits for says its refusal here (state/mutate-reported).
  useEffect(() => {
    setMutationReportSink(client, (report) => feedback.report(report));
    return () => setMutationReportSink(client, null);
  }, [client, feedback]);
  // A remedy is a command of this editor.
  useEffect(() => {
    feedback.setCommandRunner((id, args) => {
      void registries.commands.invoke(id, args);
    });
  }, [feedback, registries]);

  // Solo mode — the boot artboard.
  //
  // Fires ONCE, and only when there is genuinely no document. Guarded by
  // a ref rather than by `handle` alone because `handle` transitions
  // null → set asynchronously and a second pass would mint a second
  // document over the first.
  const bootDocRef = useRef(false);
  useEffect(() => {
    if (!initialDocumentSizePt) return;
    if (bootDocRef.current) return;
    if (!paged || handle) return;
    bootDocRef.current = true;
    void mintBlankDocument(paged, initialDocumentSizePt, {
      setStatus,
      pushWarning: (w) => feedback.report(shellWarning(w)),
    }).catch((err) => {
      // A boot document that fails must SAY so. Silently continuing
      // leaves an app whose every plugin menu entry is greyed for a
      // reason the user cannot see.
      bootDocRef.current = false;
      feedback.report({
        ...shellWarning(t(LOAD.initialFailed, { error: String(err) })),
        outcome: "fatal-failure",
        persistent: true,
      });
    });
  }, [initialDocumentSizePt, paged, handle, setStatus, feedback]);
  const sabSupported = supportsSharedArrayBuffer();
  const strings = useStrings();

  // Editor-ops — the worker-message subscriber below needs the live
  // document handle (to refresh the page grid on page-structure
  // mutations) without re-subscribing per handle change.
  const currentHandle = useEffectEvent(() => handle);
  const refreshingPagesRef = useRef(false);

  // Thumbnails for pages added or edited after the load pass.
  usePageThumbnails();

  // Publish main-thread FPS for the canvas HUD.
  const fps = useFps();
  useEffect(() => {
    setFps(fps);
  }, [fps, setFps]);

  // Register the supplied panels. Show/hide command pairs are NOT
  // built here anymore — the registry-derived installer (B-15 fix,
  // below with the tool shortcuts) generates them for EVERY panel
  // registration path, props and bundles alike.
  const panelsRegistered = useRef(false);
  useEffect(() => {
    if (panelsRegistered.current) return;
    panelsRegistered.current = true;
    const disposables = panels.map((p) => registries.panels.register(p));
    return () => {
      for (const d of disposables) d.dispose();
      panelsRegistered.current = false;
    };
  }, [registries, panels]);

  // Register the supplied overlay contributions. Same ref guard
  // for StrictMode double-mount; OverlayHost re-renders when the
  // registry fires its onChange events.
  const overlaysRegistered = useRef(false);
  useEffect(() => {
    if (overlaysRegistered.current) return;
    if (!overlays || overlays.length === 0) return;
    overlaysRegistered.current = true;
    const disposables = overlays.map((o) => registries.overlays.register(o));
    return () => {
      for (const d of disposables) d.dispose();
      overlaysRegistered.current = false;
    };
  }, [registries, overlays]);

  // Register the supplied tool contributions (the rail renders the
  // ToolRegistry). Same ref guard; the ToolRail subscribes to the
  // registry's onChange so it picks these up. Tool single-key
  // shortcuts + chrome keys are registered by `useToolKeybindings`,
  // installed by the canvas-app integration child.
  const toolsRegistered = useRef(false);
  useEffect(() => {
    if (toolsRegistered.current) return;
    if (!tools || tools.length === 0) return;
    toolsRegistered.current = true;
    const disposables = tools.map((t) => registries.tools.register(t));
    return () => {
      for (const d of disposables) d.dispose();
      toolsRegistered.current = false;
    };
  }, [registries, tools]);

  // The host's own tools — every other rail tool came from a bundle.
  const hostToolIds = new Set((tools ?? []).map((t) => t.id));

  // The fixed cockpit layout is the only work area — apps supply the
  // viewport component (the canvas is a SLOT, not a panel).
  const cockpitActive = Boolean(canvasComponent);

  // Concept 1 — the chrome hide: `paged.view.toggleChrome` (Cmd/Ctrl+\)
  // toggles the panels and the tool rail, `paged.chrome.togglePanels` the
  // panels only; with the "Tab hides panels (InDesign)" preference on, Tab
  // and Shift+Tab on a clicked-into canvas run them (ADR 1201, D-03). Pure
  // state — the fixed slots simply unmount (canvas column stays).
  const [railHidden, setRailHidden] = useState(false);
  const [panelsHidden, setPanelsHidden] = useState(false);

  const toggleAll = (_paged: PagedEditor) => {
    const hidden = panelsHidden || railHidden;
    setPanelsHidden(!hidden);
    setRailHidden(!hidden);
  };
  const togglePanels = (_paged: PagedEditor) => {
    setPanelsHidden((v) => !v);
  };
  // The commands registered below run the toggles of the latest render.
  const onToggleAll = useEffectEvent((paged: PagedEditor) => toggleAll(paged));
  const onTogglePanels = useEffectEvent((paged: PagedEditor) =>
    togglePanels(paged),
  );

  // Cockpit — the Window menu lists every REGISTERED panel and opens
  // it as a right-dock tab (`paged.panel.show.*`). Registry-driven so
  // late-registered plugin/bundle panels appear automatically; this
  // is the guaranteed reachable home for any custom panel.
  useEffect(() => {
    if (!cockpitActive) return;
    const items = new Map<string, Disposable>();
    const add = (p: PanelContribution) => {
      if (p.id === "paged.canvas" || items.has(p.id)) return;
      // E6 — developer surfaces stay out of the Window menu. The menu
      // listed every registered panel, so a designer browsing for a
      // workspace found the REPL, the script editor and two panels
      // titled "Swatch list (schema)" / "Structure (schema tree)" —
      // which exist to give the schema tiers a real consumer for their
      // tests. They remain registered and openable (openPanel, the
      // palette, any spec); they are simply not OFFERED.
      if (p.devOnly) return;
      // U11 — group by category (defaultGroup table / plugin source)
      // instead of one flat "panels" bucket; see windowMenuGroup.
      const { label, order } = windowMenuGroup(p);
      // The Workspace panels stay one click deep; every other category
      // is a submenu (Window ▸ Styles ▸ Swatches). A plugin's panels live
      // with the rest of that plugin, in Plugins ▸ <name> (MenuBar folds
      // the plugin's own menu in beside them). A flat menu of ~110 panels
      // was taller than the screen.
      const source = (p as { source?: string }).source;
      const plugin = typeof source === "string" && source.trim() !== "";
      const section = plugin
        ? "panels"
        : label === "Workspace"
          ? "Workspace"
          : "Panels";
      const path = plugin
        ? `Plugins/${pluginDisplayName(label)}/${p.title}`
        : label === "Workspace"
          ? `Window/${p.title}`
          : `Window/${label}/${p.title}`;
      // Built before the `try` (the compiler does not lower a conditional
      // inside one, ADR 229); only the registration can throw.
      const item: MenuItemContribution = {
        path,
        command: `paged.panel.show.${p.id}`,
        group: section,
        // E4 — the heading the user sees above each section.
        groupLabel: plugin ? "Panels" : section,
        order,
        // ADR 024 — a panel that belongs to a DIFFERENT content type
        // is not offered here.
        //
        // The Window menu listed every registered panel in every
        // context, so editing a Word document offered "Vector
        // stroke" and the spreadsheet panel — surfaces for content
        // that is not on screen and cannot be reached from where the
        // user is standing.
        //
        // The rule is deliberately narrow: hide a panel only when
        // ANOTHER context claims it and that context is not active.
        // A panel no context claims stays listed, because host
        // panels and the selection-driven plugin panels (paged.image
        // adjustments on a selected frame) are legitimately usable
        // without entering anything.
        when: (state) => panelBelongsHere(state, p.id),
      };
      try {
        items.set(p.id, registries.menus.register(item));
      } catch {
        // Two panels sharing a title — the first one keeps the path.
      }
    };
    for (const p of registries.panels.list()) add(p);
    const sub = registries.panels.onChange((e) => {
      if (e.kind === "registered") add(e.contribution);
      else {
        items.get(e.id)?.dispose();
        items.delete(e.id);
      }
    });
    return () => {
      sub.dispose();
      for (const d of items.values()) d.dispose();
    };
  }, [cockpitActive, registries]);

  useEffect(() => {
    // D-03 (ADR 1201, amending ADR 234's decision 2) — Tab and Shift+Tab
    // move focus, the canvas included; the chrome toggle is the command
    // `paged.view.toggleChrome` on Cmd/Ctrl+\, from anywhere. With the
    // opt-in preference "Tab hides panels (InDesign)" on, Tab is the toggle
    // again on the canvas the user clicked into (F-49): the registry's
    // `targetOwnsKey` hands Tab to a binding only from a canvas surface, and
    // this guard narrows that to the preference, a viewport that holds
    // pointer focus, and no caret in a story (a caret's Tab is a tab
    // character). Reached by keyboard, the viewport passes Tab on either
    // way, so it is never a trap. Inside an active edit context that claims
    // Tab (a sheet's grid moves its cell cursor) the toggle never sees the
    // key: EditContextController offers it to the context in the capture
    // phase and stops a claimed key.
    const chromeKeyGuard = (state: unknown) =>
      tabHidesPanels(scope) &&
      canvasHasPointerFocus() &&
      (contentSelectionInactive as (s: unknown) => boolean)(state);
    const disposables = [
      registries.commands.register({
        id: TOGGLE_CHROME_COMMAND,
        title: t(COMMANDS.toggleAll),
        category: "View",
        handler: (paged) => onToggleAll(paged as PagedEditor),
      }),
      registries.commands.register({
        id: "paged.chrome.togglePanels",
        title: t(COMMANDS.togglePanels),
        category: "View",
        handler: (paged) => onTogglePanels(paged as PagedEditor),
      }),
      registries.commands.register({
        id: TAB_HIDES_PANELS_COMMAND,
        title: t(COMMANDS.tabHidesPanels),
        category: "View",
        handler: (paged) => {
          const at = scopeOf(paged);
          setTabHidesPanels(at, !tabHidesPanels(at));
        },
      }),
      registries.menus.register({
        path: "Edit/Settings/Tab hides panels (InDesign)",
        command: TAB_HIDES_PANELS_COMMAND,
        group: "settings",
        order: 80,
        checked: (paged) => tabHidesPanels(scopeOf(paged)),
      }),
      // IC10 — the modifier hints stay past a tool's first uses.
      registries.commands.register({
        id: MODIFIER_HINTS_COMMAND,
        title: t(MODIFIER_HINTS.keepVisible),
        category: "View",
        handler: (paged) => {
          const at = scopeOf(paged);
          setModifierHintsAlways(at, !modifierHintsAlways(at));
        },
      }),
      registries.menus.register({
        path: "Edit/Settings/Keep modifier hints visible",
        command: MODIFIER_HINTS_COMMAND,
        group: "settings",
        order: 81,
        checked: (paged) => modifierHintsAlways(scopeOf(paged)),
      }),
      registries.keybindings.register({
        key: "tab",
        command: TOGGLE_CHROME_COMMAND,
        when: chromeKeyGuard,
      }),
      registries.keybindings.register({
        key: "shift+tab",
        command: "paged.chrome.togglePanels",
        when: chromeKeyGuard,
      }),
      // The chord the chrome hides with, from anywhere: Primary+\ (Cmd on
      // macOS, Ctrl elsewhere), taken by no browser or system shortcut and
      // reserved by the host (no scoped binding may take it, ADR 299).
      registries.keybindings.register({
        key: "cmd+\\",
        command: TOGGLE_CHROME_COMMAND,
      }),
      registries.keybindings.register({
        key: "ctrl+\\",
        command: TOGGLE_CHROME_COMMAND,
      }),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries, scope]);

  // B-15 host-side fix (2026-06-06): tool activation commands +
  // guarded single-key shortcuts and panel show/hide pairs derive
  // from the REGISTRIES (live, via onChange) — props-seeded and
  // bundle-registered contributions get identical treatment. The W
  // screen-preview toggle is the one prop-independent leftover of
  // the old props-once path.
  const derivedRegistered = useRef(false);
  useEffect(() => {
    if (derivedRegistered.current) return;
    derivedRegistered.current = true;
    const wToggle = buildToolbarContributions([]);
    const disposables = [
      installRegistryDerivedContributions(registries),
      ...wToggle.commands.map((c) => registries.commands.register(c)),
      ...wToggle.keybindings.map((k) => registries.keybindings.register(k)),
    ];
    return () => {
      for (const d of disposables) d.dispose();
      derivedRegistered.current = false;
    };
  }, [registries]);

  // Cockpit — register the app's workflow modes (ref-guarded; the
  // registry throws on duplicate ids and HMR re-runs effects).
  const modesRegistered = useRef(false);
  useEffect(() => {
    if (!modes || modes.length === 0) return;
    if (modesRegistered.current) return;
    modesRegistered.current = true;
    const disposables = modes.map((m) => registries.modes.register(m));
    return () => {
      for (const d of disposables) d.dispose();
      modesRegistered.current = false;
    };
  }, [registries, modes]);

  // A stored mode this editor does not have (another preset's, or one the
  // app no longer registers) falls back to the first registered mode, so
  // the cockpit never reads the slots of a mode that is not there.
  const modeView = useRegistryView(registries.modes);
  useEffect(() => {
    const registered = modeView.list();
    if (registered.length > 0 && !modeView.get(workflowMode)) {
      setWorkflowMode(registered[0]!.id);
    }
  }, [modeView, workflowMode, setWorkflowMode]);

  // Register the built-in file-open command. Programmatic file
  // dialog so the palette can invoke it without depending on the
  // header's `<input type="file">`.
  useEffect(() => {
    const handle = registries.commands.register(
      buildOpenIdmlCommand({
        pickFile: async () =>
          new Promise<File | null>((resolve) => {
            void (async () => {
              // A5 — prefer the File System Access picker, which hands
              // back a HANDLE, so Save can write to the file the user
              // opened instead of minting "document (1).paged" every
              // time. Falls back to `<input type=file>` when the platform
              // has no such picker, and when the user cancels — the API
              // throws on cancel rather than resolving empty.
              let handled = false;
              // WHEN THE NATIVE PICKER CANNOT BE USED AT ALL.
              //
              // `showOpenFilePicker` opens an OS dialog, and under
              // WebDriver there is nothing to drive it with: the promise
              // does not reject, it never settles, so `await` hangs
              // forever and the catch below is never reached. A try/catch
              // cannot rescue a promise that does not settle — the only
              // fix is not to call it.
              //
              // That is how File > Open died in CI. It timed out after
              // 300s waiting for a filechooser event that was never coming,
              // because the `<input type=file>` fallback — the only thing
              // that emits one — was never reached.
              //
              // Two things had to be measured rather than assumed. It is
              // NOT about user activation: `navigator.userActivation`
              // reads `isActive: true` in the test browser, because
              // opening the app involves real clicks. And it is not about
              // the API's absence: `typeof showOpenFilePicker` is
              // "function" there. The discriminator is `navigator.webdriver`
              // — automation, where a native dialog is unusable by
              // construction. Skipping it there is a capability check, not
              // a test accommodation.
              const underAutomation =
                (navigator as unknown as { webdriver?: boolean }).webdriver ===
                true;
              const fsPicker = (
                globalThis as {
                  showOpenFilePicker?: (
                    o: unknown,
                  ) => Promise<WritableFileHandle[]>;
                }
              ).showOpenFilePicker;
              if (typeof fsPicker === "function" && !underAutomation) {
                try {
                  const [picked] = await fsPicker({
                    multiple: false,
                    // F-10 (editor ADR 1205) — every format an importer
                    // opens, not `.paged` and `.idml` alone; resolved at
                    // click time so late-registered importers are listed.
                    types: pickerTypes(registries.importers.list(), {
                      everything: t(COMMANDS.pickerEverything),
                      documents: t(COMMANDS.pickerDocuments),
                    }),
                  });
                  if (picked) {
                    const file = await (
                      picked as unknown as { getFile(): Promise<File> }
                    ).getFile();
                    // Save writes `.paged` bytes back only over a `.paged`
                    // or an `.idml`; a Word or Excel file keeps no
                    // write-back handle, so its first save never
                    // overwrites the original.
                    keepWriteBackHandle(scope, file.name, picked);
                    handled = true;
                    // Editor ADR 264 — the handle rides with the file, so
                    // the document it loads into can be recognised when
                    // the same file is opened again.
                    resolve(attachFileSource(file, picked));
                    return;
                  }
                  // No handle and no throw: the platform answered with
                  // nothing. Treat it as a cancel rather than falling
                  // through to a second dialog.
                  setOpenFileHandle(scope, null);
                  handled = true;
                  resolve(null);
                  return;
                } catch (err) {
                  // TWO DIFFERENT FAILURES, and conflating them broke
                  // File > Open outright.
                  //
                  // `AbortError` is the user cancelling the dialog. That
                  // is an answer, not a fault: resolve null and stop.
                  //
                  // ANYTHING ELSE means the picker exists and could not
                  // run — a sandboxed frame, a context without transient
                  // activation, headless automation. Falling through to
                  // the `<input type=file>` path is the whole point of
                  // keeping it. The first version of this treated every
                  // rejection as a cancel, so in exactly those contexts
                  // Open silently did nothing: no dialog, no error, no
                  // fallback. CI caught it as a 300s timeout waiting for
                  // a filechooser that was never going to arrive.
                  const aborted =
                    err instanceof Error && err.name === "AbortError";
                  setOpenFileHandle(scope, null);
                  if (aborted) {
                    resolve(null);
                    return;
                  }
                  // fall through to the input below
                }
                if (handled) return;
              }

              // K-2 / S-06 — also offer the file types registered plugin
              // importers claim (e.g. paged.sheet's .xlsx), resolved at
              // click time so late-registered importers are included.
              //
              // `.paged` needs no importer and no separate load path: a
              // container IS a valid IDML package, so the same bytes go
              // through the same door, and the engine decides on the way
              // in — it sniffs `paged/core/model/document.pgm` and
              // reconstructs the native model, falling back to parsing
              // the IDML projection when that part is absent or was
              // written by an incompatible version. Listing it here is
              // the whole change; leaving it out only meant the picker
              // hid files it could already open.
              void chooseFiles({
                accept: [
                  ".idml",
                  ".paged",
                  "application/vnd.adobe.indesign-idml-package",
                  "application/x-paged+zip",
                  ...registries.importers.acceptExtensions(),
                ],
              }).then((files) => {
                if (files.length === 0) {
                  resolve(null); // cancelled — as the handle path answers it
                  return;
                }
                // The input fallback yields no handle. CLEAR any previous
                // one: keeping it would make the next Save write this new
                // document over the file the LAST one came from, silently
                // and with no undo.
                setOpenFileHandle(scope, null);
                resolve(files[0] ?? null);
              });
            })();
          }),
        setStatus,
        pushWarning: (w) => feedback.report(shellWarning(w)),
      }),
    );
    // File ▸ New — mint a blank document through the engine. Shares
    // setStatus/pushWarning with Open so menu + palette + tests reach
    // one path.
    const newDoc = registries.commands.register(
      buildNewDocumentCommand({
        setStatus,
        pushWarning: (w) => feedback.report(shellWarning(w)),
      }),
    );
    // Editor ADR 1220 — File ▸ New document… opens the dialog; its Create
    // runs `paged.file.new` with the setup.
    const newDocDialog = registries.commands.register(
      buildNewDocumentDialogCommand((paged) =>
        notifyNewDocumentDialog(scopeOf(paged)),
      ),
    );
    // ADR 221 — File ▸ New from a brief… (Claude builds the document).
    const newFromBrief = registries.commands.register(
      buildNewFromBriefCommand(() => openAssistant(scope, { view: "brief" })),
    );
    // Concept 2 — swatch-library import/export commands.
    const importAse = registries.commands.register(
      buildImportAseCommand({
        pickFile: async () =>
          new Promise<File | null>((resolve) => {
            void chooseFiles({ accept: [".ase"] }).then((files) =>
              resolve(files[0] ?? null),
            );
          }),
        setStatus,
      }),
    );
    const exportAse = registries.commands.register(
      buildExportAseCommand({ setStatus }),
    );
    // Concept 3 — PDF export (opens the dialog; the dialog owns the
    // export loop).
    const exportPdf = registries.commands.register(buildExportPdfCommand());
    return () => {
      handle.dispose();
      newDoc.dispose();
      newDocDialog.dispose();
      newFromBrief.dispose();
      importAse.dispose();
      exportAse.dispose();
      exportPdf.dispose();
    };
  }, [registries, scope, feedback]);

  // Register the palette-toggle command + Cmd+K keybinding. The
  // command body (notifyPalette) is shell-internal; binding via
  // the registry means it shows up in the palette itself (handy
  // for discovery) and lets bundles re-bind the key if needed.
  useEffect(() => {
    const cmd = registries.commands.register(PALETTE_TOGGLE_COMMAND);
    const k1 = registries.keybindings.register(PALETTE_TOGGLE_KEYBINDING);
    const k2 = registries.keybindings.register(PALETTE_TOGGLE_KEYBINDING_CTRL);
    return () => {
      cmd.dispose();
      k1.dispose();
      k2.dispose();
    };
  }, [registries]);

  // Default menu items. Static — they reference always-on commands;
  // per-panel entries are deferred to the command registry surface
  // (the palette already shows them).
  useEffect(() => {
    const items = registries.menus;
    const handles = [
      items.register({
        path: "File/Open…",
        command: PAGED_FILE_OPEN_IDML,
        order: 10,
        group: "open",
      }),
      items.register({
        path: "File/Export PDF…",
        command: PAGED_FILE_EXPORT_PDF,
        order: 58,
        group: "produce",
        icon: "ui-export",
      }),
      // One menu home for the palette (the header's search field is the
      // other door). It sat in View as "Toggle command palette" beside
      // Edit's unrelated "Run command…"; Help ▸ Search is where a user
      // who cannot find something looks.
      items.register({
        path: "Help/Search commands…",
        command: PAGED_PALETTE_TOGGLE,
        order: 5,
        group: "search",
        icon: "ui-search",
      }),
    ];
    return () => {
      for (const h of handles) h.dispose();
    };
  }, [registries]);

  // Dev hook. Playwright + ad-hoc browser scripts read `window.__canvas`,
  // which the page entry publishes from this editor's debug handles
  // (state/debug-handles.ts; never the shell itself, plan task E1).
  // Refreshed after every commit so it always reflects current state.
  // Dev and demo builds only: the `demo` playground build (vite build
  // --mode demo) is a production bundle that DELIBERATELY retains the
  // automation handle so a script can drive the editor live.
  // After every commit (a layout effect, so before any input or script
  // can read it): assigning it during render, as before, keeps the React
  // Compiler from compiling this component (ADR 229).
  useLayoutEffect(() => {
    if (debugHandlesEnabled()) {
      setDebugHandle(scope, "canvas", {
        client,
        handle,
        // A provisional document (engine ADR 1314) is ready once its
        // composition is final: a script or a test reads every page.
        ready: handle != null && handle.provisional !== true,
        snapshotsReady,
        elementSelection,
        // SDK Phase 3 — tests need to drive the SelectionContext
        // explicitly so binding-hook-backed panels (Character, Stroke,
        // Object/Transform, …) render resolved values. The worker-
        // side `client.setElementSelection` updates the worker; this
        // setter updates the main-thread React mirror panels read
        // from. Production code uses `useSelection().setElementSelection`
        // (or the click → selection chain); this is purely a test
        // affordance.
        setElementSelection,
        elementGeometry,
        // Tests that drive selection programmatically (no viewport click)
        // must also populate the geometry mirror the canvas-panel click
        // path fetches — overlays keyed on it (threading ports, selection
        // chrome) read `useSelection().elementGeometry`, not the worker
        // directly. Exposed so the harness can mirror a real selection.
        setElementGeometry,
        // SDK Phase 3 — text-side selection mirror, also needed by
        // tests that drive content-scope binding hooks (Character
        // panel etc.).
        contentSelection,
        setContentSelection,
        activeTool,
        setActiveTool,
        // Track L — exposed for tests that drive the panel's double-
        // click descent / Escape exit state machine. The selection
        // context owns the source of truth; this just lets Playwright
        // observe and drive it.
        activeGroup,
        setActiveGroup,
        registries,
        // Design system — Playwright drives/asserts the theme.
        theme,
        setTheme,
        // Cockpit — Playwright drives/asserts the workflow mode.
        mode: workflowMode,
        setMode: setWorkflowMode,
        // Renderer backend — tests assert the WebGPU path actually engaged
        // (true), fell back to CPU (false), or hasn't attached yet (null).
        // Set from the worker's `attachReady.gpuActive` (a real `initGpu`).
        gpuActive,
        // Cockpit — open any REGISTERED panel as a right-dock tab
        // (the panel-rail / Window-menu path, exposed for tests).
        openPanel: (id: string) => cockpitActions.openPanel?.(id),
        // Journey-oracle introspection — the dimensions DOM/`__canvas`
        // can't otherwise give: which panels are open/active and the
        // edit-context stack. Populated by `<DebugContextProbe>` (mounted
        // inside CockpitStateProvider); reads the ref so it stays valid
        // across this object's per-render republish.
        debugContext: () => debugContextRef.current,
        // ADR 323 — the shared object registry: `editor.get/set/query/
        // batch/schema` (demo automation) and specs read it here.
        objects: objectModel?.objects ?? null,
      });
      // Demo/automation entry: run a demo script (paged.* + editor.* + demo.*)
      // against the live handle. Trusted first-party scripts only (see runner).
      // Exposed wherever the handle is — dev today; the `demo` playground build
      // (Phase 2) un-gates the same block in a production bundle.
      const live = () =>
        debugHandlesOf(scope).canvas as Parameters<
          typeof runDemoScriptWithHandle
        >[1];
      setDebugHandle(scope, "demo", {
        run: (source: string) => runDemoScriptWithHandle(source, live(), live),
      });
    }
  });

  // Consolidated worker-message subscribe. Routes the discrete
  // events into the right contexts; bulk traffic (camera, gestures)
  // bypasses this path via SAB / direct method calls.
  useEffect(() => {
    // Re-read the page list and rebuild the handle when it differs — for
    // the changes whose reply does not carry the list: a script, and a
    // BATCH (the engine flags only a top-level page op, so a batch that
    // inserts, removes or MOVES pages is answered without the list). A
    // collection read, not a `paged.pages()` script: a script run reads as
    // a document change to every listener. Runs that arrive while one is
    // in flight are one more read, not one each.
    let rereadAgain = false;
    const rereadPages = () => {
      if (!currentHandle()) return;
      if (refreshingPagesRef.current) {
        rereadAgain = true;
        return;
      }
      refreshingPagesRef.current = true;
      void client
        .collection<{
          selfId: string;
          sizePt: [number, number];
          canvasOriginPt?: [number, number] | null;
        }>("pages")
        .then((pages) => {
          const now = currentHandle();
          if (!now) return;
          // Engine ADR 1011 — where each page sits on the canvas (an older
          // worker sends none; the canvas then stacks the pages).
          const origins = pages.every((p) => p.canvasOriginPt)
            ? pages.map((p) => p.canvasOriginPt as [number, number])
            : undefined;
          const same =
            pages.length === now.pageIds.length &&
            pages.every(
              (p, i) =>
                p.selfId === now.pageIds[i] &&
                p.sizePt[0] === now.pageSizesPt?.[i]?.[0] &&
                p.sizePt[1] === now.pageSizesPt?.[i]?.[1] &&
                (!origins ||
                  (origins[i][0] === now.pageOriginsPt?.[i]?.[0] &&
                    origins[i][1] === now.pageOriginsPt?.[i]?.[1])),
            );
          if (same) return;
          setHandle({
            ...now,
            pageCount: pages.length,
            pageIds: pages.map((p) => p.selfId) as typeof now.pageIds,
            pageSizesPt: pages.map((p) => p.sizePt) as typeof now.pageSizesPt,
            pageOriginsPt: (origins ?? []) as typeof now.pageOriginsPt,
          });
        })
        .catch(() => undefined)
        .finally(() => {
          refreshingPagesRef.current = false;
          if (rereadAgain) {
            rereadAgain = false;
            rereadPages();
          }
        });
    };
    const off = client.subscribe((msg: WorkerToMain) => {
      if (msg.kind === "warning") {
        // ADR 025 — the worker ALREADY structures every failure it has
        // (dispatchError, initFailed, protocolMismatch, SAB drift) into this
        // envelope, with a `kind` discriminator. Flattening it straight to a
        // string threw that structure away at the last possible moment. Record
        // the structured form first; the human list below is unchanged.
        //
        // `details` deliberately does NOT cross: it is free text and carries
        // font names, ids and message fragments. The `kind` is the signal.
        journal.record({
          code:
            WORKER_WARNING_CODES[msg.payload.kind] ?? "worker.dispatch.error",
          severity: "error",
          data: { kind: identOf(msg.payload.kind) ?? "unknown" },
        });
        // One toast per kind (a chatty worker updates its count), the
        // engine's own words behind Details (UXI-ASY-010, UXI-ASY-011).
        feedback.report({
          action: t(FEEDBACK_ACTIONS.engine),
          outcome: "recoverable-failure",
          reason: t(FEEDBACK_ACTIONS.engineReason),
          detail: `${msg.payload.kind}: ${msg.payload.details}`,
          key: `paged.worker|${msg.payload.kind}`,
          source: "paged.worker",
        });
      } else if (msg.kind === "attachReady") {
        setGpuActive(msg.payload.gpuActive);
      } else if (msg.kind === "resolutionDone") {
        setResolution(msg.payload);
      } else if (
        msg.kind === "mutationApplied" ||
        msg.kind === "undoApplied" ||
        msg.kind === "redoApplied"
      ) {
        const sel = contentSelectionRef.current;
        if (sel) {
          void client
            .caretGeometry(sel)
            .then(setCaret)
            .catch(() => setCaret(null));
          if (sel.start !== sel.end) {
            void client
              .selectionGeometry(sel)
              .then(setSelectionRects)
              .catch(() => setSelectionRects([]));
          }
        }
        setLayoutCacheStats(msg.payload.cacheStats);
        // Editor-ops — page-structure mutations (insert / delete /
        // resize page, and their undo/redo) carry the refreshed page
        // list + sizes; rebuild the document handle so the page grid
        // follows without a reload. `pageIds` on these replies is the
        // full post-mutation page list, ordered like `pageSizesPt`.
        const prev = currentHandle();
        if (msg.payload.pageStructureChanged && msg.payload.pageSizesPt) {
          if (prev) {
            setHandle({
              ...prev,
              pageCount: msg.payload.pageIds.length,
              pageIds: msg.payload.pageIds,
              pageSizesPt: msg.payload.pageSizesPt,
              // Engine ADR 1011 — the page grid's places on the canvas (an
              // older worker sends none: the canvas stacks the pages).
              pageOriginsPt: msg.payload.pageOriginsPt ?? [],
            });
          }
        } else if (prev) {
          // A BATCH that inserts, removes or reorders pages (Data Merge,
          // a plugin's new slide) is answered unflagged: the reply names
          // the pages it changed but carries no page list, and a move
          // names no page the handle has not seen. Re-read the list; the
          // handle changes only when it differs.
          rereadPages();
        }
      } else if (msg.kind === "compositionProgress" && msg.payload.done) {
        // v84 (engine ADR 1314) — the whole document's build replaced the
        // provisional pages; it may have added pages (a growing story). An
        // update, not a value: the step can arrive before the handle the
        // loader set has rendered, and it is that handle that turns final
        // (the loader folds a step that came earlier still).
        setHandle((prev) => (prev ? client.composedHandle(prev) : prev));
      } else if (msg.kind === "scriptResult") {
        // A script (the Script panel, Claude) can add or resize pages
        // without the mutationApplied that carries the page list, so the
        // page grid, map and navigator re-read it.
        rereadPages();
      }
    });
    client
      .send({ kind: "hello" })
      .then((reply) => {
        if (reply.kind === "ready") {
          setStatus(`worker ready (protocol v${reply.payload.protocol})`);
        } else {
          setStatus(`worker replied with unexpected: ${reply.kind}`);
        }
      })
      .catch((err) => setStatus(`hello failed: ${String(err)}`));
    return () => {
      off();
    };
  }, [
    client,
    contentSelectionRef,
    feedback,
    setCaret,
    setGpuActive,
    setHandle,
    setLayoutCacheStats,
    setResolution,
    setSelectionRects,
  ]);

  // A file dropped on the canvas or handed to the shell's file input takes
  // File ▸ Open's own path (`openFile`): the importer routing, and the
  // replace question before an edited document is replaced (F-01, ADR 230).
  const onFile = (
    file: File,
    at?: { clientX: number; clientY: number },
    intent?: DropIntent,
  ) => {
    if (!paged) return;
    const sinks = {
      setStatus,
      pushWarning: (w: string) => {
        feedback.report(shellWarning(w));
      },
    };
    // Editor ADR 1205 — a drop the zone resolved does what its label said
    // (UXI-DND-001 to UXI-DND-004).
    if (at && intent) {
      void dropFileAs(paged as PagedEditor, file, at, intent, sinks);
      return;
    }
    // A picture dropped on an open document is placed where it lands
    // (F-03, ADR 258); the header's picker and everything else open.
    void dropFile(paged as PagedEditor, file, at ?? null, sinks);
  };

  const shellBody = (
    <div style={shellStyle} data-focus-workspace={focus || undefined}>
      {/* The Focus workspace hides the bars above the body row. Hidden by
          style, not an <Activity>: a menu that ran the command closes in
          the same event, and a hidden <Activity> would hold that close
          (and its portalled menu) back until the bars came back. */}
      <div style={{ display: focus ? "none" : "contents" }}>
        {chrome.has("header") && (
          <Header onFile={onFile} headerExtras={headerExtras} status={status} />
        )}

        {/* The actions bar: host actions and commands a template shape
         *  shows under the header (docs/composable-editor.md §5.2). */}
        {actionsItems.length > 0 && <ActionsBar items={actionsItems} />}

        {/* Cockpit — the mode-aware context toolbar (only when the
         *  app contributed modes; chrome stays lean otherwise). */}
        {chrome.has("context-toolbar") &&
          modes &&
          modes.length > 0 &&
          !railHidden && <ContextToolbar paged={paged} />}
      </div>

      {!sabSupported && (
        <div style={warningStyle}>{strings.t(LOAD.reducedMode)}</div>
      )}

      {/* W3.2 — the edit-context breadcrumb (B-02/W-03). Renders only
       *   while a context is active; the default surface is unchanged.
       *   The controller (side-effect-only) wires Esc-pop, panel
       *   emphasis, tool focus, and selection-driven auto-exit. */}
      <EditContextController />
      <SubContextController />
      <EditContextBreadcrumb />
      <EngineFailureNotice />
      {notices}

      {/* Body row: the left tool rail (shell chrome, OUTSIDE the
       *   dockview substrate) + the work area — either the fixed
       *   cockpit layout or the legacy dockview substrate. */}
      <div style={bodyRowStyle}>
        {chrome.has("tool-rail") && !railHidden && !compactLayout && (
          <ToolRail
            hostToolIds={hostToolIds}
            foot={
              <>
                <RailFillStroke />
                <SoftProofToggle />
                <ScreenModeSelector />
              </>
            }
          />
        )}
        {canvasComponent ? (
          <CockpitLayout
            canvasComponent={canvasComponent}
            panelsHidden={panelsHidden}
            onFile={onFile}
          />
        ) : (
          <div className="pg-ui-xs" style={{ flex: 1, padding: 24 }}>
            No viewport component supplied — pass `canvasComponent` to
            PagedShell.
          </div>
        )}
        {chrome.has("panel-rail") &&
          !railHidden &&
          !focus &&
          panelRail &&
          panelRail.length > 0 && (
            <PanelRail
              items={panelRail}
              // A closed drawer is a hidden dock: a rail button opens it.
              panelsHidden={panelsHidden || (narrow && !drawerOpen)}
              onRevealPanels={() => {
                setPanelsHidden(false);
                if (narrow) setDrawerOpen(true);
              }}
            />
          )}
      </div>

      {/* Cockpit — the bottom mode switcher. */}
      {/* `> 1`, not `> 0`: a switcher offering ONE choice is a control
          that cannot do anything, and this project's own standard says a
          dead affordance is worse than an absent one — the user reads it
          as a fault in their own input. Solo mode registers exactly one
          mode; the six-mode editor is unaffected. */}
      {chrome.has("mode-bar") &&
        modes &&
        modes.length > 1 &&
        !railHidden &&
        !focus && <ModeSwitcher />}

      {chrome.has("palette") && (
        <DialogErrorBoundary
          id="command-palette"
          name={strings.t(DIALOG_NAMES.commandPalette)}
        >
          <CommandPalette />
        </DialogErrorBoundary>
      )}
      <DemoSpotlight />
      <DemoOverlay />
      {/* Each dialog in its own error net (chrome/ContainedError.tsx): one
       *   that throws closes and says so; the editor keeps working. */}
      <DialogErrorBoundary
        id="export-pdf"
        name={strings.t(DIALOG_NAMES.exportDialog)}
      >
        <ExportPdfDialog />
      </DialogErrorBoundary>
      {/* Editor ADR 1220 — File ▸ New document…. */}
      <DialogErrorBoundary
        id="new-document"
        name={strings.t(DIALOG_NAMES.newDocumentDialog)}
      >
        <NewDocumentDialog />
      </DialogErrorBoundary>
      <DialogErrorBoundary
        id="replace-document"
        name={strings.t(DIALOG_NAMES.replacePrompt)}
      >
        <ReplaceDocumentPrompt />
      </DialogErrorBoundary>
      {/* Editor ADR 1205 — what a dragged file will do, at the pointer. */}
      <DropIntentOverlay />
      {/* Editor ADR 1203 — the save state follows the open document. */}
      <SaveStateController />
      {/* Editor ADR 1204 — the recovery journal: checkpoints of unsaved
       *   work, and the prompt that offers a crashed session's back. */}
      <RecoveryController />
      <DialogErrorBoundary
        id="recovery"
        name={strings.t(DIALOG_NAMES.recoveryPrompt)}
      >
        <RecoveryPrompt
          sinks={{
            setStatus,
            pushWarning,
          }}
        />
      </DialogErrorBoundary>
      {/* Editor ADR "Operation feedback" — the one toast channel. */}
      <FeedbackToasts />

      {/* Canvas-app-specific integration: legacy hooks (keyboard
       *   shortcuts, camera tweens, text editing) that read from
       *   the editor contexts but live in apps/canvas because they
       *   key off canvas-specific helpers. Renders nothing. */}
      {children}
    </div>
  );

  // The cockpit's tab state mounts only on the cockpit path so the
  // legacy dockview layout keys survive while the flag is off.
  return cockpitActive ? (
    <CockpitStateProvider>
      {guardUnload && <UnsavedChangesGuard />}
      {debugHandlesEnabled() && (
        <DebugContextProbe targetRef={debugContextRef} />
      )}
      {shellBody}
    </CockpitStateProvider>
  ) : (
    shellBody
  );
}

/** Snapshot of the context dimensions only observable from inside the
 *  cockpit + edit-context providers. See `__canvas.debugContext`. */
interface DebugContextSnapshot {
  panels: { open: string[]; active: string | null };
  editContext: { type: string; scopeRoot: unknown; label: string } | null;
  inspectorContext: string | null;
  /** The tool the rail is acting as, plus every registered tool id.
   *  `effective` folds spring-loaded overrides over the deliberate base
   *  tool, which is the value the canvas actually dispatches on — a spec
   *  asserting `base` would miss exactly the class of defect that put
   *  AC-K1-2/3 red (a bare Meta keydown flipping the effective tool). */
  tools: {
    base: string | null;
    effective: string | null;
    registered: string[];
  };
  /** Registered command ids. The palette is the only place most of these
   *  are visible to a user, so this is the only way a spec can assert a
   *  command EXISTS separately from asserting the palette renders it. */
  commands: string[];
  /** Every `key -> command` the KeybindingRegistry holds.
   *  `KeybindingRegistry.list()` was written "for diagnostics + the future
   *  'Show keybindings' panel" and had ZERO call sites; this is the first.
   *  It is also what a Help > Keyboard shortcuts panel needs, so exposing
   *  it here means the panel and the tests read the same source rather
   *  than two hand-kept lists that drift. */
  keybindings: { key: string; command: string }[];
}

/** The picked file's handle is kept for Save to write back to only when
 *  Save may (`writesBackTo`): a module function, since the compiler does
 *  not lower a conditional inside the picker's `try` (ADR 229). */
function keepWriteBackHandle(
  scope: EditorScope,
  fileName: string,
  handle: WritableFileHandle,
): void {
  setOpenFileHandle(scope, writesBackTo(fileName) ? handle : null);
}

/** Renderless: warn before the tab closes on an edited document.
 *
 *  The editor displayed its dirty state honestly in two places — the
 *  mode bar's "Edited — not saved" and the doc title bar's "Edited" —
 *  and then never acted on it. There was no `beforeunload` handler
 *  anywhere in the app, no autosave, and no `File > Open recent`, so a
 *  closed tab took the work with it in silence.
 *
 *  `preventDefault()` plus a non-empty `returnValue` is the whole
 *  contract; browsers show their own wording and ignore ours, which is
 *  why there is no message to translate here. Registered ONLY while
 *  dirty — a permanently-installed handler makes every navigation away
 *  from a clean document prompt, which trains people to click through
 *  the dialog that is supposed to stop them.
 *
 *  This does not make the document safe, and must not be read as
 *  autosave. It buys a confirmation, nothing more. A document restored
 *  from the recovery journal and not saved since counts as unsaved
 *  (editor ADR 1204). */
function UnsavedChangesGuard() {
  const meta = useDocumentMeta();
  const saveState = useSaveState();
  const dirty =
    (meta?.dirty ?? false) ||
    (saveState.document?.origin.kind === "recovered" &&
      saveState.saved === null);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Legacy Chrome still wants the assignment; the string is never shown.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
  return null;
}

/** Dev-only renderless probe: reads the cockpit tab state + edit-context
 *  stack (both providers are in scope here, unlike at the `__canvas`
 *  publish site) and mirrors them into `targetRef` for the journey-test
 *  oracle, after each commit (a ref written during render keeps the
 *  component uncompiled, ADR 229). */
function DebugContextProbe({
  targetRef,
}: {
  targetRef: React.MutableRefObject<DebugContextSnapshot>;
}) {
  const cockpit = useOptionalCockpitState();
  const editStack = useOptionalEditContextStack();
  const registries = useRegistries();
  const tool = useOptionalTool();
  useLayoutEffect(() => {
    targetRef.current = {
      panels: {
        open: cockpit?.rightTabs ?? [],
        active: cockpit?.activeTab ?? null,
      },
      editContext: editStack?.active
        ? {
            type: editStack.active.type,
            scopeRoot: editStack.active.scopeRoot,
            label: editStack.active.label,
          }
        : null,
      inspectorContext: cockpit?.inspectorContext ?? null,
      tools: {
        base: tool?.toolState.base ?? null,
        effective: tool?.effectiveTool ?? null,
        registered: registries.tools.list().map((t) => t.id),
      },
      commands: registries.commands.list().map((c) => c.id),
      keybindings: registries.keybindings
        .list()
        .map((k) => ({ key: k.key, command: k.command })),
    };
  });
  return null;
}

/** The worker's `warning` envelope carries a `kind` discriminator; map it onto
 *  the journal's registered codes so a bundle reader gets a stable id rather
 *  than a stringly-typed one. Unknown kinds fall back to dispatch-error rather
 *  than being dropped — an unrecognised failure is still a failure. */
const WORKER_WARNING_CODES: Readonly<Record<string, string>> = {
  initFailed: "worker.init.failed",
  protocolMismatch: "worker.protocol.mismatch",
  sabDrift: "worker.sab.drift",
  dispatchError: "worker.dispatch.error",
  protocol: "worker.dispatch.error",
};

/** A warning the shell's flows word as one sentence (a load that failed, a
 *  page picture that did not render) as an operation's end: a toast, the
 *  same sentence again updating its count. A failed open of a document is
 *  also a Problems entry until a later open succeeds (UX audit F-02). */
function shellWarning(w: string): OperationReport {
  return {
    action: t(FEEDBACK_ACTIONS.shell),
    outcome: "recoverable-failure",
    title: w,
    key: `paged.shell|${w}`,
    source: "paged.shell",
  };
}

/**
 * Minimal error boundary so a panel / dockview crash leaves a
 * visible diagnostic instead of unmounting the whole shell.
 */
class DebugErrorBoundary extends React.Component<
  React.PropsWithChildren<{ label: string; scope: EditorScope }>,
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    // eslint-disable-next-line no-console
    console.error(`[${this.props.label}] caught:`, error);
    setDebugHandle(
      this.props.scope,
      "crash",
      `[${this.props.label}] ${error.message}\n${error.stack ?? ""}`,
    );
    // ADR 025 — record the crash. The console line and `__pagedCrash` are for
    // a developer watching live; this is for the person who hits it once and
    // exports a bundle. Neither the message nor the stack crosses: both
    // routinely carry disk paths and document content, so only the error KIND
    // and the boundary label do (stacks reach the export only through its
    // opt-in, default-OFF `crash` section).
    journal.record({
      code: "shell.panel.crash",
      severity: "error",
      data: {
        label: identOf(this.props.label) ?? "unknown",
        error: errorIdent(error),
      },
    });
  }
  render() {
    if (this.state.error) {
      return (
        <pre
          style={{
            padding: 16,
            color: "var(--status-error)",
            fontFamily: "var(--font-mono)",
          }}
        >
          [{this.props.label}] {this.state.error.message}
          {"\n"}
          {this.state.error.stack}
        </pre>
      );
    }
    return this.props.children;
  }
}

const shellStyle: React.CSSProperties = {
  fontFamily: "var(--font-sans)",
  background: "hsl(var(--paged-bg))",
  color: "hsl(var(--paged-fg))",
  display: "flex",
  flexDirection: "column",
  // The element the editor is mounted in decides its size (an embedding
  // host's container, or the page's full-viewport #root).
  height: "100%",
  width: "100%",
};

const bodyRowStyle: React.CSSProperties = {
  display: "flex",
  flex: 1,
  minHeight: 0,
};

const warningStyle: React.CSSProperties = {
  border: "1px solid var(--status-review)",
  background: "color-mix(in srgb, var(--status-review) 12%, transparent)",
  color: "var(--status-review)",
  borderRadius: "var(--radius-md)",
  padding: 8,
  fontSize: 12,
  margin: 8,
};

/** Sets the profile's feature switches once, before the first paint, so a
 *  feature the profile turns off is never drawn. */
function SeedFeatures({
  features,
}: {
  features?: Readonly<Record<string, boolean>>;
}) {
  const registries = useRegistries();
  const seeded = useRef(false);
  useLayoutEffect(() => {
    if (seeded.current || !features) return;
    seeded.current = true;
    for (const [id, on] of Object.entries(features)) {
      registries.features.set(id as FeatureId, on);
    }
  }, [registries, features]);
  return null;
}
