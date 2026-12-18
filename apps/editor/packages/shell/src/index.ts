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

// @paged-media/shell — application-shell scaffolding for the canvas
// editor. Owns the React state contexts, registries, docking
// substrate, and command palette per
// the original architecture spec §17 (not published; see `docs/architecture.md`).

// The shell's German (plan E10), registered with the shell.
import "./translations";

// Menu path segments and command categories in the editor's locale.
export { categoryLabel, menuLabel } from "./chrome/messages";

// ── State contexts ─────────────────────────────────────────────
// One editor's own stores (plan task E1).
export {
  createEditorScope,
  createEmitter,
  createValueStore,
  detachedEditorScope,
  EditorScopeProvider,
  scoped,
  scopeOf,
  useEditorScope,
  useScoped,
  type EditorScope,
  type Emitter,
  type ScopedKey,
  type ValueStore,
} from "./state/editor-scope";
export { TRANSFORM_MEMORY } from "./state/transform-memory";
export {
  editorStorage,
  memoryStorage,
  noStorage,
  pageStorage,
  setEditorStorage,
  useEditorStorage,
  type StorageAdapter,
} from "./state/storage";
export {
  flagCodec,
  JSON_CODEC,
  liveSetting,
  NUMBER_CODEC,
  bindStoredSetting,
  storedSetting,
  TEXT_CODEC,
  type LiveSetting,
  type LiveSettingOptions,
  type SettingChecks,
  type SettingCodec,
  type StoredSetting,
  type StoredSettingOptions,
} from "./state/stored-setting";
export {
  bindSetting,
  boundSettingIds,
  settingBinding,
  type SettingBinding,
} from "./settings/bindings";
// Direct Layout ST — the Settings directory: its window, its pages, the
// host's settings policy and the reset contract.
export {
  closeSettings,
  openSettings,
  revertSettings,
  settingsView,
  type SettingsTarget,
  type SettingsView,
} from "./settings/session";
export {
  applyHostSettingsPolicy,
  hostProvided,
  hostSettingsPolicy,
  isHostLocked,
  setHostSettingsPolicy,
  useHostSettingsPolicy,
  type HostManaged,
  type HostProvidedSetting,
  type HostSettingsPolicy,
} from "./settings/host-policy";
export { applyReset, planReset, type ResetPlan } from "./settings/reset";
export { registerSettingsPage } from "./settings/pages";
export {
  Choices as SettingsChoices,
  PageNote as SettingsNote,
  SettingRow,
  Toggle as SettingsToggle,
} from "./settings/rows";
export {
  DIRECTORY_ENTRIES,
  directoryEntry,
  type DirectoryEntry,
  type SettingsPageId,
} from "./settings/directory";
export { SETTINGS_COMMAND } from "./settings/settings-command";
export { useSetting } from "./settings/use-bindings";
export {
  DEFAULT_TEXT_SIZE,
  getTextSize,
  setTextSize,
  TEXT_SIZE_SETTING,
  TEXT_SIZES,
  useTextSize,
  type TextSize,
} from "./state/text-size";
export {
  EditorRoot,
  editorRootOf,
  listenForEditorKeys,
  ownsEvent,
  queryEditor,
  useEditorEscapeGuard,
  useEditorKeys,
  useEditorRoot,
  usePortalContainer,
  type EditorKeys,
} from "./state/editor-root";
export {
  debugHandlesEnabled,
  debugHandlesOf,
  setDebugHandle,
  type DebugHandles,
} from "./state/debug-handles";
// The interaction coordinator (editor ADR "The interaction coordinator").
export {
  INTERACTION_COORDINATOR,
  STALE,
  createInteractionCoordinator,
  interactionCoordinatorOf,
  interactionDebugView,
  useInteractionCoordinator,
  type ActiveSessionView,
  type EndResult,
  type GuardToken,
  type InteractionCoordinator,
  type InteractionSession,
  type InteractionSnapshot,
  type SessionSpec,
  type Stale,
  type CommittedSession,
} from "./interaction/coordinator";
// Editor ADR 1240, amendment 1 — what a committed canvas gesture did.
export {
  OPPOSITE_ANCHOR,
  TRANSFORM_ANCHORS,
  anchorOf,
  anchorPoint,
  isTransformAnchor,
  measureTransformIntent,
  roundPt,
  unionBox,
  type GestureMeasure,
  type MeasuredGeometry,
  type TransformAnchor,
  type TransformIntent,
} from "./interaction/transform-intent";
export {
  INTERACTION_OWNERS,
  INTERACTION_PHASES,
  OWNER_PRIORITY,
  ownerOfTool,
  ownerRank,
  type InteractionOwner,
  type InteractionPhase,
} from "./interaction/owners";
export type { EpochSnapshot } from "./interaction/epochs";
export type { TraceEntry } from "./interaction/trace";
export { InteractionProvider } from "./interaction/interaction-provider";
export { snapBypassHeld } from "./tools/snap-bypass";
export {
  hoverPreselectContribution,
  PICK_PREVIEW,
} from "./overlays/hover-preselect";
// Editor ADRs 1240, 1241 — what a previewed change will touch, outlined.
export { previewTargetsContribution } from "./overlays/preview-targets";
export {
  clearPreviewTargets,
  previewTargetsStore,
  showPreviewTargets,
  type PreviewTargets,
} from "./state/preview-targets";
export {
  MODIFIER_HINTS_ALWAYS_KEY,
  MODIFIER_HINTS_COMMAND,
  MODIFIER_HINTS_USES_KEY,
  MODIFIER_HINT_USES,
  ModifierHints,
  builtInHints,
  modifierHintsAlways,
  setModifierHintsAlways,
} from "./overlays/modifier-hints";
export {
  nextAbove,
  nextBelow,
  objectsOver,
  objectsUnder,
} from "./state/objects-under";
export { isLockedEntries, useLockedKeys } from "./state/locked";

export {
  CanvasClientProvider,
  useCanvasClient,
  useOptionalCanvasClient,
} from "./state/canvas-client-context";

