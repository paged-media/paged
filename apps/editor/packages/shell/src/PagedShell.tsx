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

// The shell root. Composes every provider, then the inner shell
// (`ShellChrome`): the shell's registrations (shell/registration/: the
// supplied panels, overlays, tools and modes, the Window menu, the chrome
// toggles, the built-in file and palette commands), its wiring
// (shell/wiring/: the operation feedback, the boot document, the worker's
// messages, the dev handles), and the body that lays the chrome out around
// the work area (layout/CockpitBody.tsx).
//
// Apps render `<PagedShell client={...} panels={...}>{integration}</PagedShell>`
// where `integration` is a (renderless) component that uses the
// editor hooks to install canvas-app-specific keyboard / camera /
// text-editing behavior. Keeping that outside PagedShell preserves
// the shell's app-agnostic surface — the canvas-specific hooks
// import from `apps/canvas/src/ui/` without dragging shell into
// canvas internals.

import {
  lazy,
  Suspense,
  useState,
  type ComponentType,
  type PropsWithChildren,
  type ReactNode,
} from "react";

import type { CanvasClient, SessionPolicy } from "@paged-media/client";

import {
  BindingProviderProvider,
  type ShellBindingProviderHost,
} from "./catalog/binding-providers";
import { ObjectModelProvider } from "./catalog/object-model";
import type { ShellObjectModelHost } from "./catalog/object-model-types";
import type { PanelRailItem } from "./chrome/PanelRail";
import { ActionsProvider } from "./actions/actions-context";
import { CockpitStateProvider } from "./cockpit/cockpit-state-context";
import {
  chooseDirectLayout,
  useDirectLayoutSettingCommand,
  type DirectLayoutRequest,
} from "./layout/direct/flag";
import { useFocusWorkspaceCommand } from "./cockpit/focus-workspace";

/** The Direct Layout workspace, fetched only when its flag is on. */
const DirectWorkspace = lazy(() => import("./layout/direct/DirectWorkspace"));
import { useAdaptiveWorkspaceCommand } from "./cockpit/workspace-class";
import { InteractionProvider } from "./interaction/interaction-provider";
import { CockpitBody } from "./layout/CockpitBody";
import type { ShellBodyProps } from "./layout/shell-body";
import type { ModeContribution } from "./registries/mode";
import type { OverlayContribution } from "./registries/overlay";
import type { PanelContribution, PanelProps } from "./registries/panel";
import type { ToolContribution } from "./registries/tool";
import type { ToolSettings } from "./tools/tool-options";
import type {
  CanvasFurniture,
  CompactLayout,
  RegionId,
  ResolvedRegion,
} from "./profile/types";
import { DebugContextProbe, DebugErrorBoundary } from "./shell/debug";
import { SeedFeatures } from "./shell/SeedFeatures";
import { shellWarning } from "./shell/shell-warning";
import { UnsavedChangesGuard } from "./shell/UnsavedChangesGuard";
import { useChromeToggles } from "./shell/registration/useChromeToggles";
import { useDefaultMenuItems } from "./shell/registration/useDefaultMenuItems";
import { useDerivedContributions } from "./shell/registration/useDerivedContributions";
import { useFileCommands } from "./shell/registration/useFileCommands";
import { usePaletteCommand } from "./shell/registration/usePaletteCommand";
import { useSuppliedContributions } from "./shell/registration/useSuppliedContributions";
import { useWindowMenu } from "./shell/registration/useWindowMenu";
import { useWorkflowModes } from "./shell/registration/useWorkflowModes";
import { useBootDocument } from "./shell/wiring/useBootDocument";
import { useCanvasDebugHandle } from "./shell/wiring/useCanvasDebugHandle";
import { useFeedbackWiring } from "./shell/wiring/useFeedbackWiring";
import { usePublishFps } from "./shell/wiring/usePublishFps";
import { useWorkerMessages } from "./shell/wiring/useWorkerMessages";
import { CameraProvider } from "./state/camera-context";
import { CanvasClientProvider } from "./state/canvas-client-context";
import { ChromeRegionsProvider, chromeRegionsOf } from "./state/chrome-regions";
import { dropFile, dropFileAs } from "./state/commands/file-commands";
import { ContentSelectionProvider } from "./state/content-selection-context";
import {
  StoryRangeProvider,
  type StoryRangeResolver,
} from "./state/story-range";
import { useContrastCommands } from "./state/contrast";
import { debugHandlesEnabled } from "./state/debug-handles";
import { useDensityCommands } from "./state/density";
import { useTouchTargets } from "./state/compact";
import { DocumentProvider } from "./state/document-context";
import { EditorDocumentUnitProvider } from "./state/document-unit";
import type { DropIntent } from "./state/drop-intent";
import { EditContextStackProvider } from "./state/edit-context-stack";
import { EditorRoot } from "./state/editor-root";
import {
  createEditorScope,
  EditorScopeProvider,
  type EditorScope,
} from "./state/editor-scope";
import { FormattingAffectsProvider } from "./state/formatting-affects-context";
import { GuideDragProvider } from "./state/guide-drag-context";
import { InstrumentationProvider } from "./state/instrumentation-context";
import { useOperationFeedback } from "./state/operation-feedback";
import { OverlaySignalsProvider } from "./state/overlay-signals-context";
import { usePageThumbnails } from "./state/page-thumbnails";
import {
  PagedEditorProvider,
  useOptionalPaged,
  type PagedEditor,
} from "./state/paged-editor";
import { ScreenModeProvider } from "./state/screen-mode-context";
import { SelectionProvider } from "./state/selection-context";
import { SessionPolicyProvider } from "./state/session-role";
import { TableSelectionProvider } from "./state/table-selection-context";
import { ThemeProvider, useThemeCommands } from "./state/theme-context";
import { ThreadingProvider } from "./state/threading-context";
import { ToolProvider } from "./state/tool-context";
import { ToolSettingsProvider } from "./state/tool-settings-context";
import { ViewSettingsSync } from "./state/view-settings-sync";
import {
  WorkflowModeProvider,
  type WorkflowMode,
} from "./state/workflow-mode-context";
import { useSpringLoadedTools } from "./tools/use-spring-loaded-tools";

