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

// @paged-media/plugin-sdk — the runtime layer over
// `@paged-media/plugin-api` (DESIGN.md §5). Owns the in-process
// BundleHost implementation, the loader, version negotiation, and
// the gesture kit; faster-moving than the API tier, but the same
// rule applies: helpers earn their place when a real bundle needs
// them.

export {
  charToContent,
  contentToChar,
  paragraphTexts,
  wordAroundCaret,
} from "./text-selection.js";
export { defineBundle } from "./define-bundle.js";
export {
  createHeadlessHost,
  inMemoryWillSave,
  inMemoryToolSettings,
  type HarnessOptions,
  type HeadlessHost,
  type HeadlessHostHandle,
} from "./harness.js";
export {
  checkManifestConformance,
  diffManifestContributions,
  CONTRIBUTION_CATEGORIES,
  type ContributionCategory,
  type CategoryDrift,
  type ManifestAllowance,
  type ManifestConformanceOptions,
  type ManifestConformanceReport,
  type RegisteredContributions,
} from "./harness-conformance.js";
export {
  type RecordedContribution,
  type RecordedMenuEntry,
} from "./harness-registries.js";
export {
  loadHeadlessEngine,
  resolveCanvasWasm,
  readVendoredWireVersion,
  protocolFromVersion,
  CANVAS_WASM_PKG,
  type HeadlessCanvasWorker,
  type LoadedEngine,
  type LoadHeadlessEngineOptions,
} from "./wasm-loader.js";
export type { HeadlessDocuments } from "./harness-documents.js";
export type { HostFace } from "./harness-fonts.js";
export { DisposableStore, toDisposable } from "./disposables.js";
export {
  englishStrings,
  formatMessage,
  type StringsBacking,
} from "./strings.js";
// Test doubles beside the harness: an in-memory storage backing and a
// silent console, so a bundle's suite hand-rolls neither.
export {
  mapBacking,
  silentConsole,
  fakeDataService,
  type FakeDataTable,
  fakeMlProvider,
  type FakeMlProvider,
  type FakeMlProviderOptions,
  fakeWorkbookEditor,
  type FakeWorkbookSession,
} from "./testing.js";
// Extensions ADR 1102 — the workbook door's shared registry and the
// consumer's surface over it.
export {
  createWorkbookEditorRegistry,
  createWorkbooksSurface,
  type WorkbookEditorBackend,
} from "./doors-workbooks.js";
export type { DocumentsBackend } from "./doors-documents.js";
export type { NativeDocumentBackend } from "./doors-native-document.js";
export type {
  ActiveDocumentEvent,
  DocumentCopy,
  OpenDocumentsBackend,
} from "./open-documents.js";
// Extensions ADR 1114 — how a host asks the person to sign off.
export type { PublicationBackend } from "./doors-publication.js";
// Extensions ADR 1101 — the comments door's surface builder, the shared
// anchor registry behind `contribute.commentAnchor`, and the row grouping.
export {
  createCommentAnchorRegistry,
  createCommentsSurface,
  threadsOf,
  type CommentAnchorBackend,
} from "./doors-comments.js";
// Extensions ADR 1100 — the ML doors' shared backend, the request checks,
// and the client of the local generative host (Tier B) with its provider.
export {
  createMlRegistry,
  checkMlRequest,
  mlFeature,
  mlUnavailable,
  ML_CAPABILITIES,
  ML_MAX_REFERENCES,
  type MlBackend,
  type MlProvider,
  type MlProviderAnswer,
  type MlProviderHandle,
} from "./doors-ml.js";
export {
  createMlHostClient,
  mlHostProvider,
  maskToImage,
  imageToMatte,
  toBase64,
  MlHostError,
  ML_HOST_DEFAULT_URL,
  type MlHostClient,
  type MlHostClientOptions,
  type MlHostConfig,
  type MlHostHealth,
  type MlHostJob,
  type MlHostJobRequest,
  type MlHostJobState,
  type MlHostProvider,
  type MlHostProviderOptions,
  type MlPngCodec,
} from "./ml-host-client.js";
export {
  mlObjectModel,
  ML_EDIT_COMMAND,
  ML_GENERATE_COMMAND,
} from "./ml-commands.js";
// Extensions ADRs 343, 344 — the data door's and the action registry's
// shared backends (the editor builds one of each and injects it into every
// bundle host), and the cache key of an action chain.
export {
  createDataRegistry,
  createActionRegistry,
  actionKey,
  type DataBackend,
  type ActionBackend,
} from "./doors-data-actions.js";
export {
  API_GENERATION_RANGE,
  API_VERSION,
  explainApiMismatch,
  satisfiesApiVersion,
} from "./version.js";
export {
  createDataProviderRegistry,
  type DataProviderBackend,
} from "./data-providers.js";
export {
  createBundleHost,
  // ADR-023 phase A — the shared binding-provider registry the editor
  // builds ONCE and injects into every bundle host; its own panels
  // resolve through it (and fall through to core on a typed refusal).
  createBindingProviderRegistry,
  type BindingProviderBackend,
  type RegisteredBindingProvider,
  HOST_FEATURES,
  RESERVED_HOST_KEYS,
  isReservedHostKey,
  contextScopeActive,
  ASSET_BUDGETS,
  BLOB_BUDGETS,
  WORKER_BUDGETS,
  PluginApiNotImplemented,
  PluginCapabilityError,
  type BundleTrust,
  type BundleHostHandle,
  type ConsentBackend,
  type CreateBundleHostOptions,
  type DiagnosticsSink,
  type NotifySink,
  type JournalSink,
  type BundleAssetProvider,
  type PagesBackend,
  type TextRevealBackend,
  type BlobStore,
  type ClipboardBackend,
  type DocumentContextBackend,
  type WorkerBackend,
  type SpawnedWorker,
  type ModulesBackend,
  type ModuleLocation,
  type SecretStoreBackend,
  // K-10 — what a host app injects as `shell` (saveFile optional).
  type ShellBackend,
  type StorageBacking,
  // Protocol 66 batch — the save hook and tool-options store a host injects.
  type WillSaveBackend,
  type ToolSettingsBackend,
} from "./host-impl.js";
export type {
  TextCaretBackend,
  TextSelectionBackend,
} from "./text-selection.js";
// ADR 323 — the object model: the address/selector grammar mirror (ADR
// 131), the value-type checks (ADR 132), the shared registry and its core
// seam over today's wire.
export {
  parseAddress,
  formatAddress,
  normalizeAddress,
  addressKindOf,
  parseSelector,
  toElementId,
  fromElementId,
  type ParsedSelector,
  type SelectorStep,
  type SelectorHead,
  type SelectorPredicate,
} from "./object-address.js";
export {
  checkValueType,
  checkSchemaRows,
  validateValue,
  coerceValue,
  parseLength,
  VALUE_TYPE_KINDS,
  applyDefaults,
  assetFromBytes,
  findRow,
  rowPathOf,
  ROW_PATH,
} from "./object-schema.js";
export {
  nativeFxOps,
  nativeFxColors,
  nativeGradientId,
  nativeGradientMintOps,
  nativeHexBody,
  nativeHexRgb,
  nativeSwatchMintOps,
  type GradientMintOptions,
  type NativeEffect,
  type NativeFeather,
  type NativeFx,
  type NativeFxOptions,
  type NativeGlow,
  type NativeGradient,
  type NativeInnerShadow,
  type NativeShadow,
  type NativeStroke,
  type NativeSwatch,
} from "./lowering.js";
export {
  nativeCellPropertyOp,
  nativeCellSpanOp,
  nativeCellTextOp,
  nativeRowHeightOp,
  nativeTabTextFrameOps,
  nativeTableCellId,
  nativeTableInsertOp,
  type NativeGridLine,
  type NativeTabTextFrame,
  type NativeTableSpec,
} from "./lowering-table.js";
export {
  lossDiagnostics,
  lossDiagnosticSeverity,
  lossRank,
  type LossDiagnosticsOptions,
} from "./loss.js";
export {
  createObjectRegistry,
  escapeLabelValue,
  type ObjectRegistry,
  type ObjectModelRegistration,
  type CreateObjectRegistryOptions,
} from "./object-registry.js";
export {
  answerHostObjects,
  answerHostObjectsRound,
  runScriptWithObjects,
  type HostObjectAnswer,
  type HostObjectCall,
  type ScriptRunResult,
  type ScriptSend,
} from "./script-bridge.js";
// Extensions ADR 1112 — `host.model`, answered by the engine's object model.
export {
  createModelSurface,
  ModelError,
  modelScript,
  type ModelGate,
  type ModelRun,
} from "./model.js";
export {
  createCoreObjects,
  FRAME_KIND_WORDS,
  OBJECT_MODEL_PROTOCOL,
  type CoreCreatePlan,
  type CoreObjects,
  type CorePlan,
  type CreateCoreObjectsOptions,
} from "./core-objects.js";
export { codeOfEngineError } from "./core-objects-v71.js";
export {
  CORE_COMMAND_CREATES,
  CORE_COMMAND_EXCLUSIONS,
  CORE_COMMAND_OPS,
  CORE_COMMAND_PREFIX,
  coreCommandInfos,
  isCoreCommand,
} from "./core-commands.js";
export {
  CORE_WIRE_OPS,
  type CoreWireOpRow,
} from "./core-commands.generated.js";
export {
  CORE_CATALOG_ROWS,
  CORE_EFFECT_CATEGORIES,
  CORE_EFFECT_KINDS,
  CORE_OBJECT_SCHEMAS,
  CORE_PATHS,
  CORE_PATH_ALIASES,
  coreSchema71,
  normalizeCoreType,
  type CoreCatalogRow,
  type CorePathRow,
  type CorePathScope,
  type CoreRow71,
} from "./core-schema.js";
// Engine ADR 1034 — the one blend-mode list.
export {
  BLEND_MODES,
  BLEND_MODE_NAMES,
  NATIVE_BLEND_MODE_NAMES,
  blendModeByName,
  blendModeGroups,
} from "./blend-modes.js";
// Engine ADR 1537 — the one list of picture formats.
export {
  FRAME_PICTURE_FORMATS,
  PICTURE_FORMATS,
  PIXEL_PICTURE_FORMATS,
  pictureAccept,
  pictureFileTypes,
  pictureFormat,
  pictureFormatOf,
} from "./picture-formats.js";
export { FALLBACK_WIDGETS } from "./widgets-fallback.js";
export {
  createRecordableAssetSource,
  type RecordableAssetSource,
  type RecordedFontFaceRequest,
  type SeededFace,
} from "./asset-source-fake.js";
export { makeSchemaPanelComponent, resolveGate } from "./schema-panel.js";
export { loadBundle, type LoadedBundle } from "./load.js";
export {
  loadBundleWasm,
  WASM_BUDGETS,
  type LoadedBundleWasm,
  type LoadBundleWasmOptions,
  type BundleAssetSource,
} from "./wasm-bundle-loader.js";
// ADR 326 — resolve a declared wasm artifact through the host's module door,
// falling back to the bundle-relative URL on a host without it.
export {
  resolveWasm,
  resolveWasmUrl,
  fetchWasm,
  type ResolvedWasm,
} from "./modules.js";
export {
  beginPageDrag,
  endLocalFor,
  pxToPt,
  commitAndSelect,
  CLICK_DRAG_THRESHOLD_PX,
  type PageDrag,
} from "./gestures.js";
// The gesture TEST kit (gestures.md "how gestures are tested"): a
// recording fake editor, the gesture DSL with its unit backend, the
// pointer-tape format and the universal invariants. Runner-agnostic; also
// its own entry point, `@paged-media/plugin-sdk/gesture-kit`.
export * from "./gesture-kit.js";
export { contributeTool } from "./tools.js";
// Extensions ADR 339 — the transform box's geometry (the host's Free
// Transform tool and `host.transformBox` run on it): quads, projective
// matrices, the handle layout, hit-testing and the drag arms.
export {
  BOX_HANDLES,
  HANDLE_CURSOR,
  HANDLE_UV,
  OPPOSITE as BOX_OPPOSITE,
  affineToMatrix3,
  applyMatrix3,
  bilinearPoint,
  dragBox,
  handleCursor,
  handlePoint,
  hitTestBox,
  homographyFromQuads,
  identity3,
  invert3,
  isAffine3,
  isCorner,
  isUsableQuad,
  mapQuad,
  matrix3ToAffine,
  multiply3,
  operationFor,
  pointInQuad,
  quadCentre,
  quadMap,
  rectQuad,
  unitToQuad,
  type BoxDragResult,
  type BoxDragStart,
  type BoxHandle,
  type BoxHit,
  type BoxMode,
  type BoxModifiers,
  type BoxOperation,
  type Matrix3,
  type Point as BoxPoint,
  type Quad as BoxQuad,
} from "./transform-box.js";
export { ROTATE_CURSOR } from "./overlay-handles.js";
export { contributePanel, contributeSchemaPanel } from "./panels.js";
export {
  COMMAND_WIDGET,
  commandRow,
  isPropertyRow,
  textRow,
  propertyRow,
  propertyRows,
  propertyRowsOf,
  selectorKind,
  validatePanelSchema,
  type PanelSchemaIssue,
  type PropertyRowOptions,
  type ValidatePanelSchemaOptions,
} from "./panel-schema-check.js";
// §12.8 — list / struct values on property rows: edits lowered to `set`s.
export {
  applyValueEdit,
  defaultValueOf,
  editValue,
  planValueEdit,
} from "./value-edit.js";
export {
  rasterizeElements,
  regionAround,
  type PlacedGeometry,
  type RasterizeOptions,
  type RasterizedElements,
} from "./rasterize.js";
export {
  publishObjectList,
  type ObjectListRow,
  type PublishObjectListOptions,
} from "./object-list.js";
export {
  contributeEditContext,
  contributeObjectType,
  contributeBindingProvider,
} from "./edit-context.js";