export {
  DEFAULT_DENSITY,
  DENSITIES,
  DENSITY_COMMANDS,
  getDensity,
  setDensity,
  useDensity,
  type Density,
} from "./state/density";
export {
  CONTRAST_COMMANDS,
  CONTRAST_PREFERENCES,
  DEFAULT_CONTRAST,
  effectiveContrast,
  getContrastPreference,
  setContrastPreference,
  useContrast,
  useContrastPreference,
  type Contrast,
  type ContrastPreference,
} from "./state/contrast";
export {
  CameraProvider,
  cameraKeepingCentre,
  useCamera,
  useNavigationHistoryState,
  type ViewportSize,
} from "./state/camera-context";
export {
  createNavigationHistory,
  NAVIGATION_HISTORY_LIMIT,
  sameView,
  type Arrival,
  type Location,
  type LocationDoor,
  type LocationSelection,
  type NavigationEntry,
  type NavigationHistory,
  type NavigationHistoryState,
  type NavigationTrail,
  type ZoomStrategy,
} from "./state/navigation-history";
export {
  elementAddress,
  objectTarget,
  rangeTarget,
  requestFor,
  sameTarget,
  targetKey,
  type ObjectIdentity,
  type RangeIdentity,
  type TargetIdentity,
  type TargetRequest,
} from "./state/target-identity";
// What a style reaches and what a change of it moves (16.05, 16.06, 09.20,
// 13.15): the one impact model of every shared-definition edit.
// "Edit style…" as a review and its faces (16.05, 16.06, 09.20).
export * from "./style-review";
export {
  createStyleImpactCheck,
  describesNow,
  reviewPages,
  styleImpactOf,
  type DocumentRevision,
  type StyleChangeDraft,
  type StyleImpact,
  type StyleImpactCheck,
  type StyleImpactCheckOptions,
  type StyleImpactClient,
  type StyleImpactRequest,
  type StyleImpactState,
} from "./state/style-impact";
export {
  bindLocationCamera,
  locationText,
  type LocationCamera,
} from "./state/location-trail";
// The page selection: the pages picked in the Pages panel, apart from the
// viewed spread and the object selection.
export {
  clearPageSelection,
  getPageSelection,
  pageRange,
  pageSelectionIn,
  pagesPhrase,
  pickPage,
  setPageSelection,
  subscribePageSelection,
  usePageSelection,
  type PagePick,
} from "./state/page-selection";
export {
  currentPageIndex,
  pageAtDocumentPoint,
  viewportCentreInDocument,
  type PageBox,
} from "./state/current-page";
export { useCurrentPage, type CurrentPage } from "./state/use-current-page";
export {
  CALIBRATION_MAX_DPI,
  CALIBRATION_MIN_DPI,
  densityFromMeasurement,
  getScreenCalibration,
  setScreenCalibration,
  useScreenCalibration,
  type ScreenCalibration,
} from "./state/zoom-calibration";
export {
  isRecord,
  isStringArray,
  oneOf,
  parseStored,
  readStoredShape,
  type FieldCheck,
} from "./lib/stored-settings";
export {
  printOutputFacts,
  printReadinessLabel,
  printStandardLabel,
  printStandardReason,
  workingProfileLabel,
  type PrintOutputFacts,
  type PrintStandard,
} from "./lib/print-output";
export {
  chooseFiles,
  openFileChooserCount,
  type FileChooserOptions,
} from "./lib/file-chooser";
export {
  ACTUAL_SIZE_SCALE,
  calibratedScale,
  clampCamera,
  CSS_PX_PER_INCH,
  parseZoomPercent,
  PT_PER_INCH,
  zoomCameraTo,
  ZOOM_PRESET_SCALES,
  clampScale,
  ZOOM_MAX_SCALE,
  ZOOM_MIN_SCALE,
} from "./state/zoom-range";

export {
  DocumentProvider,
  useDocument,
  type LoadingState,
} from "./state/document-context";

export {
  SelectionProvider,
  SelectionSubset,
  useOptionalSelection,
  useSelection,
  type ActiveTool,
} from "./state/selection-context";
export { CANVAS_POINTER, type CanvasPointer } from "./state/canvas-pointer";
export { PLATE_VIEW, type PlateView } from "./state/plate-view";
// Editor ADRs 291, 292 — the document's data (data@1) for the editor's own
// surfaces; the app points it at the shared backend.
export {
  setDataDoorSource,
  setDataDropHandler,
  useDataService,
  useDataRevision,
  useDataDrop,
  DATA_FIELD_DRAG_TYPE,
  DATA_TABLE_DRAG_TYPE,
  DATA_RECORD_DRAG_TYPE,
  type DataDoorSource,
  type DataDrop,
  type DataDropHandler,
  type DataFieldDrag,
  type DataRecordDrag,
  type DataTableDrag,
} from "./state/data-door";
// Editor ADR 291 — the registered actions (actions@1) for the editor's own
// surfaces (the Data panel's picture column picker).
export {
  setRegisteredActionsSource,
  useRegisteredActions,
  type RegisteredActionsSource,
} from "./state/actions-door";
export {
  ALIGN_SCOPE,
  ALIGN_TO,
  alignScopeArgs,
  chooseKeyObject,
  clickKeyObject,
  effectiveKeyObject,
  isSameElement,
  previewAlignReference,
  type AlignScopeState,
  type AlignTo,
} from "./state/align-scope";
export type {
  PathEditAnchor,
  PathEditHit,
  PathEditMarquee,
  PathEditPointer,
  PathEditRelease,
  PathEditSession,
  PathEditView,
} from "./state/path-edit-session";

export {
  ContentSelectionProvider,
  heldTypingStyle,
  pinToPage,
  useContentSelection,
  useOptionalContentSelection,
  type PagePin,
  type TypingStyle,
} from "./state/content-selection-context";

// ── Tool stack (Concept 1) ─────────────────────────────────────
export {
  ToolProvider,
  useTool,
  useOptionalTool,
  SELECT_TOOL_ID,
  TEXT_TOOL_ID,
  HAND_TOOL_ID,
  DIRECT_SELECT_TOOL_ID,
  ZOOM_TOOL_ID,
  CONTEXT_SHARED_TOOL_IDS,
  VIEW_TOOL_IDS,
  startToolOf,
  toolStaysInContext,
  type ActiveToolState,
  type ToolChangeReason,
  type ToolContextValue,
} from "./state/tool-context";
export { useSpringLoadedTools } from "./tools/use-spring-loaded-tools";

export {
  ScreenModeProvider,
  useScreenMode,
  useOptionalScreenMode,
  SCREEN_MODES,
  type ScreenMode,
} from "./state/screen-mode-context";

export {
  CURSOR_CONTROLLER,
  CURSOR_LAYERS,
  createCursorController,
  holdCursor,
  resolveCursorCss,
  useCursorController,
  writeCursor,
  type CursorController,
  type CursorLayer,
} from "./tools/cursor";
export type { CursorSpec, CssCursorToken } from "./tools/cursor";
export type {
  GestureHandler,
  CanvasPointerEvent,
  OverlayContext,
  OverlayPrimitive,
  DeactivateReason,
} from "./tools/gesture-handler";
export { GestureSpine } from "./tools/gesture-spine";
export {
  layoutPageRects,
  type ShellPageRect,
} from "./cockpit/canvas-frame/page-layout";
export type {
  ToolOptionsSpec,
  ToolOptionField,
  ToolSettings,
} from "./tools/tool-options";
export {
  ToolSettingsProvider,
  useToolSettings,
} from "./state/tool-settings-context";
export {
  PAINT_TARGET,
  usePaintTarget,
  type PaintColor,
  type PaintTarget,
  type PaintTargetStore,
} from "./tools/paint-target";

export {
  FormattingAffectsProvider,
  useFormattingAffects,
  useOptionalFormattingAffects,
  type FillStrokeWell,
  type FormattingAffects,
} from "./state/formatting-affects-context";

export {
  OverlaySignalsProvider,
  useOverlaySignals,
  useOptionalOverlaySignals,
  type MarqueeRectPageLocal,
  type SelectionState,
  type ToolPreviewGrid,
  type ToolPreviewPath,
  type ToolPreviewPolyline,
  type ToolPreviewShape,
  // K-9 — what the tool-preview slot holds: one shape or a list.
  type ToolPreviewSlot,
  type ToolPreviewText,
  type ToolPreviewHandle,
  // W-20 — one retained plugin overlay layer.
  type OverlayLayerEntry,
} from "./state/overlay-signals-context";

// W2.8 — guide creation/drag state (rulers + overlay + controller).
export {
  GuideDragProvider,
  useGuideDrag,
  useOptionalGuideDrag,
  type GuideOrientation,
  type GuideDragState,
  type OptimisticGuide,
} from "./state/guide-drag-context";

