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

// @paged-media/plugin-api — the plugin contract (API v0.2), private in the
// workspace and published as `@paged-media/plugin-sdk/api` (PM-0008,
// amendment 3).
//
// HARD RULE: this package is TYPE-ONLY. Every export is `export
// type`; nothing here exists at runtime, so consuming a bundle never
// drags host code (React, the wasm loader) into its module graph.
// Bundles take values (facades, helpers) from `BundleHost` at
// activation — types from here, values from the host.
//
// Since the M1.1(a) vendoring pass (2026-06-06) this package OWNS
// its types: hand-written editor-contract shapes in ./editor, the
// engine wire types VENDORED in ./wire.d.ts (synced from the
// editor's generated tsify output via scripts/sync-wire.mjs). The
// EDITOR builds on this contract — its shell registries extend the
// contribution types (editor ADR 226) and apps/canvas/src/
// plugin-api-compat.ts asserts its handles — so drift fails the
// editor's typecheck, never a consumer's build. What's IN the
// façade is decided by what paged.draw / paged.web needed — gaps
// live in the consumers' BREAKAGE_LOG.md files.
//
// This package ships without its repository. A comment that names
// DESIGN.md, a file under docs/ or an ADR number means the one in
// https://github.com/paged-media/paged/tree/main/platform/extensions

import type { LossEntry, LossSeverity } from "./wire.js";

export type {
  PluginId,
  PluginManifest,
  PluginCapabilities,
  PluginContributions,
  NetworkCapability,
  DataProvidersCapability,
  DataCapability,
  ActionsCapability,
  StorageCapability,
  WasmArtifact,
  WasmPurpose,
  WorkersCapability,
  SecretsCapability,
  DocumentsCapability,
  GpuCapability,
  ObjectModelDeclaration,
} from "./manifest.js";

// ADR 323 — the object model: addresses (ADR 131), schema rows (ADR 132),
// the plugin contribution and the `host.objects` registry. DESIGN.md §21.
export type {
  Address,
  Selector,
  PropertyPathName,
  PageItemKind,
  StyleFamily,
  ParsedAddress,
  AddressKind,
  ValueType,
  StructField,
  ValueTypeKind,
  PropertySchema,
  IdmlSpelling,
  EffectKindDescriptor,
  EffectParamDescriptor,
  ContentSchema,
  ObjectErrorCode,
  ObjectValue,
  ObjectOp,
  PartChange,
  ObjectWrite,
  ObjectFollowUp,
  ObjectQuery,
  ObjectPredicate,
  ObjectKindContribution,
  TypedCommandContribution,
  ObjectModelContribution,
  ObjectModelHandle,
  ObjectWriteResult,
  ObjectCommandResult,
  ObjectChange,
  ObjectKindInfo,
  ObjectCommandInfo,
  ObjectsSurface,
  ObjectWriteOptions,
  TemplateFieldControl,
  TemplateFieldRef,
  TemplateFieldWrite,
  TemplateFieldKindContribution,
  TemplateFieldKindInfo,
  ListEdit,
  StructEdit,
  ValueEdit,
} from "./object-model.js";

// Extensions ADR 1112 — paged's object model (engine ADR 1322) as
// `host.model`: the shared shapes, and the kinds generated from the
// engine's object-model.json.
export type {
  ModelReference,
  ModelValueOptions,
  ModelBounds,
  ModelObjectArgument,
  ModelIndexedPath,
  ModelChange,
  ModelAbout,
  ModelObjectBase,
  ModelCollection,
  ModelEveryItem,
  ModelOpenOptions,
  ModelNewDocument,
  ModelExportOptions,
  ModelDocumentLifecycle,
  ModelLink,
  ModelFont,
  ModelXmlTag,
  ModelXmlElement,
  ModelSurface,
  ModelDoor,
} from "./model.js";

// The open documents as a bundle sees them (ADR 1117); W-22, the
// document.onDidOpen payload.
export type {
  ActiveDocumentChange,
  ActiveDocumentSurface,
  DocumentCopies,
  DocumentOpenedEvent,
  DocumentsDoor,
} from "./open-documents.js";
// The publication door (ADR 1114).
export type {
  PublicationCapability,
  PublicationDoor,
  PublicationSurface,
  SignOffRequest,
  SignOffResult,
} from "./publication.js";
export type * from "./model.generated.js";

export type { BlendModeInfo } from "./blend-modes.js";
export type { PictureFormatInfo, PictureInfo } from "./picture-formats.js";
export type { BundleHandle, PagedBundle } from "./bundle.js";
export type {
  EditContextCommitResult,
  EditContextEntryMode,
  EditContextPendingWork,
  EnterEditContextOptions,
  ExitEditContextOptions,
} from "./context-exit.js";