const DEFAULT_SESSION: SessionPolicy = { role: "editor", overrides: [] };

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
  /** The value each tool option reads as while the user has not set it,
   *  per settings key (Direct Layout 12.12): the rail's popover, the
   *  contextual bar, Settings ▸ Tool options and the gesture read them
   *  alike, and resetting a tool returns to them. */
  toolOptionDefaults?: Readonly<Record<string, ToolSettings>>;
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
   * CanvasPanel). The fixed cockpit layout renders it in its canvas
   * slot; the canvas is not a panel. */
  canvasComponent: ComponentType<PanelProps>;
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
  /** The app's conversion of a text selection to the story range the
   *  engine counts (plugin-sdk's, over the story's text): every
   *  content-scope binding addresses the selection through it
   *  (`state/story-range.tsx`). Omitted/null = the offsets pass as they
   *  are, right only before the first paragraph break. */
  storyRanges?: StoryRangeResolver | null;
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
  /** The Direct Layout workspace's preview (editor ADR 1251): whether this
   *  build offers it, and whether the page asked for it. The profile's
   *  `chrome:workspace.directLayout` (in `features`) decides in every
   *  build; omitted, a preview build's request and stored toggle are not
   *  honoured either. Read once, when the shell mounts. */
  directLayout?: DirectLayoutRequest;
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
  toolOptionDefaults,
  headerExtras,
  notices,
  modes,
  panelRail,
  canvasComponent,
  bindingProviders,
  objectModel,
  storyRanges,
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
  directLayout,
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
  // Which body lays the chrome out, decided once (layout/direct/flag.ts):
  // the canvas hands its surface to the worker once, so the body never
  // changes under a mounted editor.
  const [direct] = useState(() =>
    chooseDirectLayout(scope ?? ownScope, features, directLayout),
  );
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
                                <ToolSettingsProvider
                                  defaults={toolOptionDefaults}
                                >
                                  <FormattingAffectsProvider>
                                    <SelectionProvider>
                                      <ContentSelectionProvider>
                                        <StoryRangeProvider
                                          resolver={storyRanges ?? null}
                                        >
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
                                                          bindingProviders ??
                                                          null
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
                                                                notices={
                                                                  notices
                                                                }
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
                                                                direct={direct}
                                                                preview={
                                                                  directLayout?.preview ===
                                                                  true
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
                                        </StoryRangeProvider>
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

/**
 * Inner shell — runs the shell's registrations and its worker wiring, then
 * renders the body. The hooks are called in this order on purpose: their
 * effects register and subscribe in the order the shell's always have.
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
  direct,
  preview,
  children,
}: PropsWithChildren<{
  panels: PanelContribution[];
  overlays?: OverlayContribution[];
  tools?: ToolContribution[];
  headerExtras?: ReactNode;
  notices?: ReactNode;
  modes?: ModeContribution[];
  panelRail?: PanelRailItem[];
  canvasComponent: ComponentType<PanelProps>;
  initialDocumentSizePt?: readonly [number, number];
  guardUnload: boolean;
  /** The Direct Layout workspace's body, not the cockpit's. */
  direct: boolean;
  /** The build offers unfinished surfaces: the Settings toggle shows. */
  preview: boolean;
}>) {
  // The workspace's own commands: the Focus workspace
  // (cockpit/focus-workspace.ts), Edit ▸ Settings ▸ Theme
  // (state/theme-context.tsx), Interface density (state/density.ts) and
  // Contrast (state/contrast.ts), and the adaptive workspace's switch
  // (cockpit/workspace-class.ts).
  useFocusWorkspaceCommand();
  useThemeCommands();
  useDensityCommands();
  useTouchTargets();
  useContrastCommands();
  useAdaptiveWorkspaceCommand();
  // Edit ▸ Settings ▸ Direct Layout workspace (preview), in a build that
  // offers unfinished surfaces (layout/direct/flag.ts).
  useDirectLayoutSettingCommand(preview);
  const paged = useOptionalPaged();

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
  useFeedbackWiring();
  // Solo mode — the boot artboard.
  useBootDocument(initialDocumentSizePt, setStatus);
  // Thumbnails for pages added or edited after the load pass.
  usePageThumbnails();
  usePublishFps();

  useSuppliedContributions(panels, overlays, tools);
  // The host's own tools — every other rail tool came from a bundle.
  const hostToolIds = new Set((tools ?? []).map((t) => t.id));
  useWindowMenu();
  const chromeHide = useChromeToggles();
  useDerivedContributions();
  useWorkflowModes(modes);
  useFileCommands(setStatus);
  usePaletteCommand();
  useDefaultMenuItems();
  const debugContextRef = useCanvasDebugHandle();
  useWorkerMessages(setStatus);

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

  const body: ShellBodyProps = {
    onFile,
    status,
    sinks: { setStatus, pushWarning },
    hostToolIds,
    chromeHide,
    headerExtras,
    notices,
    modes,
    panelRail,
    canvasComponent,
  };
  const services = (
    <>
      {guardUnload && <UnsavedChangesGuard />}
      {debugHandlesEnabled() && (
        <DebugContextProbe targetRef={debugContextRef} />
      )}
    </>
  );
  // The body: the one place that chooses how the chrome is laid out
  // around the work area. Every body takes the same props
  // (layout/shell-body.ts) over the same registries, commands, selection
  // and engine client: the cockpit, or the Direct Layout workspace when
  // its flag is on (layout/direct/flag.ts, editor ADR 1251). Each brings
  // the panel placement its docks answer (`cockpitActionsOf`).
  if (direct) {
    return (
      <Suspense fallback={null}>
        <DirectWorkspace {...body} services={services}>
          {children}
        </DirectWorkspace>
      </Suspense>
    );
  }
  return (
    <CockpitStateProvider>
      {services}
      <CockpitBody {...body}>{children}</CockpitBody>
    </CockpitStateProvider>
  );
}