// W2.9 — text-frame threading state (ports + controller + loaded
// cursor).
export {
  ThreadingProvider,
  useThreading,
  useOptionalThreading,
  type LoadedCursor,
  type ChainState,
} from "./state/threading-context";

// W3.A2 — table cell selection state (hit handler + Table panel +
// cell overlay).
export {
  TableSelectionProvider,
  useTableSelection,
  useOptionalTableSelection,
  tableCellElementId,
  type TableCellSelection,
} from "./state/table-selection-context";

// The gradient ramp, the swatch chooser and the colour destination line.
export * from "./color/public";

export {
  InstrumentationProvider,
  useInstrumentation,
} from "./state/instrumentation-context";

// ── Editor handle + registries provider ────────────────────────
export {
  PagedEditorProvider,
  usePaged,
  useOptionalPaged,
  type PagedEditor,
  type SceneImageInput,
  type SceneImageTileInput,
} from "./state/paged-editor";

export {
  createShellRegistries,
  RegistriesProvider,
  useRegistries,
  type ShellRegistries,
} from "./state/registries-context";
// ADR 229: read a registry during render through a view of it.
export {
  useNearViewport,
  useRegistryView,
  type NearViewport,
} from "./state/live";

// ── Registry primitives ────────────────────────────────────────
export {
  type CommandContribution,
  type CommandInvocation,
  type CommandInvocationEvent,
  type CommandObserver,
  type CommandRegistry,
  type DockEdge,
  type Disposable,
  type KeybindingContribution,
  type KeybindingRegistry,
  type MenuItemContribution,
  type MenuRegistrable,
  type MenuRegistry,
  type MenuRegistryEvent,
  type RouteChecked,
  type RouteContribution,
  type ContextTarget,
  CONTEXT_ROUTE,
  CONTEXT_TARGETS,
  MENU_ROUTE,
  isRouteContribution,
  itemOfRoute,
  reservedContextTarget,
  routeAddress,
  routeName,
  routeOfItem,
  type RouteBehaviour,
  type RoutePlacement,
  type OverlayContribution,
  type OverlayPageRect,
  type OverlayProps,
  type OverlayRegistry,
  type OverlayRegistryEvent,
  type PanelApi,
  type PanelContribution,
  type PanelProps,
  type PanelRegistry,
  type PanelRegistryEvent,
  WINDOW_CATEGORIES,
  type WindowCategory,
  type SemanticGroupRegistry,
  type Tool,
  type ToolContribution,
  type ToolId,
  type ToolGroupId,
  type ToolSectionId,
  type ToolClusterId,
  BUILT_IN_TOOL_CLUSTERS,
  type ToolStatus,
  type ToolRegistry,
  type ToolRegistryEvent,
  type VisibilityPredicate,
  DEFAULT_TOOLS,
  type ModeCockpitSlots,
  type ModeContribution,
  type ModeRegistry,
  type ModeRegistryEvent,
  type ModeToolbarProps,
  createModeRegistry,
  createPanelRegistry,
  createCommandRegistry,
  createSemanticGroupRegistry,
  createKeybindingRegistry,
  createMenuRegistry,
  createOverlayRegistry,
  createToolRegistry,
  entryApplies,
  isEnabled,
  panelBelongsHere,
  activeScopeContext,
  type ControlBarGroupContribution,
  type ControlBarGroupRegistry,
  type DocumentContextStore,
  type StatusItemContribution,
  type StatusItemRegistry,
  type MarginBandContribution,
  type MarginBandRegistry,
  createMarginBandRegistry,
  createPresentationRegistry,
  createViewRegistry,
  PRESENTATION_ATTR,
  type PresentationContribution,
  type PresentationRegistry,
  type ViewContribution,
  type ViewRegistry,
  createSubContextRegistry,
  type SubContextRegistry,
  type SubContextSpec,
  type SubContextState,
  createSearchProviderRegistry,
  resultOffered,
  type SearchAction,
  type SearchContext,
  type SearchProviderContribution,
  type SearchProviderRegistry,
  type SearchResult,
  type SearchRunContext,
} from "./registries";

// ── W3.2 — edit-context + object-type registries (B-02 / W-03) ──
export {
  createEditContextRegistry,
  createObjectTypeRegistry,
  resolveDoubleClick,
  type EditContextContribution,
  type ContentPointerEvent,
  type ContentWheelEvent,
  type ObjectTypeContribution,
  type EditContextCandidate,
  type EnteredEditContext,
  type EditContextRegistry,
  type ObjectTypeRegistry,
  type EditContextRegistryEvent,
  type ObjectTypeRegistryEvent,
  type DoubleClickResolution,
} from "./registries/edit-context";
// ── K-2 / S-06 — document importer + exporter registries (Wave 3 IO) ──
export {
  createImporterRegistry,
  createExporterRegistry,
  fileExtension,
  type ImporterContribution,
  type ImportRequest,
  type ExporterContribution,
  type ExportResult,
  type ImporterRegistry,
  type ExporterRegistry,
  type ImporterRegistryEvent,
  type ExporterRegistryEvent,
} from "./registries/document-io";
export {
  EditContextStackProvider,
  useContextExit,
  useEditContextStack,
  useOptionalEditContextStack,
  type ContextExit,
  type ContextLeave,
  type EditContextFrame,
  type EditContextStackValue,
  type EnterPoint,
} from "./state/edit-context-stack";
// Editor ADR 1214 — one way out of an edit context.
export {
  DEFAULT_EXIT_POLICY,
  askContextExit,
  attachContextExitPromptSurface,
  contextExitPrompts,
  resolveContextExit,
  resolutionOfAnswer,
  type ContextExitAnswer,
  type ContextExitPolicy,
  type ContextExitReason,
  type ContextExitResolution,
  type ContextExitState,
  type PendingContextExit,
} from "./state/context-exit";
export {
  createEditContextStore,
  editScopeOf,
  reduceEditContexts,
  scopeQueryOf,
  type EditContextAction,
  type EditContextEffect,
  type EditContextState,
  type EditContextStore,
  type EditScopeLike,
  type ScopeQuery,
} from "./state/edit-context-store";
export { ContextExitPrompt } from "./chrome/ContextExitPrompt";
// Editor ADR 1215 — Frame, Content, Edit.
export {
  IMAGE_CONTENT_CONTEXT,
  contentToPage,
  createImageContentContext,
  currentFrameLevel,
  frameLevelDepth,
  frameLevels,
  imageContentLevelOf,
  imageEditorOf,
  type FrameContentFacts,
  type FrameLevel,
  type FrameLevelId,
} from "./state/frame-content";
export { FrameLevelControl } from "./chrome/FrameLevelControl";
// Extensions ADR 1111 — what the document's pages are called.
export {
  capitalise,
  declaredPageNoun,
  useDeclaredPageNoun,
  type PageNoun,
} from "./state/page-noun";
export { pageToContentPoint } from "./state/content-point";
export {
  ContextTrail,
  EditContextBreadcrumb,
} from "./chrome/EditContextBreadcrumb";
export {
  readEnvelope,
  useEditContextEntry,
  type DoubleClickHit,
} from "./state/use-edit-context-entry";
export {
  SubContextController,
  storyEndOffset,
  useSubContextEntry,
  type SubContextDoubleClick,
} from "./state/sub-context-controller";
export {
  useSelectionObjectType,
  useSelectionEditContext,
  useSelectionMetadataOwner,
  type SelectionObjectType,
} from "./state/use-selection-object-type";