export type * from "./view-surface.js";
export type {
  BundleHost,
  StringsSurface,
  MessageParams,
  ContributionSurface,
  SceneLayerSurface,
  SceneLayerSubmitResult,
  SceneImage,
  SceneImageTile,
  SceneImageSubmitOptions,
  WillSaveEvent,
  ToolsSurface,
  ToolSettingValue,
  ImagesSurface,
  ImageResourceClaimOptions,
  TileBytes,
  WorkersSurface,
  BundleWorker,
  SpawnWorkerOptions,
  ModulesSurface,
  HostedModule,
  SecretsSurface,
  SecretMaterial,
  DocumentSurface,
  SvgExportRequest,
  SvgExportResult,
  SvgImportRequest,
  SvgImportResult,
  PsdLayersPlaceRequest,
  PsdLayersPlaceResult,
  MutateOptions,
  UndoLog,
  UndoLogStep,
  SwatchDisplay,
  MutateWithBytesOptions,
  SelectionSurface,
  ViewportSurface,
  TextRange,
  RenderSurface,
  RenderSnapshotOptions,
  RenderedPage,
  RenderedElement,
  RenderElementOptions,
  RenderRect,
  RenderLayersOptions,
  RenderedLayer,
  RenderedLayers,
  RenderStory,
  RenderStoryParagraph,
  RenderStoryRun,
  RenderStoryOptions,
  TextSurface,
  TextMetrics,
  TextCaret,
  TextSelection,
  TextPropertyRead,
  TextPropertyWrite,
  TextFormatResult,
  // Extensions ADR 348 amendment 1 — find and replace on host.text.
  TextFindMode,
  TextFindSpec,
  TextFindHit,
  TextFindResult,
  TextReplaceSpec,
  TextReplaceResult,
  FrameChainLink,
  // B-22 (protocol v57) — the planar-region read door's result shapes.
  PlanarFace,
  // Engine ADR 1395 — a gap an open input leaves in the arrangement.
  PlanarEdge,
  PlanarGap,
  PlanarRegionsOptions,
  PlanarRegionsResult,
  StoryContent,
  ParagraphContent,
  RunContent,
  OverlaySurface,
  // W-20 — a retained, data-only overlay layer.
  OverlayLayer,
  // Extensions ADR 339 — handle sets and the host-drawn transform box.
  OverlayHandleSet,
  OverlayHandleSpace,
  OverlayHandleSpec,
  // Extensions ADR 1103 — host-tool drags of a handle set.
  OverlayHandleDrag,
  OverlayHandleDragListener,
  ProjectiveMatrix,
  TransformQuad,
  TransformBoxMode,
  TransformBoxOperation,
  TransformBoxUpdate,
  TransformBoxOptions,
  TransformBoxSession,
  TransformBoxSurface,
  ShellSurface,
  OpenPanelOptions,
  PanelFocus,
  FilePickerOptions,
  PickedFile,
  // K-10 — the save-file door's payload (the inverse of PickedFile).
  SaveFileOptions,
  // Editor ADR 1266 — the print dialog on a PDF a module wrote.
  PrintPdfOptions,
  PrintPdfOutcome,
  ShellFiles,
  StorageSurface,
  BlobSurface,
  BlobUsage,
  PartsSurface,
  MediaSurface,
  MediaRead,
  MediaStoreOptions,
  NativeDocumentSurface,
  NewDocumentPages,
  DocumentsSurface,
  OpenDocumentOptions,
  OpenDocumentResult,
  PdfExportHooks,
  PdfExportResult,
  NetworkSurface,
  ConsentResult,
  LossReport,
  DataSurface,
  DataService,
  DataServiceHandle,
  ActionsSurface,
  ActionDefinition,
  ActionInfo,
  ActionStep,
  ActionRunResult,
  ActionContext,
  ActionAsset,
  ActionValueKind,
  DiagnosticsSurface,
  NotifySurface,
  Notification,
  NotifyOutcome,
  JournalSurface,
  JournalRecord,
  BindingsSurface,
  Diagnostic,
  DocumentChangeEvent,
  MutationOutcome,
  Disposable,
  PluginLogger,
  EditContextContribution,
  ObjectTypeContribution,
  EditContextCandidate,
  EnteredEditContext,
  EditContextHistory,
  EditContextExitPolicy,
  ObjectVerb,
  PageNoun,
  ContentPointerEvent,
  ContentWheelEvent,
  EditContextDescriptor,
  ObjectTypeDescriptor,
  PluginMetadataEnvelope,
  ObjectTypeBaker,
  BakeContext,
} from "./host.js";
export type { MenuContribution } from "./host-menu.js";
export type {
  DataAssetColumn,
  DataAssetColumnDef,
  DataBindingInfo,
  DataBindingSpec,
  DataBindingStatus,
  DataChange,
  DataEvaluation,
  DataIssue,
  DataPipelineStep,
  DataPlaced,
  DataPlacement,
  DataRange,
  DataRecordRef,
  DataRecordStatus,
  DataRowEdit,
  DataTableInfo,
  DataTransformDef,
  DataView,
  DataViewFilter,
  DataWriteResult,
} from "./data-tables.js";
export type {
  ProviderField,
  ProviderSchema,
  ProviderRecordSet,
  DataProviderRegistration,
  DataProviderHandle,
  DataProviderInfo,
  DataProviderSnapshot,
  DataProvidersSurface,
} from "./data-providers.js";

export type {
  PanelSchema,
  PanelSchemaSection,
  PanelSchemaRow,
  SchemaPanelContribution,
  SchemaPanelRenderer,
  SchemaPanelRendererProps,
  WidgetValueBinding,
  BindingRef,
  SchemaGate,
  // Schema v1.1 — the list/collection tier (B-01 list widget + G3
  // applyEntity write). Additive; see DESIGN.md §12.6.
  WidgetCollectionBinding,
  SchemaRowAction,
  SchemaListAction,
  SchemaListSpec,
  // The object-model property row (ADR 323, design §4).
  PanelSchemaWidgetRow,
  PanelSchemaPropertyRow,
  PropertyFieldAddress,
  PropertyFieldStyle,
  PropertyFieldOption,
  PropertySubField,
  PropertyListPresentation,
  // Schema v1.3 — renderer v2: header, arrangement, list search and
  // filters, command and read-only rows, thumbnails, durations, "never".
  SchemaText,
  SchemaNumber,
  SchemaListSearch,
  SchemaListFilter,
  SchemaChoice,
  SchemaCommandSpec,
  PropertyTimeUnits,
  PropertyNever,
  PanelSchemaHeader,
  PanelSchemaArrange,
} from "./panel-schema.js";

export type {
  WidgetSurface,
  ColorPickerProps,
  CodeEditorProps,
  CodeEditorDiagnostic,
  CodeEditorLanguage,
  PropertyFieldProps,
  PropertyFrameProps,
  PropertyFieldTarget,
  NumericFieldProps,
  NumericFieldCommit,
  NumericRelativeEdit,
  FieldValueState,
  CheckboxProps,
  CheckboxDifference,
  SelectProps,
  SelectOption,
  SliderProps,
} from "./widgets.js";

// ADR-023 phase A — BINDING PROVIDERS: one host-owned panel, and while
// an edit context is active the owning plugin resolves what that panel
// binds to (paths / collections / structural ops; reads + writes).
export type {
  BindingTarget,
  BindingPropertyRequest,
  BindingPropertyWrite,
  BindingCollectionRequest,
  BindingRowRequest,
  BindingRead,
  BindingResolved,
  BindingDecline,
  BindingWrite,
  BindingCollection,
  ProvidedLinkRow,
  BindingOp,
  BindingProvider,
  BindingProviderScope,
  BindingProviderHandle,
  // What the HOST reads back (the editor's shared panel, phase C).
  BindingReadResult,
  BindingWriteResult,
  BindingCollectionResult,
  ActiveBindingProvider,
  // Extensions ADR 340 — the workspace (rulers, guides, grid) and
  // readout lanes.
  BindingReadoutSurface,
  BindingRulerUnit,
  BindingWorkspace,
  BindingWorkspaceGuide,
  BindingWorkspaceRead,
  BindingGuideEdit,
  BindingWorkspaceView,
  BindingReadoutRow,
  BindingReadoutSection,
  BindingReadoutRequest,
  BindingReadoutsRead,
  BindingEyedropperRequest,
  BindingEyedropperRead,
  BindingEyedropperResult,
  BindingWorkspaceResult,
  BindingReadoutsResult,
} from "./binding-provider.js";

export type {
  AssetSurface,
  AssetKind,
  DecodedImage,
  DocumentFontOutcome,
  FontFaceAsset,
  FontFaceFormat,
} from "./assets.js";

// C-6 (I-06) — the renderer resource-provider wire shape, re-exported
// so the editor channel + the SDK adapter share one tile type.
export type { ProviderTileWire, SnapshotPng } from "./wire.js";

// v67 (RFI C-68) — `host.document.snapPoint`'s query and answer.
export type {
  SnapPointQuery,
  SnapPointResult,
  SnapPointHit,
  SnapAxisHit,
  SnapSegmentHit,
  SnapExclude,
  SnapSource,
  SnapSettings,
} from "./wire.js";