// ── Built-in commands ──────────────────────────────────────────
export {
  buildNewDocumentCommand,
  buildNewFromBriefCommand,
  openFile,
  openDocumentFile,
  mintBlankDocument,
  dropFile,
  dropFileAs,
  dropPlaces,
  PLACE_DROPPED_COMMAND,
  type PlaceDropPayload,
  PAGED_FILE_NEW_FROM_BRIEF,
  buildOpenIdmlCommand,
  closeDocument,
  PAGED_FILE_NEW,
  PAGED_FILE_OPEN_IDML,
} from "./state/commands/file-commands";
// File ▸ Open's picker (Open recent's Locate file, Direct Layout 13.02).
export { pickDocumentFile } from "./shell/registration/pick-document-file";
// Editor ADR 1220 — File ▸ New document…: the dialog, its presets and the
// setup a document is created from.
export {
  applyDocumentSetup,
  buildNewDocumentDialogCommand,
  PAGED_FILE_NEW_DIALOG,
  PAGED_FILE_PUBLICATION_SETUP,
  setupMutations,
} from "./state/commands/new-document";
export {
  NewDocumentDialog,
  notifyNewDocumentDialog,
} from "./chrome/NewDocumentDialog";
export {
  defaultSetup,
  paperFamilyOf,
  PRESETS,
  setupFromPayload,
  setupOfPreset,
  validateSetup,
  type NewDocumentSetup,
  type PresetCategory,
  type PresetId,
} from "./state/new-document-presets";
export {
  attachReplacePromptSurface,
  confirmDiscard,
  confirmReplace,
  isReplaceDeclined,
  replaceConfirmText,
  replaceDeclinedError,
  replacePrompts,
  documentSaver,
  setBeforeReplace,
  setDocumentSaver,
  type DirtySource,
  type PendingReplace,
  type ReplaceAnswer,
  type ReplaceRequest,
} from "./state/replace-guard";
export { ReplaceDocumentPrompt } from "./chrome/ReplaceDocumentPrompt";
// Editor ADR 1203 — the save state: the store the save reports into, and
// the header's status.
export {
  declareNextOrigin,
  documentNeedsSave,
  saveStateOf,
  useSaveState,
} from "./state/save-status";
export { SaveStateController } from "./state/save-state-controller";
export { SaveStatus, saveStatusLabel } from "./chrome/SaveStatus";
export { openLibraryDocument } from "./state/open-library-document";
// Editor ADR 1236 — the publication's readiness against its contract.
export {
  publicationReadinessOf,
  setPublicationReadiness,
  setReadinessOpener,
  usePublicationReadiness,
  type PublicationReadiness,
  type ReadinessLevel as PublicationReadinessLevel,
} from "./state/publication-readiness";
export { ReadinessBadge } from "./chrome/ReadinessBadge";
// Editor ADR "Operation feedback" — how an operation ended, said once:
// inline, the one toast channel, or Problems (UXI-FBK-001/002,
// UXI-ASY-009/010/011).
export {
  createOperationFeedback,
  isFailure,
  notifySinkOf,
  operationFeedbackOf,
  OPERATION_OUTCOMES,
  reportFromNotification,
  reportOperation,
  routeOf,
  severityOf,
  useFeedbackSnapshot,
  useOperationFeedback,
  wordFeedback,
  type DocumentChange,
  type FeedbackAction,
  type FeedbackChannel,
  type FeedbackProblem,
  type FeedbackSeverity,
  type FeedbackSnapshot,
  type FeedbackToast,
  type OperationFeedback,
  type OperationOutcome,
  type OperationReport,
  type WordedFeedback,
} from "./state/operation-feedback";
export { FeedbackToasts } from "./chrome/FeedbackToasts";
export { useFeedbackWiring } from "./shell/wiring/useFeedbackWiring";
export { setEngineRestart } from "./chrome/EngineFailureNotice";
export {
  lockRefusalOf,
  mutateReported,
  refusedMutationReport,
  setMutationReportSink,
  type LockRefusal,
} from "./state/mutate-reported";
export {
  DialogErrorBoundary,
  PanelErrorBoundary,
} from "./chrome/ContainedError";
// The application's modal dialogs: the shell dialog's focus handling
// (ADR 234, ADR 1206) under a surface of the caller's own.
export {
  ModalDialog,
  ModalDialogTitle,
  type ModalDialogProps,
} from "./components/ui/modal-dialog";
export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "./components/ui/popover";
// Editor ADR 1223 — the publication's issues on the page.
export {
  activateIssue,
  issuesByPage,
  publicationIssuesOf,
  rememberReturnView,
  setIssueActivator,
  setPublicationIssues,
  takeReturnView,
  usePublicationIssues,
  type IssueKind,
  type IssueSeverity,
  type IssuesSnapshot,
  type PublicationIssue,
} from "./state/publication-issues";
export {
  issueMarkersContribution,
  issueMarkersOf,
  type IssueMarker,
} from "./overlays/issue-markers";
// Editor ADR 1205 — what a dropped file will do, said before the drop.
export {
  carriesFiles,
  useDropIntent,
  type DropFileHandler,
  type DropIntentHandlers,
} from "./state/use-drop-intent";
export {
  extensionOf,
  isDocumentFile,
  isPicture,
  resolveDropIntent,
  revalidateDrop,
  type DropEpoch,
  type DropFile,
  type DropIntent,
  type DropIntentInput,
  type DropIntentKind,
  type DropTarget,
} from "./state/drop-intent";
export { dropTargetAt, type ResolvedDropTarget } from "./state/drop-target";
export {
  DropIntentOverlay,
  dropIntentDrag,
  type DropIntentDrag,
} from "./overlays/drop-intent-overlay";
export {
  pickerTypes,
  writesBackTo,
  type PickerImporter,
  type PickerType,
} from "./state/picker-types";
// Editor ADR 1204 — the recovery journal, as an editor uses it.
export {
  attachRecovery,
  recoveryCloseFor,
  discardCheckpoint,
  postponeCheckpoint,
  purgeCheckpoints,
  recoveryAttached,
  recoveryOffers,
  recoveryPoint,
  restoreCheckpoint,
  savedVersionOf,
  writeCheckpoint,
  type RecoveryAttachment,
  type RecoveryClose,
  type RecoveryOffers,
  type RecoveryPoint,
  type RecoveryPointView,
  type SavedVersion,
} from "./state/recovery";
export {
  EVERY_OPS as RECOVERY_EVERY_OPS,
  IDLE_MS as RECOVERY_IDLE_MS,
  MIN_INTERVAL_MS as RECOVERY_MIN_INTERVAL_MS,
  RecoveryController,
} from "./state/recovery-controller";
export { RecoveryPrompt } from "./chrome/RecoveryPrompt";
export {
  CanvasContextMenu,
  closeCanvasContextMenu,
  openCanvasContextMenu,
  type ContextMenuEntry,
  type PickableObject,
} from "./chrome/CanvasContextMenu";
export {
  buildExportAseCommand,
  buildImportAseCommand,
  importAseBytes,
  PAGED_LIBRARY_EXPORT_ASE,
  PAGED_LIBRARY_IMPORT_ASE,
} from "./state/commands/library-commands";
export {
  WorkflowModeProvider,
  useWorkflowMode,
  useOptionalWorkflowMode,
  type WorkflowMode,
  type BuiltInWorkflowMode,
} from "./state/workflow-mode-context";
export { ContextToolbar } from "./chrome/ContextToolbar";
export { ModeSwitcher } from "./chrome/ModeSwitcher";
export { PanelRail, type PanelRailItem } from "./chrome/PanelRail";
export { ThemeToggle } from "./chrome/Header";
export { SoftProofToggle } from "./chrome/SoftProofToggle";
export {
  DEFAULT_THEME,
  THEME_COMMANDS,
  THEME_PREFERENCES,
  ThemeProvider,
  effectiveTheme,
  getThemePreference,
  setThemePreference,
  useEffectiveTheme,
  useTheme,
  useOptionalTheme,
  useThemePreference,
  type EditorTheme,
  type ThemePreference,
} from "./state/theme-context";
export {
  buildExportPdfCommand,
  PAGED_FILE_EXPORT_PDF,
} from "./state/commands/export-commands";
// The Export PDF dialog and the job's PDF form (export-pdf.ts).
export * from "./export-pdf";
// The check results (Direct Layout plan §3): layout, PDF and file claims,
// each with its job, revision, run time and findings (checks.ts).
export * from "./checks";
// Editor ADR 1221 — the guided export's readiness check and preview facts.
export {
  exportAllowed,
  pageSpan,
  pdfPreviewFacts,
  pdfReadiness,
  type PdfDocumentFacts,
  type PdfExportPlan,
  type PreviewFact,
  type ReadinessCheck,
  type ReadinessLevel,
} from "./lib/export-readiness";

// ── Loaders ────────────────────────────────────────────────────
export {
  loadDocumentFile,
  documentLoadsBegun,
  editedWhileLoading,
  fetchDefaultFont,
  fetchDefaultFontFaces,
  setDefaultFontUrls,
  DEFAULT_FONT_FAMILY,
  onDocumentLoadLosses,
  openFailureKey,
  type DocumentLoadLosses,
  type DocumentLoaderCallbacks,
} from "./state/document-loader";
export {
  allowImportReplace,
  currentImportName,
  importReplaceAllowed,
  setPendingImportSource,
  takePendingImportSource,
} from "./state/import-source";
export {
  notifyImported,
  onImported,
  withImportHooksSuppressed,
  type ImportedFile,
} from "./state/import-hooks";

// ── Shell root ─────────────────────────────────────────────────
export { PagedShell, type PagedShellProps } from "./PagedShell";

// ── Direct Layout workspace (editor ADR 1251; the preview until the flip)
export {
  DIRECT_LAYOUT_COMMAND,
  DIRECT_LAYOUT_FEATURE,
  DIRECT_LAYOUT_PARAM,
  DIRECT_LAYOUT_VALUE,
  directLayoutChosen,
  directLayoutRequest,
  directLayoutSetting,
  isDirectLayout,
  profileDirectLayout,
  setDirectLayoutSetting,
  urlAsksForDirectLayout,
  type DirectLayoutInputs,
  type DirectLayoutRequest,
} from "./layout/direct/flag";
export {
  MOVE_PANEL_COMMAND,
  WORKSPACE_REDO_COMMAND,
  WORKSPACE_UNDO_COMMAND,
} from "./layout/direct/direct-layout-state";
export {
  allocateWorkspace,
  groupMinHeight,
  NOTHING_HIDDEN,
  type Allocation,
  type AllocatorInput,
  type BarAllocation,
} from "./layout/direct/allocator";
export {
  followSelection,
  lockPanel,
  panelLocksOf,
  type PanelLock,
  type PanelLocks,
} from "./layout/direct/PanelLock";
// The Focus workspace's regions (the brief's 07.12) and the shelf's
// check status (07.11), SH-2.
export {
  DEFAULT_FOCUS_REGIONS,
  FOCUS_REGIONS_KEY,
  focusRegionsOf,
  readFocusRegions,
  setFocusRegions,
  type FocusRegions,
} from "./layout/direct/focus-regions";
export { FOCUS_OPTIONS_COMMAND } from "./layout/direct/FocusOptionsDialog";
export {
  checkStatusOf,
  type CheckStatus,
  type CheckTone,
} from "./layout/direct/check-status";
// The panel-hide chord (ADR 1201 D-03, amendment of 2026-12-17).
export {
  CHROME_CHORD_KEY,
  DEFAULT_CHROME_CHORDS,
  checkChromeChord,
  chordOfEvent,
  chromeToggleChord,
  normalizeChord,
  setChromeToggleChord,
  type ChordCheck,
  type ChordRefusal,
} from "./focus/chrome-chord";
export { CHROME_CHORD_COMMAND } from "./shell/registration/useChromeToggles";

// ── Cockpit (the fixed publishing-cockpit layout) ──────────────
export {
  CockpitLayout,
  CockpitStateProvider,
  PanelHost,
  PANEL_RENAMES,
  RightDock,
  cockpitActionsOf,
  useCockpitActions,
  type CockpitActions,
  groupSpreads,
  isIdLikeLabel,
  navigateToPages,
  setCockpitPageNavigator,
  usePageNavigation,
  useCockpitState,
  useOptionalCockpitState,
  type CockpitLayoutProps,
  type CockpitState,
  type InspectorContext,
  type PageNavigator,
  type SpreadEntry,
  CANVAS_MIN_WORKING_PX,
  DOCK_DEFAULT_PX,
  DOCK_MAX_PX,
  DOCK_MIN_PX,
  ADAPTIVE_WORKSPACE_COMMAND,
  FOCUS_WORKSPACE_COMMAND,
  isAdaptiveWorkspace,
  isFocusWorkspace,
  setAdaptiveWorkspace,
  useAdaptiveWorkspace,
  setFocusWorkspace,
  useFocusWorkspace,
  useWorkspaceClass,
  workspaceClassOf,
  type DockId,
  type WorkspaceClass,
} from "./cockpit";

// ── Chrome ─────────────────────────────────────────────────────
export {
  CommandPalette,
  GO_TO_PAGE_COMMAND,
  goToPageQuery,
  notifyPalette,
  pageNamed,
} from "./chrome/CommandPalette";
export {
  paletteRecentsOf,
  parseRecents,
  type PaletteRecents,
} from "./chrome/palette-recents";
export {
  menuRevealOf,
  useMenuRevealAvailable,
  type MenuReveal,
  type MenuRevealRequest,
} from "./chrome/menu/reveal";
export {
  barPinsOf,
  pinOffered,
  useBarPinsAvailable,
  type BarPin,
  type BarPins,
} from "./state/bar-pins";
export {
  commandNeeds,
  unmetNeed,
  whenNeeds,
  type CommandNeed,
} from "./registries/command-reasons";
export { entryApplicability } from "./registries/types";
export { MenuBar } from "./chrome/menu/MenuBar";
export {
  MENU_PLACEMENT,
  isPlaced,
  menuPlacements,
  placed,
  placementOf,
} from "./chrome/menu/placement";
export {
  CONTEXT_MENU_ROOT,
  CORE_MENUS,
  buildMenuTree,
  findMenuLeaf,
  indexMenuLeaves,
  type MenuLeafPlace,
  type MenuLeaf,
  type MenuNode,
  type MenuSubmenu,
} from "./chrome/menu/tree";
export { nativeKey, prettyKey } from "./chrome/menu/accelerators";