// `host.document.dryRun`'s query and answer (engine ADRs 1310, 1382).
export type { PreviewQuery, PreviewReport, PreviewSnapshot } from "./wire.js";
// `host.document.provenance` and `styleImpact`'s queries and answers
// (engine ADR 1389).
export type {
  PropertyFact,
  PropertyProvenance,
  ProvenanceItem,
  ProvenanceQuery,
  ProvenanceReport,
  RunFacts,
  StyleChain,
  StyleChange,
  StyleImpactQuery,
  StyleImpactReport,
  StyleRef,
  ValueSource,
} from "./wire.js";
// `host.document.lookup` and `pageDeleteConsequences`' queries and answers
// (engine ADRs 1390, 1394, 1500, 1501).
export type {
  BrokenThread,
  ConditionUse,
  CrossReferenceResult,
  DeclaredFont,
  GlyphCoverage,
  HeaderFrame,
  HeaderMaster,
  LookupAnswer,
  LookupQuery,
  PageDeleteConsequences,
  ParagraphNumbering,
  PictureOnPage,
  PrintedField,
  SectionHeaders,
  StyleExportTag,
  SwatchUse,
  TableCellFacts,
  TableFacts,
  TextFieldKind,
  TextFieldOccurrence,
  WrapContour,
} from "./wire.js";
// Engine ADR 1581 — how the paragraph after an `insertBreak` starts.
export type { StoryBreak } from "./wire.js";
// `host.document.inkAt` and the plate view's settings (engine ADR 1391).
export type { DocumentPlateReads } from "./plates.js";
export type {
  InkAtPlate,
  InkAtReading,
  PlateViewMode,
  PlateViewSettings,
} from "./wire.js";

// Engine ADR 1037 — one step of an image frame's filter stack, the item of
// the `imageAdjustments` value `frameImageAdjustments` carries.
export type { RasterOp } from "./wire.js";
// Extensions ADR 345, amendment 1 (C6) — movie and sound frames (engine ADR 1027).
export type { MediaItem, MediaKind, MediaPlay, MediaSource } from "./wire.js";

// Engine ADR 1099 — `host.document.placePsdLayers`' options.
export type { PsdPlaceOptions } from "./wire.js";
// Engine ADR 1031 — `host.document.importSvg` / `exportSvg`'s options and
// their report.
export type {
  SvgExportOptions,
  SvgImportOptions,
  SvgImportText,
  SvgReport,
  SvgTextMode,
} from "./wire.js";
// Capability register C18 — the one loss report shape (engine `paged_loss`).
export type { LossEntry, LossSeverity };
/** The rows of an `SvgReport`: the shared {@link LossEntry}. */
export type SvgNote = LossEntry;
/** How an SVG construct fared: the shared {@link LossSeverity}. */
export type SvgNoteSeverity = LossSeverity;

// One element a mutation minted (`MutationOutcome.minted`): the element,
// the `bindCreated` handle that named it, and the story minted with it.
export type { MintedElement } from "./wire.js";
// `host.documents.exportPdf`'s options and its structured findings.
export type { ExportPdfWireOptions, PreflightFinding } from "./wire.js";
export type { CommentSummary } from "./wire.js";
// Engine ADR 1533 — a row of the `links` collection, with the resolution a
// picture misses (`belowPpi`).
export type { LinkSummary } from "./wire.js";

export type {
  MlCapability,
  MlTier,
  MlImage,
  MlMask,
  MlBox,
  MlPoint,
  MlProviderInfo,
  MlProgress,
  MlCallOptions,
  MlAnswered,
  MlSegmentRequest,
  MlSegmentResult,
  MlMattingRequest,
  MlMattingResult,
  MlInpaintRequest,
  MlImageResult,
  MlSuperresRequest,
  MlLandmarksRequest,
  MlFace,
  MlLandmarksResult,
  MlGenerateRequest,
  MlEditRequest,
  MlRequests,
  MlResults,
  MlSurface,
} from "./ml.js";

export type {
  CommentAnchor,
  CommentTextAnchor,
  CommentRow,
  CommentThread,
  CommentFilter,
  CommentAuthor,
  CommentWriteResult,
  CommentsSurface,
  CommentAnchorGeometry,
  CommentAnchorContribution,
} from "./comments.js";

export type {
  WorkbookRange,
  WorkbookRangeRole,
  WorkbookEditRequest,
  WorkbookEditorProps,
  WorkbookEditSession,
  WorkbookEditorContribution,
  WorkbooksSurface,
} from "./workbooks.js";

export type {
  ClipboardSurface,
  ClipboardPayload,
  ClipboardPicture,
  TabularClipboard,
} from "./clipboard.js";

export type * from "./contributions.js";
export type * from "./mutations.js";