// ── Icons (Concept 1 — shared tool + panel glyph resolver) ─────
export {
  Icon,
  hasIcon,
  type IconProps,
  TOOL_GLYPHS,
  PANEL_GLYPHS,
  UI_GLYPHS,
  CATALOGUE_ICONS,
  catalogueIcon,
} from "./icons";

// ── Hooks ──────────────────────────────────────────────────────
export { useModifierState, type ModifierState } from "./hooks/useModifierState";

// ── Keyboard focus (ADR 234) ───────────────────────────────────
export * from "./focus";
// ── One Escape (ADR 1207) ──────────────────────────────────────
export {
  ESCAPE_TIERS,
  escapeArbiterOf,
  escapeKeyEvent,
  isEscapeKey,
  useEscapeArbiter,
  useEscapeHandler,
  type EscapeArbiter,
  type EscapeHandler,
  type EscapeHandlerSpec,
  type EscapeOutcome,
  type EscapeResolution,
  type EscapeTier,
} from "./interaction/escape-arbiter";
export {
  ContributedControlBarGroups,
  StatusBar,
  useActiveScopeContext,
  useHasControlBarGroups,
} from "./chrome/ContributedBarItems";

// ── Gestures ───────────────────────────────────────────────────
export {
  useScrubGesture,
  type ScrubGesture,
  type ScrubGestureOptions,
  type ScrubPhase,
} from "@paged-media/ui";

// SDK Phase 1 — gesture SAB primitives moved to `@paged-media/client`
// alongside camera SAB and the framework-agnostic CanvasClient.
// Re-exported here so existing `@paged-media/shell` consumers keep
// working without an import-path change.
export {
  GestureBuffer,
  GESTURE_SAB_BYTES,
  GESTURE_MODIFIER_SHIFT,
  GESTURE_MODIFIER_ALT,
  supportsGestureSab,
  type GestureUpdateRecord,
} from "@paged-media/client";

// ── Overlay layer ──────────────────────────────────────────────
// paged.draw ADR 370 — the precision magnifier's rules.
export {
  MAGNIFIER_FACTOR,
  MAGNIFIER_KEY,
  MAGNIFIER_SIZE_PX,
  PRECISION_TOOL_IDS,
  magnifierPlacement,
  magnifierRegion,
  pointInLoupe,
} from "./overlays/precision-magnifier-geometry";
export {
  OverlayHost,
  caretContribution,
  contentGrabberContribution,
  elementSupportsPathEdit,
  hitMarkerContribution,
  marqueeContribution,
  toolPreviewContribution,
  pluginOverlayLayersContribution,
  renderPreviewShape,
  pageDecorationsContribution,
  isolationDimContribution,
  subContextContribution,
  subContextHole,
  marginBandContribution,
  layoutBalloons,
  isolationScopeRoot,
  isolationOutline,
  isolationVeilPath,
  marginGuidesContribution,
  marginGuides,
  pathEditContribution,
  resizeHandlesContribution,
  rotateHandleContribution,
  rulerGuidesContribution,
  guideOverlayContribution,
  selectionChromeContribution,
  threadingPortsContribution,
  threadLinesContribution,
  frameEdgesContribution,
  frameEdgePoints,
  baselineGridContribution,
  baselineGridLines,
  frameGridLines,
  BASELINE_GRID_MIN_SPACING_PX,
  oversetMarkersContribution,
  hiddenCharactersContribution,
  hiddenCharacterRuns,
  pagesInView,
  HIDDEN_CHARACTER_GLYPHS,
  HIDDEN_CHARACTERS_MIN_PX,
  proofSurfaceContribution,
  proofBox,
  dataMarkersContribution,
  elementOfPlacement,
  markersOf,
  type DataMarkerTone,
  commentPinsContribution,
  pinsOf,
  selectedCommentAddress,
  setCommentAnchorLookup,
  type CommentAnchorLookup,
  type CommentPin,
  tableCellOverlayContribution,
  snapLinesContribution,
  gridOverlayContribution,
  gridPath,
  PIXEL_GRID_MIN_SCALE,
  applyAffine,
  type IdmlAffine,
  type OverlayHostProps,
} from "./overlays";

// ── SDK Phase 3 — declarative catalog renderer + primitive leaves
export { CompositionRenderer, CatalogRegistryProvider } from "./catalog/render";
export {
  PropertySearchProvider,
  usePropertySearchQuery,
  normalizeSearch,
  matchesQuery,
  keywordTerms,
  compositionTerms,
  pathWords,
} from "./catalog/property-search";
export {
  createPreviewCommitter,
  usePreviewCommitter,
  type PreviewCommitter,
} from "./catalog/scrub-preview";
// ── W3.1 — the plugin SCHEMA-PANEL renderer (closes plugin-draw B-01):
//    renders a bundle's declarative `PanelSchema` from the catalog and
//    gates rows/sections on the bundle's published bindings.
export { SchemaPanelRenderer } from "./catalog/schema-panel-renderer";
export { resolveGate as resolveSchemaGate } from "./catalog/schema-gate";
export type {
  PanelSchema as ShellPanelSchema,
  PanelSchemaSection as ShellPanelSchemaSection,
  PanelSchemaRow as ShellPanelSchemaRow,
  SchemaGate as ShellSchemaGate,
  BindingsSurface as ShellBindingsSurface,
  SchemaPanelRendererProps as ShellSchemaPanelRendererProps,
  // B-01/G3 (schema v1.1, additive) — the list widget + applyEntity
  // vocabulary.
  WidgetCollectionBinding as ShellWidgetCollectionBinding,
  SchemaRowAction as ShellSchemaRowAction,
  SchemaListAction as ShellSchemaListAction,
  SchemaListSpec as ShellSchemaListSpec,
  // Schema v1.2 (additive) — tree rows / drag-reorder / inline rename.
  SchemaTreeSpec as ShellSchemaTreeSpec,
  SchemaListReorder as ShellSchemaListReorder,
  SchemaReorderAction as ShellSchemaReorderAction,
  SchemaReorderPayload as ShellSchemaReorderPayload,
  SchemaListRename as ShellSchemaListRename,
  SchemaRenameAction as ShellSchemaRenameAction,
  SchemaRenamePayload as ShellSchemaRenamePayload,
  // ADR 323 — the object-model property row (plugin-api panel schema).
  PanelSchemaWidgetRow as ShellPanelSchemaWidgetRow,
  PanelSchemaPropertyRow as ShellPanelSchemaPropertyRow,
  PropertyFieldAddress as ShellPropertyFieldAddress,
} from "./catalog/schema-panel-types";
export { isPropertyRow as isShellPropertyRow } from "./catalog/schema-panel-types";
// ── ADR 023 phase C — the HOST side of the binding-provider seam: the
//    hooks a host-owned panel uses to read/write through the shared
//    registry, with fall-through to core. The app builds the ONE
//    registry (plugin-sdk `createBindingProviderRegistry`) and injects
//    it here; the shell keeps a structural MIRROR of its host-facing
//    slice for the same reason schema-panel-types.ts mirrors the schema
//    contract (the shell does not depend on plugin-api).
export {
  BindingProviderProvider,
  useBindingProviderHost,
  useActiveBindingProviders,
  useCollectionPathOffered,
  useCollectionOpOffered,
  useProvidedCollection,
  useProviderProperty,
  useProviderFirstMutate,
  useSelectionPathWritable,
  resolveSelectionProperty,
  writeSelectionProperty,
  type ShellBindingProviderHost,
  type ShellActiveBindingProvider,
  type ShellBindingProviderScope,
  type ShellBindingTarget,
  type ShellBindingResolved,
  type ShellBindingReadResult,
  type ShellBindingWriteResult,
  type ShellBindingCollectionResult,
  type ProvidedCollection,
  type ProvidedProperty,
  type ProvidedWrite,
  type SelectionResolution,
  useContextWorkspace,
  useProvidedReadouts,
  type ContextWorkspace,
  type ShellWorkspace,
  type ShellWorkspaceGuide,
  type ShellWorkspaceResult,
  type ShellWorkspaceView,
  type ShellGuideEdit,
  type ShellReadoutSection,
  type ShellReadoutsResult,
  type ShellEyedropperResult,
} from "./catalog/binding-providers";
// Extensions ADR 340 — the geometry of an edit context's workspace.
export {
  workspaceDocRect,
  ptPerRulerUnit,
  pageToBase,
  baseToPage,
  snapToGuideStep,
  workspaceGridEvery,
} from "./state/context-workspace";
// The tree arithmetic is pure and exported so a panel (or a future
// virtualized primitive) can flatten the same way the renderer does.
export {
  buildSchemaTreeRows,
  visibleSchemaTreeRows,
  flatSchemaTreeRows,
  type SchemaTreeRow,
} from "./catalog/schema-tree";
// Editor-side BindingsSurface for host-owned schema panels (demo /
// consumer-proof panels, specs).
export { createLocalBindingsSurface } from "./catalog/local-bindings";
export {
  TogglePill,
  displayName,
  type ListLeafAction,
  type ListLeafTree,
  type ListLeafReorder,
  type ListLeafRename,
} from "./catalog/leaves";
export {
  useBindings,
  type ResolvedBinding,
  type BindingState,
} from "./catalog/binding-hook";
export {
  useCollection,
  useCollectionNames,
  useCollectionRead,
  useDocumentMeta,
  useDocumentStats,
  type CollectionRead,
} from "./catalog/use-collection";
export {
  PanelHeader as CockpitPanelHeader,
  Section as CockpitSection,
  Label as CockpitLabel,
  Row as CockpitRow,
  Btn as CockpitBtn,
  StatusPill,
  StatusBadge,
  PanelTarget,
  Value as CockpitValue,
  MetricTile,
  ComingSoon,
  statusColor,
  type StatusTone,
  type PanelStatus,
} from "./components/cockpit/kit";
export {
  AIAssistant,
  type AssistantKind,
} from "./components/cockpit/ai-assistant";
// Editor ADR 1241 amendment — the one consent card, also the Script panel's.
export { ConsentCard } from "./components/cockpit/ai-proposals";
export type { ClaudeRequest, ConsentPatch } from "./ai/proposal-session";
export {
  assistantSession,
  openAssistant,
  setAssistantOpener,
  type AssistantSession,
  type AssistantRun,
  type AssistantState,
  type AssistantView,
} from "./ai/assistant-session";
export {
  PoweredByClaude,
  type PoweredByClaudeProps,
} from "./ai/powered-by-claude";
export {
  AI_ASK_COMMAND,
  AI_PROXY_PATH,
  plainSummary,
  canvasScriptEngine,
  completeText,
  describeAiError,
  editorAiTransport,
  loadAiCatalog,
  runEditorAgent,
  undoBackTo,
  undoTop,
  type EditorAgentRequest,
} from "./ai/editor-ai";
export {
  AI_UNAVAILABLE_TEXT,
  aiUnavailableText,
  getAiAvailability,
  probeAiService,
  resetAiAvailability,
  setAiAvailability,
  useAiAvailability,
  type AiAvailability,
} from "./ai/availability";
export {
  ListRows,
  PanelToolbar,
  ToolbarBtn,
  type ListRowSpec,
  type ListRowBadge,
} from "./components/cockpit/list-rows";
export {
  ApplyList,
  type ApplyStyleItem,
  type ApplyStyleGroup,
} from "./components/cockpit/apply-list";
export { ReferencePointGrid } from "./components/cockpit/reference-point-grid";
export {
  registerBuiltInCatalogEntries,
  PAGED_INPUT_LENGTH,
  PAGED_INPUT_COLOR_SWATCH,
  PAGED_INPUT_NUMERIC_SCRUB,
  PAGED_INPUT_BOUNDS,
  PAGED_INPUT_COLLECTION_SELECT,
  PAGED_INPUT_TOGGLE_GROUP,
  PAGED_INPUT_SELECT,
  PAGED_INPUT_TOGGLE_SWITCH,
  PAGED_READOUT,
  PAGED_LIST,
  PAGED_LAYOUT_SECTION,
  PAGED_LAYOUT_CLUSTER,
  PAGED_LABEL,
  PAGED_INPUT_PROPERTY,
} from "./catalog/built-in";

// ADR 323 — the object model in the panel tree: the shared registry's
// structural mirror, the schema-driven field, and its pure model.
export {
  ObjectModelProvider,
  useObjectModel,
  useObjectProperty,
  type ObjectProperty,
  type ObjectPropertyRequest,
  type ObjectTarget,
} from "./catalog/object-model";
// Direct Layout 16.02: the character style, held at a caret, for every surface.
export * from "./catalog/character-style-property";
export {
  PropertyField,
  PropertyFieldLeaf,
  type PropertyFieldProps,
} from "./catalog/property-field";
export {
  ObjectFieldFrame,
  scopedBindTarget,
  useObjectBinding,
  useObjectField,
  wireTypeFor,
  type BindScope,
  type BindScopeOf,
  type ObjectBindingState,
  type ObjectField,
} from "./catalog/object-field";
export { BindPopover, type BindTarget } from "./catalog/bind-popover";
export { asPropertyFields } from "./catalog/property-field-migrate";
export {
  ObjectPropertyField,
  ObjectPropertyFrame,
  SchemaPropertyRow,
  useFieldTargets,
  type ObjectPropertyFieldProps,
  type ObjectPropertyFrameProps,
  type ResolvedFieldTargets,
} from "./catalog/object-property-field";
export {
  probeBound,
  OID_LABEL_KEY,
  checkArgs,
  formatValue,
  parseInput,
  reduceValues,
  resolveBindTarget,
  widgetFor,
  fieldValueOf,
  fieldValueStateOf,
  hasFieldValue,
  readStateOf,
  type FieldPresentation,
  type FieldState,
  type FieldWidget,
  type ValuedFieldState,
} from "./catalog/property-field-model";
export {
  createFieldDraftStore,
  fieldDraftKey,
  fieldDraftsOf,
  useFieldDraft,
  type FieldDraft,
  type FieldDraftStore,
} from "./catalog/field-draft";
export {
  clearPropertyMutation,
  lockOwnerOf,
  provenanceOf,
  usePropertyProvenance,
  useResetProperty,
  withProvenance,
  type PropertyProvenance,
} from "./catalog/property-provenance";
export type {
  ShellObjectModelHost,
  ShellObjectsSurface,
  ShellObjectValue,
  ShellObjectOp,
  ShellObjectWriteResult,
  ShellPropertySchema,
  ShellValueType,
  ShellStructField,
  ShellValueEdit,
} from "./catalog/object-model-types";

// Live-demo / playground scripting surface (the demo build + the docs playground
// consume these). The automation handle + narration overlay are dev/demo-gated
// at the mount site (PagedShell).
export {
  DemoSession,
  splitTopLevelStatements,
  buildAutomation,
  runDemoScript,
  runDemoScriptWithHandle,
  DemoOverlay,
  DemoSpotlight,
  demoShowInfo,
  demoHighlight,
  demoResetOverlay,
  demoSetGuideSide,
  type DemoGuideSide,
  type Statement,
  type SessionState,
  type SessionStatus,
  type DemoSessionOptions,
  type CanvasHandleLike,
  type DemoGlobals,
  type AutomationOptions,
  type PagedScriptApi,
  type EditorAutomationApi,
  type DemoNarrationApi,
  type DemoInfoRequest,
  type RunResult,
  type ObjectAutomationApi,
} from "./demo";
export { ObjectModelError, buildObjectAutomation } from "./demo";

// ── Actions — record / replay a command sequence ────────────────
export * from "./actions";

export {
  canChooseSaveLocation,
  commitOpenedFile,
  fileRevisionOf,
  getOpenFileHandle,
  importedSourceName,
  pendWriteBackHandle,
  pickPagedDestination,
  savesToLibraryOnly,
  setLibraryDestination,
  setOpenFileHandle,
  supportsFileHandles,
  writeBackToOpenFile,
  writeToChosenFile,
  writeToOpenFile,
  type DestinationChoice,
  type FileRevision,
  type OpenedFile,
  type WritableFileHandle,
  type WriteBackOptions,
  type WriteBackResult,
  type WriteFailureCode,
} from "./state/open-file-handle";
// Direct Layout 13.22 — a folder the user picks (Package for handoff).
export * from "./state/directory-handle";
// Direct Layout 13.11 and 13.12 — Save a working copy and Couldn't update
// file: the questions the save asks and the doors the app answers with.
export {
  askWorkingCopy,
  closeFileConflict,
  fileConflictOf,
  currentFileConflict,
  lastDownloadRequest,
  noteDownloadRequested,
  openFileConflict,
  saveDoorsOf,
  saveTargetOf,
  setSaveDoors,
  type FileConflict,
  type SaveTarget,
  type PendingWorkingCopy,
  type SaveDoors,
  type WorkingCopyAnswer,
  type WorkingCopyPurpose,
  type WorkingCopyRequest,
} from "./state/save-dialogs";
export { SaveWorkingCopyDialog } from "./chrome/file-dialogs/SaveWorkingCopyDialog";
export { FileConflictDialog } from "./chrome/file-dialogs/FileConflictDialog";

export {
  attachFileSource,
  declareDocumentSource,
  noteFileWritten,
  setDocumentSourceSink,
  sourceOfFile,
  type DocumentSource,
  type DocumentSourceSink,
  type IdentifiableFileHandle,
} from "./state/document-source";

// Editor ADR 1235: the layout variant the open document is
// (`currentLibraryRef`).
export {
  commitSave,
  currentLibraryDocument,
  currentLibraryRef,
  getLibrary,
  libraryVersion,
  setCurrentLibraryDocument,
  setCurrentLibraryRef,
  setLibrary,
  subscribeLibrary,
} from "./state/library-document";

export {
  EDITING_AID_TOGGLES,
  getViewToggle,
  resetViewToggles,
  setViewToggle,
  subscribeViewToggles,
  toggleViewToggle,
  viewModeOf,
  type EditingAidToggle,
  type ViewModeName,
  type ViewToggle,
} from "./state/view-toggles";
export {
  AID_OVERLAYS,
  EDITING_AID_LABELS,
  editingAidLabel,
  isProofMode,
  overlayShown,
  PROOF_HIDDEN_OVERLAYS,
  PROOF_SURFACE_OVERLAY,
  RENDER_AIDS,
} from "./state/editing-aids";
export { EditingAidsControl } from "./chrome/EditingAidsControl";
export {
  DETAIL_MIN_SCALE,
  OVERVIEW_HIDDEN_OVERLAYS,
  OVERVIEW_MAX_SCALE,
  zoomTier,
  type ZoomTier,
} from "./state/semantic-zoom";
// Editor ADR 245 — each editor's document unit, over its storage.
export {
  documentUnitStore,
  EditorDocumentUnitProvider,
} from "./state/document-unit";
export {
  DEFAULT_VIEW_PREFERENCES,
  gridStep,
  resetViewPreferences,
  setViewPreferences,
  subscribeViewPreferences,
  useViewPreferences,
  viewPreferences,
  type ViewPreferences,
} from "./state/view-preferences";
export {
  snapSettingsOf,
  workspaceViewOf,
  ViewSettingsSync,
} from "./state/view-settings-sync";

export {
  chromeStorageScope,
  scopedChromeKey,
  setChromeStorageScope,
} from "./state/chrome-storage-scope";

export {
  awaitPlacementPoint,
  cancelPendingPlacement,
  placementArmed,
  type PlacementOptions,
  type PlacementPoint,
} from "./state/pending-placement";

export {
  ALWAYS_IN_PALETTE,
  applicabilityOf,
  applicabilityHint,
  applicabilityStyle,
  type Applicability,
  type ApplicabilityStyle,
  type CommandApplicability,
  type CommandState,
  type SurfaceKind,
} from "./chrome/applicability";
export {
  ENTER_DIRECTIONAL,
  EXIT_DIRECTIONAL,
  FADE,
  SHARE_MOVE,
  TRANSITION,
  directionOf,
  transitionWith,
  type TransitionDirection,
} from "./view-transitions";

// The editor profile (docs/composable-editor.md §5).
export {
  REGION_IDS,
  baseProfile,
  BUNDLES_ENTRY,
  filterByRegion,
  railOffersTool,
  resolveProfile,
  closestPreset,
  unresolvedPreset,
  validateProfile,
  createIdAliases,
  panelRenames,
  deprecationWarning,
  migrateProfileIds,
  type DeprecatedId,
  type IdAliases,
  type IdDeprecation,
  type RegionDeprecationId,
  applyRegionEdit,
  excludedBy,
  globMatches,
  itemId,
  matchIndices,
  type BundleSelection,
  type CanvasFurniture,
  type CompactLayout,
  type EditorProfile,
  type ItemMatcher,
  type ProfileMode,
  type ProfileProblem,
  type RegionEdit,
  type RegionId,
  type RegionItem,
  type RegionSpec,
  type ResolvedProfile,
  type ResolvedRegion,
} from "./profile";
export {
  SessionPolicyProvider,
  useSessionRole,
  useSetSessionRole,
} from "./state/session-role";
export {
  ChromeRegionsProvider,
  chromeRegionsOf,
  useChromeOverride,
  useChromeRegions,
  type ChromeOverride,
  type ChromeRegions,
} from "./state/chrome-regions";
export {
  COMPACT_MAX_WIDTH_PX,
  TOUCH_TARGET_PX,
  WIDTH_BAND_MIN_PX,
  isCompactWidth,
  touchTargetStyle,
  useCompactLayout,
  useEditorWidth,
  useTouchSized,
  useWidthBand,
  widthBand,
  type WidthBand,
} from "./state/compact";
export {
  CHROME_FEATURES,
  FEATURE_KINDS,
  createFeatureStore,
  type FeatureContext,
  type FeatureId,
  type FeatureKind,
  type FeatureRule,
  type FeatureStore,
} from "./state/features";

export {
  focusThread,
  getFocusedThread,
  subscribeFocusedThread,
} from "./state/comment-focus";
