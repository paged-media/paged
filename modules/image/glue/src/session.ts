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

// The M4 ingest-slice session: select a placed image frame → read its
// ORIGINAL bytes (C-5 host.assets.getPlacedImage) → decode in the
// engine wasm (codec/PSD CPU lanes) → run the committed adjustments
// (Engine A, GPU-only) → composite the RGBA8 result back IN-FRAME via
// the C-1 Stage-A image scene item (host.contribute.sceneLayer).
//
// The in-frame layer is a preview: sliders preview live on a proxy and
// at full resolution once they rest; it clears on deselect and Reset.
// The DOCUMENT changes only on a COMMIT (`commitToDocument`, ADR 462):
// the layers go into the document's parts and their composite replaces
// the frame's placed image, as one document undo step.

import {
  builtInPresets,
  cloneStyle,
  effectEnabled,
  emptyStyle,
  setEffectEnabled,
  styleOptionsBits,
  type EffectKind,
  type GlobalLight,
  type LayerStyle,
  type PatternRef,
  type StyleOptions,
  type StylePreset,
} from "./layer-style";
import type {
  BundleHost,
  ColorPickerProps,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";
import { refusalText } from "@paged-media/panel-kit";
import { defineMessages, t } from "@paged-media/strings";
import { hostHere, perDocument, sha256Hex } from "@paged-media/helpers";
import { evalCubic } from "@paged-media/vector-geometry";

import { latestWins } from "./coalesce";
import type {
  ChannelBits,
  ColorModeName,
  IndexedPalette,
  ProofTarget,
} from "./mode-engine";
import {
  initialMl,
  makeMlFeatures,
  type MlFeatures,
  type MlUiState,
} from "./ml-features";
import {
  initialRetouch,
  makeRetouch,
  type RetouchApi,
  type RetouchState,
} from "./retouch";
import {
  filterDef,
  filterDefaults,
  scaledForProxy,
  type FilterContext,
  type FilterId,
  type FilterValue,
} from "./filters";
import { blurPreset, type BlurKind } from "./filters-blur-gallery";
import {
  blurGalleryHit,
  blurGalleryShapes,
  type BlurDrag,
} from "./blur-gallery-pins";
import { parseCube, toKernelCube } from "./cube";
import {
  collectGarbage,
  commitRevision,
  frameIsEmpty,
  frameRecordOf,
  markerRevision,
  readMarker,
  readSession,
  type CommittedMarker,
} from "./session-store";
import { trackEngineWork } from "./engine-work";
import {
  createKeptSelections,
  keptOn,
  UNCOMMITTED,
  type KeptSelection,
} from "./kept-selections";
import {
  averageRgba8,
  DEFAULT_EYEDROPPER,
  freshColors,
  isSampleSize,
  MAX_SAMPLERS,
  nextSamplerId,
  sampleWindow,
  swapped,
  toHex,
  type ColorPair,
  type ColorSamplerInfo,
  type EyedropperOptions,
  type SampleSize,
  type SampleSource,
} from "./color-state";
import {
  bootEngine,
  DEFAULT_BRUSH_PARAMS,
  EMPTY_LAYER_STACK,
  freshIdentityParams,
  isIdentity,
  type AdjustParams,
  type BrushLibraryInfo,
  type ChannelStatsInfo,
  type BrushParams,
  type BrushStats,
  type DecodedInfo,
  type DisplayTreatment,
  type WarpKindName,
  displayTreatmentOf,
  type GradientKind,
  type ImageEngine,
  type ImageHistogram,
  type LayerHistory,
  type LayerStackInfo,
  type AdjustmentKind,
  type AlignEdge,
  type AlignTo,
  type ColorLabel,
  type FillKind,
  type Knockout,
  type LayerLocksInfo,
  type LayerParams,
  type EditTarget,
  type PsdLayerInfo,
  type RasterFormat,
  type SaveBackFormat,
  type ExportOptions,
  type ExportNote,
  EXPORT_FORMATS,
  exportSpec,
  type ResampleFilter,
  type CanvasOpKind,
  type TrimBy,
  type SelectionModifyOp,
  type Rgba01,
  ERASING_TOOLS,
  HISTORY_TOOLS,
  SAMPLING_TOOLS,
  TONE_TOOLS,
  DEFAULT_TONE,
  type ToneOptions,
  type LevelsParams,
  type SelectionStats,
  type StrokeTool,
} from "./engine";
import { isPsd, sniffFormat } from "./source-format";
import { lockReason, type LockedEdit } from "./layer-locks";
import type { EditRegion } from "./edit-region";
import { historyReader, type HistoryReading } from "./history-source";
import {
  imageToPage,
  pageToImage,
  resolveFrameFit,
  type FitTransform,
} from "./frame-fit";
import { FILTER_SPLIT, composeSplit, splitShapes } from "./filter-split";
import {
  applyTypeSettings,
  emptyRender,
  fitRuns,
  renderTypeSource,
  sourceFromTypeState,
  type TypeFrame,
  type TypeSource,
  type TypeWarp,
} from "./type-layer";
import { claimImageTiles } from "./tile-provider";
import { gradientKindLabel, warpKindLabel } from "./words";
import { FACE_SLIDERS, facesToList } from "./faces-liquify";
import {
  CANVAS_WARPS,
  FACES_DETECTING,
  FACES_FOUND,
  FACES_NONE,
  FACES_UNAVAILABLE,
  puppetOptions,
  puppetPins,
  warpMesh,
  warpPreset,
} from "./filters-warp";
import {
  warpCanvasHit,
  warpCanvasShapes,
  type WarpCanvasEnv,
  type WarpDrag,
} from "./warp-canvas";
import { readPgil } from "./object-model/pgil";
import { coverageAt } from "./object-model/image-objects";
import type { CanvasOp } from "./object-model/canvas-ops";
import { createDecodePool, type DecodePool } from "./decode-pool";
import { createCropMachine, type CropMachine } from "./crop-machine";
import {
  createSelectionMachine,
  type SelectionMachine,
  WAND_CONTIGUOUS_DEFAULT,
  WAND_TOLERANCE_DEFAULT,
  type WandOptions,
} from "./selection-machine";
import {
  createMaskingController,
  type MaskingController,
} from "./masking-session";
import {
  createVectorController,
  type VectorController,
} from "./vector-session";
import {
  createSmartController,
  SO,
  type SmartController,
} from "./smart-session";
import type { SmartInfo } from "./smart-engine";
import {
  createBrushMachine,
  type BrushMachine,
  type BrushSample,
} from "./brush-machine";
import {
  DEFAULT_BRUSH_DYNAMICS,
  DEFAULT_PAINT_TOOL_OPTIONS,
  cloneDynamics,
  dynamicsActive,
  packDynamics,
  patchDynamics,
  type BrushDynamics,
  type DynamicsPatch,
  type PaintToolOptions,
} from "./brush-dynamics";
import {
  abrToBrush,
  decodeTipBitmap,
  packExportValues,
  type AbrPresetInfo,
} from "./abr-preset";
import {
  addPreset,
  applyPreset,
  defaultPresets,
  deletePreset,
  deserializePresets,
  movePreset,
  nextPresetId,
  presetFromBrush,
  renamePreset,
  serializePresets,
  untitledName,
  type UserBrushPreset,
} from "./brush-presets";
import { abrImportNotes } from "./brush-preset-export";
import {
  builtInGradients,
  freshId,
  type AdjustmentPreset,
  type GradientPreset,
  type PatternPreset,
  type PresetKind,
  type ToolPreset,
} from "./preset-library";
import type { HistoryPrefs } from "./preset-store";
import {
  createHistoryOps,
  createPresetOps,
  type HistoryOps,
  type PresetOps,
} from "./session-presets";
import {
  createWorkspaceController,
  type WorkspaceController,
} from "./workspace";

/** The fixed v0 feather sigma (px) the `featherSelection` command uses
 *  when the caller passes none (a slider is a follow-up). */
export const FEATHER_SIGMA_DEFAULT = 4;

/** The fixed v0 noise seed the `fillSelection` command uses when the
 *  caller passes none (a seed field is a follow-up). */
export const FILL_NOISE_SEED_DEFAULT = 1;

/**
 * What `geom.offset` does with the pixels a move exposes at the edge.
 *
 * These three values are the kernel's FROZEN wire encoding, not a UI
 * convenience — the Rust `EdgePolicy` and the WGSL branch both read the
 * same integers out of the params block, so renumbering here silently
 * changes what a stored effect does.
 */
/**
 * What a Move does with the region the selected pixels came FROM.
 *
 * Frozen wire encoding shared with the Rust `VacateMode` and the WGSL
 * branch, so renumbering here changes what a stored effect does.
 */
/** Which curve a curve edit addresses. */
export type CurveChannel = "rgb" | "r" | "g" | "b";

export const VacateMode = {
  /** Plain drag: the pixels leave and the source becomes transparent. */
  Transparent: 0,
  /** Alt-drag: the pixels are copied and the source keeps what it had. */
  Copy: 1,
} as const;
// eslint-disable-next-line no-redeclare -- the value and its type share a name on purpose
export type VacateMode = (typeof VacateMode)[keyof typeof VacateMode];

export const EdgePolicy = {
  /** Photoshop "Set to Transparent" — the vacated region is cleared. */
  Transparent: 0,
  /** Photoshop "Repeat Edge Pixels" — the border smears outward. */
  Clamp: 1,
  /** Photoshop "Wrap Around" — the period is the image; makes tiles seamless. */
  Wrap: 2,
} as const;
// eslint-disable-next-line no-redeclare -- the value and its type share a name on purpose
export type EdgePolicy = (typeof EdgePolicy)[keyof typeof EdgePolicy];

/** What to paint into the selection (the `gen.*` family's editor
 *  reach). Colours are straight RGBA in [0,1]. */
export type FillRequest =
  | { kind: "gradient"; gradient: GradientKind; c0: Rgba01; c1: Rgba01 }
  | { kind: "noise"; amount: number; seed?: number }
  /** CONTENT-AWARE: synthesise the selection from the rest of the image.
   *  The only fill that is a SEARCH rather than a generator, and the
   *  only one that needs no parameters — the image is the parameter. */
  | { kind: "contentAware" };

/** Save-back bytes staged by `applyToFile` — what the exporters hand
 *  out and what the panel reports. */
export interface SaveBackResult {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  /** The HONEST one-liner (which lane ran, what it did to the layer
   *  structure). Shown in the panel verbatim. */
  note: string;
}

/** The ingested source image (engine-held pixels behind `handle`). */
export interface SourceImage {
  /** Display name — the resolved link URI or the imported file name. */
  name: string;
  width: number;
  height: number;
  handle: number;
  origin: "selection" | "import";
  /** The frame to composite into (null for an import until Apply
   *  targets the current selection). */
  elementId: string | null;
  /** CMS rung 1 — how the ingest lane treated this source's colour.
   *  Reported in the panel because "sRGB assumed" is a real state a
   *  colour-critical user needs to see, not a default to hide. */
  display: DisplayTreatment;
  /** The source was 16 bits per channel and was reduced to 8 at ingest.
   *  A stated lossy step, not a hidden one — and a file that opens,
   *  where a 16-bit PSD used to be refused outright. */
  depthReduced: boolean;
}

export type EngineStatus = "idle" | "booting" | "ready" | "unavailable";

/** The open FILTER dialog (`openFilterDialog`): which filter, its
 *  values, and what the canvas shows. While `applied`, the filter at
 *  `appliedValues` is in the active layer as the newest undo step — the
 *  preview at full resolution; OK keeps that step, Cancel undoes it. */
export interface FilterDialogState {
  id: FilterId;
  values: Record<string, FilterValue>;
  /** Preview on the canvas (Photoshop's Preview checkbox). */
  preview: boolean;
  /** The before/after toggle: the canvas shows the image without the
   *  filter while the dialog stays open. */
  before: boolean;
  /** Image ADR 487 — the before/after SPLIT: the frame shows the image
   *  without the filter left of this fraction of its width (0–1) and with
   *  it to the right; null when off. A view, never the document. */
  split: number | null;
  /** What the frame shows of the filter: a `draft` on the reduced copy,
   *  the full-resolution pass `rendering`, or the `full` result; null
   *  when nothing is previewed (Preview off, Before showing). */
  quality: "draft" | "rendering" | "full" | null;
  applied: boolean;
  /** The file each `image` parameter resolved to (its name), when one
   *  was chosen (`chooseFilterImage`). */
  files: Record<string, string>;
}

/** The filters that apply at once (Photoshop gives them no dialog). */
export type OneShotFilter = "solarize" | "facet" | "desaturate" | "equalize";

/** Which dialog the panel shows on top (one at a time, as a modal). */
export type ImageDialog =
  | { kind: "contentAwareFill" }
  | { kind: "filter"; filter: FilterDialogState }
  | { kind: "imageSize" }
  | { kind: "trim" }
  | { kind: "rotate" }
  /** Image ▸ Color mode and proof ▸ Indexed Color… (image ADR 484). */
  | { kind: "indexedColor" }
  | { kind: "exportAs" }
  | { kind: "newGuide" }
  | { kind: "blendingOptions"; index: number }
  | { kind: "layerStyle"; index: number; pane: LayerStylePane }
  | { kind: "globalLight" }
  | { kind: "scaleEffects"; index: number }
  /** Edit ▸ Presets ▸ Preset Manager (image ADR 477), on a kind's tab. */
  | { kind: "presetManager"; tab: PresetKind }
  /** History Options (image ADR 477). */
  | { kind: "historyOptions" }
  /** Layer ▸ Smart objects ▸ Transform… (image ADR 482). */
  | { kind: "smartTransform" };

/** The pane the Layer Style dialog shows: an effect, or Blending Options. */
export type LayerStylePane = EffectKind | "blending";

/** The Layers list's search and filter (Photoshop's filter bar): rows
 *  whose name contains `query`, of `kind`, with colour label `color`. */
export interface LayerFilter {
  query: string;
  kind: "all" | "pixels" | "adjustment" | "fill" | "smart";
  color: ColorLabel | "all";
}

export const NO_LAYER_FILTER: LayerFilter = {
  query: "",
  kind: "all",
  color: "all",
};

/** The Curves eyedroppers. */
export type CurvesPick = "black" | "grey" | "white";

/** Per-channel curve points the Curves tools set (Auto, the pickers). */
export type ChannelCurves = Record<"r" | "g" | "b", Array<[number, number]>>;

export interface ImageSessionState {
  /** WP5.10 — the type layer being edited on the canvas, and the
   *  session its writes merge into (one undo step), or null. */
  typeEdit: {
    index: number;
    session: string;
    text: string;
    /** The image frame's fit on its page, for the overlay (null until
     *  read). */
    fit: FitTransform | null;
  } | null;
  engine: EngineStatus;
  /** The honest boot/GPU detail when something is off. */
  engineDetail: string | null;
  /** WebGPU device acquired (kernels are GPU-only; false ⇒ only
   *  identity composites work). */
  gpu: boolean;
  source: SourceImage | null;
  params: AdjustParams;
  /** The active image's RGB + luma histogram (the levels/curves panel
   *  readout), or null until an image is ingested. Recomputed on ingest
   *  and after a crop commit (it follows the engine-held pixels). */
  histogram: ImageHistogram | null;
  /** A scene layer is currently submitted for `compositedFrame`. */
  compositedFrame: string | null;
  busy: boolean;
  /** One-line panel status (honest, never fake-progress). */
  status: string;
  /** PSD structural session (the mutatable tier): present when the
   *  imported source is a PSD/PSB. Edits accumulate on the retained
   *  parse; `psdExport` re-emits with full preservation. The canvas
   *  composite stays the import-time flatten (re-flatten after record
   *  edits is a follow-up). */
  psd: { name: string; layers: PsdLayerInfo[] } | null;
  /** The active SELECTION readout (engine-side coverage; §6.1), or null
   *  when no explicit selection exists — adjustments then apply to the
   *  whole image. When set, the committed Apply masks every GPU
   *  adjust/filter dispatch (and the CPU curves pass) by the coverage. */
  selection: SelectionStats | null;
  /** The defined pattern (`definePattern`), or null. */
  pattern: { width: number; height: number } | null;
  /** Foreground / background colour (`color-state.ts`). The brush paints
   *  the foreground; gradients run foreground → background. */
  colors: ColorPair;
  /** WP4.10 — the Eyedropper's sample size and what it reads. */
  eyedropper: EyedropperOptions;
  /** WP4.10 — the fixed colour samplers (up to four), each with what it
   *  reads now; re-read whenever the session reports a change. */
  samplers: ColorSamplerInfo[];
  /** Adjustment sliders update the frame as they move (on by default). */
  livePreview: boolean;
  /** Magic wand + paint bucket tolerance / contiguity. */
  wand: WandOptions;
  /** The gradient tool's shape. */
  gradientKind: GradientKind;
  /** The adjustment layer the panel's sliders are bound to, or null when
   *  they drive the preview/Apply chain. Selecting an adjustment layer
   *  this session created binds it; selecting any other layer unbinds. */
  editingAdjustment: { index: number; id: number } | null;
  /** The last revision committed to the document for this frame (the
   *  marker's `rev`), or null before the first commit. */
  committedRev: number | null;
  /** Edit Contents (image ADR 482): the smart object whose contents the
   *  session shows now, innermost, or null for the document itself. */
  smartNested: string | null;
  /** The active layer's smart-object state (ADR 482), or null. */
  smartInfo: SmartInfo | null;
  /** Pixel edits since ingest, reopen or the last commit — what a
   *  commit would write. */
  uncommitted: boolean;
  /** The SAVE-BACK bytes staged by `applyToFile` (null until asked
   *  for). The panel reports them; the Export Center delivers them —
   *  the host wires no save-FILE door (`shell.pickFile` reads, it does
   *  not write), so the exporter registry is the whole delivery lane. */
  saveBack: SaveBackResult | null;
  /** The brush/pencil/eraser parameters, FROZEN into each stroke at
   *  `brushBegin` (the engine refuses a stroke whose size changes
   *  mid-drag — it would not be replayable). */
  brush: BrushParams;
  /** Every blend mode a stroke can paint through, read from the engine's
   *  `compose.*` registry at boot (empty until the engine is up — the
   *  panel's picker is never a hardcoded list). */
  blendModes: string[];
  /** A stroke is in progress (the tools' pointer-down → up window). */
  strokeActive: boolean;
  /** The in-flight stroke's dab count + bounds, or null before the
   *  first dab lands on the canvas. */
  strokeStats: BrushStats | null;
  /** THE LAYER GRAPH — the engine's layer stack for the ingested image,
   *  BOTTOM-first (the panel renders it reversed, as a layers palette
   *  reads). Opened automatically on ingest, so painting always lands in
   *  a layer rather than in the one flat image. */
  layers: LayerStackInfo;
  /** The undo readout — depth, redo depth, and the BOUND the journal
   *  holds to. Null until a stack is open. */
  history: LayerHistory | null;
  /** How the stack was opened, in the panel's words: the PSD's own N
   *  layers, or the honest reason the layered import was DECLINED and
   *  the flattened composite kept. Null for non-PSD sources. */
  layersNote: string | null;
  /** RASTER TYPE settings. Session state rather than tool state: the
   *  string and face survive between clicks, which is what makes setting
   *  several runs of the same type usable. */
  type: {
    text: string;
    family: string;
    sizePx: number;
    /** The style axis within the family — "Bold", "Italic", "Bold
     *  Italic", … — or null for the family's DEFAULT face.
     *
     *  It is a request, not a resolution: the HOST owns face matching
     *  (`getFontFace(family, style)` → the document's own embedded
     *  faces), so this plugin asks and takes what comes back. Asking
     *  for a style the document does not embed answers null, which is
     *  the same honest miss as an unknown family. */
    style: string | null;
    /** Letter spacing in 1/1000 em — IDML's unit, and UNITLESS, so it
     *  crosses the px/pt boundary unchanged (unlike size and leading). */
    trackingPerMille: number;
    /** Baseline offset in IMAGE PX, positive = UP. Superscript and
     *  subscript are this plus a scale, not a separate mode. */
    baselineShiftPx: number;
    /** Horizontal / vertical scale as a PERCENT (100 = natural), which
     *  is the unit both the IDML property and the panel use. */
    hScalePct: number;
    vScalePct: number;
    /** FAUX ITALIC slant in degrees. A shear, not a face — a real
     *  italic is a different design and lives on `style`. */
    skewDeg: number;
    underline: boolean;
    strikethrough: boolean;
    /** Standard ligatures. ON is the face's own intent. */
    ligatures: boolean;
    /** How the lines of a multi-line run sit relative to each other. */
    align: "left" | "center" | "right";
    /** CASE, applied to the string before shaping. Upper/lower are
     *  plain Unicode mappings and always available. SMALL CAPS is
     *  deliberately NOT here: it is a font FEATURE (`smcp`), a face
     *  without it would silently render full caps, and faking it by
     *  scaling capitals is the kind of forgery this plugin does not
     *  do. */
    textCase: "none" | "upper" | "lower";
    /** Baseline-to-baseline distance in IMAGE PX, or null for AUTO —
     *  the face's own line height. Auto is not `1.2 × size`: a face
     *  carries its own ascent/descent/gap, and honouring them is what
     *  makes two faces at one size lead correctly. */
    leadingPx: number | null;
  };
  /** POINTS PER IMAGE PIXEL for the frame this session last composited
   *  into, or null before the first composite.
   *
   *  It is CACHED here rather than computed on demand, and that is the
   *  point: `submitLayer` already derives this exact number to lay the
   *  image out (`min(box.w/width, box.h/height)`), so reading the cache
   *  guarantees a converted size agrees with the pixels actually on
   *  screen. Recomputing would let the two drift the moment a frame is
   *  resized between a composite and a panel read.
   *
   *  Null is meaningful: nothing has been laid out, so no conversion is
   *  possible and callers must say so rather than assume 1. */
  ptPerPx: number | null;
  /** The clone/heal source anchor in IMAGE px, or null before one is
   *  set. Session state rather than stroke state: the anchor SURVIVES a
   *  stroke, which is what makes repeated retouching strokes usable. */
  cloneSource: { x: number; y: number; aligned: boolean } | null;
  /** WP5.8 — the Content-Aware Fill workspace, the Clone Source panel's
   *  five sources and overlay, the healing and Content-Aware Move options
   *  (retouch.ts). */
  retouch: RetouchState;
  /** The ML features' busy flag and the Generate panel's strip. */
  ml: MlUiState;
  /** The dodge / burn / sponge options, frozen into each such stroke. */
  tone: ToneOptions;
  /** The per-channel readout for the ingested source (R/G/B/A + luma),
   *  or null before an ingest. Refreshed alongside the histogram, from
   *  the same buffer, so the two never disagree. */
  channels: ChannelStatsInfo[] | null;
  /** A loaded `.abr` brush library, or null before one is opened. The
   *  presets are PARAMETERS, not pixels — loading one changes nothing
   *  until the designer applies a row. */
  brushLibrary: BrushLibraryInfo | null;
  /** The library file's name, for the panel's header. */
  brushLibraryName: string | null;
  /** The applied preset's index, so the panel can mark the active row.
   *  Cleared the moment a slider moves — the brush no longer IS the
   *  preset once it is edited, and pretending otherwise would mislabel
   *  a stroke's provenance. */
  brushPreset: number | null;
  /** BRUSH SETTINGS — every dynamics pane, frozen into each stroke with
   *  `brush` (`brush-dynamics.ts`). */
  dynamics: BrushDynamics;
  /** The options of the smudge, mixer, history, art history,
   *  background eraser, colour replacement and magic eraser tools. */
  paintTools: PaintToolOptions;
  /** The Brush Presets library (stock, defined, imported), in order. */
  brushPresets: readonly UserBrushPreset[];
  /** The applied preset's id; cleared the moment a setting moves. */
  brushPresetActive: string | null;
  /** The dialog on top of the panel, or null. */
  dialog: ImageDialog | null;
  /** Copy Layer Style's clipboard (null: nothing copied). */
  styleClipboard: LayerStyle | null;
  /** The Styles panel's presets (built-in, then saved). */
  stylePresets: StylePreset[];
  /** The Preset Manager's other libraries (image ADR 477): tool presets,
   *  adjustment presets, gradients and patterns. Kept across sessions in
   *  the bundle's storage (`preset-store.ts`), as are the brushes and
   *  the styles. */
  toolPresets: readonly ToolPreset[];
  adjustmentPresets: readonly AdjustmentPreset[];
  gradientPresets: readonly GradientPreset[];
  patternPresets: readonly PatternPreset[];
  /** History Options: the journal's depth and memory, the automatic
   *  snapshot (image ADR 477). */
  historyPrefs: HistoryPrefs;
  /** The document's Global Light. */
  globalLight: GlobalLight;
  /** The style of the layer the Layer Style dialog edits (else the active
   *  layer's), read with the layers — what the panel renders. */
  layerStyle: LayerStyle | null;
  /** The Layers list's search and filter. */
  layerFilter: LayerFilter;
  /** The resolution the image declares, in pixels per inch (read from a
   *  PNG's pHYs or a JPEG's JFIF density on open, set by Image Size);
   *  null when it declares none (Image Size then shows 72). The PNG and
   *  JPEG exporters write it. */
  ppi: number | null;
  /** What the opened file carries besides its pixels (byte lengths; 0 =
   *  absent): the Export As dialog's metadata row. Null before an open. */
  sourceMetadata: {
    icc: number;
    exif: number;
    xmp: number;
    iptc: number;
  } | null;
  /** The CMYK output profile Export As converts through (picked with
   *  `pickExportProfile`), by name; null = the source's own CMYK profile
   *  or, without one, the naive formula. */
  exportProfile: string | null;
  /** IMAGE ▸ MODE (image ADR 479): the document's depth and colour mode,
   *  read from the engine after every stack change, and the Proof Colors
   *  / Gamut Warning display setup (View, never the document). */
  mode: {
    bits: ChannelBits;
    color: ColorModeName;
    proof: { target: ProofTarget; colors: boolean; gamut: boolean };
  };
  /** The Curves eyedropper waiting for a click on the image, or null. */
  curvesPicker: CurvesPick | null;
  /** The per-channel curves the Curves tools (Auto, the eyedroppers)
   *  last set — a new object each time, so the panel's curve editor can
   *  follow it. Null until they are used on this image. */
  channelCurves: ChannelCurves | null;
  /** Curves' TARGETED ADJUSTMENT (I-55): armed on one curve, the image
   *  click-drag moves the point for the tone under the pointer. A new
   *  object after each move, so the curve editor follows `points`. */
  curvesTarget: {
    channel: CurveChannel;
    points: Array<[number, number]>;
  } | null;
}

/** WP5.8 — the retouching verbs are `RetouchApi` (retouch.ts). */
export interface ImageSession extends RetouchApi, HistoryOps, PresetOps {
  /** Selection and masking: Color Range, Grow / Similar, Focus Area,
   *  Select and Mask, Quick Mask, channels, paths, the display view
   *  (image ADR 470). */
  masking(): MaskingController;
  /** The ML features over the host's ML doors: Select Subject, Select
   *  Sky, Object Selection and the matting hook (image ADR 485). */
  ml(): MlFeatures;
  /** Vectors inside the image: the paths the Pen and the shape tools
   *  draw, vector masks and shape layers (image ADR 476). */
  vectors(): VectorController;
  /** WP5.12 — guides, count, notes, slices, the Ruler, the snapping and
   *  the Info rows (image ADR 475, `workspace.ts`). */
  workspace(): WorkspaceController;
  /** Smart objects in full (image ADR 482): transform, smart filters,
   *  Edit Contents, links, vector smart objects. */
  smart(): SmartController;
  /** Engine ADR 1099 — the PSD the session opened, as its bytes (Layer ▸
   *  Place Layers as Frames hands them to the host); `null` when the
   *  session's source is another format or nothing is open. */
  sourcePsd(): Uint8Array | null;
  /** Image ADR 487 — the image's own pixels (what the frame shows, the
   *  composite) in a rectangle of image px, RGBA8, clamped to the image;
   *  null without an image. A read for the panel's pixel view. */
  readPixels(
    x: number,
    y: number,
    width: number,
    height: number,
  ): {
    rgba: Uint8Array;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
  state(): ImageSessionState;
  onDidChange(listener: () => void): Disposable;
  /** Ingest the single selected element's placed image via C-5. */
  ingestSelection(): Promise<boolean>;
  /** The ingested frame's element (what an edit context is entered on),
   *  or null for an imported file. */
  sourceElement(): ElementId | null;
  /** The host's colour picker widget, or null (the panel then uses the
   *  browser's colour input). */
  colorPicker(): import("react").ComponentType<ColorPickerProps> | null;
  /** Ingest opened/dropped file bytes (the K-2 importer path). */
  importBytes(name: string, bytes: Uint8Array): Promise<boolean>;
  /** IMAGE SIZE: resample every layer and mask of the engine-held source
   *  to a new pixel size (GPU-only — rejects honestly without a device),
   *  in place, as one undo step. Document unchanged until Apply
   *  re-composites. */
  resizeTo(
    w: number,
    h: number,
    filter: ResampleFilter,
    ppi?: number | null,
  ): Promise<boolean>;
  /** PSD layer-record edits (only when `state().psd` is set). Each
   *  applies to the retained parse and refreshes the layer list. */
  psdSetLayerOpacity(index: number, opacity: number): boolean;
  psdRenameLayer(index: number, name: string): boolean;
  psdRemoveLayer(index: number): boolean;
  /** The edited PSD, preservation-safe (zero-edit ⇒ byte-identical).
   *  Null when no PSD is loaded / the engine is gone. */
  psdExport(): { bytes: Uint8Array; fileName: string } | null;
  /** Hand the STAGED save-back bytes to the host's saver (K-10). Stages
   *  them first when nothing is staged yet, so the panel button is one
   *  action rather than two.
   *
   *  Resolves false when no saver is wired, when there is nothing to
   *  save, or when the host refused. HONEST CEILING, inherited from the
   *  door: a host backed by the browser's anchor-download cannot observe
   *  a user cancel, so `true` means "handed to the download path", not
   *  "a file exists on disk". The status text says which of those the
   *  answer is. */
  saveToFile(): Promise<boolean>;
  /** SAVE-BACK: composite the current adjustments at FULL resolution and
   *  bake them into the source file's bytes.
   *
   *  * PSD source → `replace_channel_pixels` on the single canvas-sized
   *    content layer when there is one, else the composite is FLATTENED
   *    into a new single-layer PSD (announced in `note`, never silent);
   *    then `psd_save` (full carry-through preservation).
   *  * PNG/JPEG source → re-encode through `image-codecs` (PNG by
   *    default; JPEG when the ingested source was a JPEG, fixed v0
   *    quality).
   *
   *  Stages the result on `state().saveBack` and returns it; null (with
   *  an honest status) when there is nothing to save or the lane is
   *  unsupported. The DOCUMENT is untouched either way — this produces
   *  bytes, it does not write files (the host wires no save-file door). */
  applyToFile(): Promise<SaveBackResult | null>;
  /** What the PSD exporter hands out: the ADJUSTED save-back when the
   *  panel is off identity or the pixels were edited since ingest, else
   *  the preservation-safe re-emit (zero-edit ⇒ BYTE-IDENTICAL — the
   *  §10.4 invariant survives; a plain export never rewrites the
   *  composite). Null when no PSD is loaded, and null (with the reason
   *  as the status) when the save-back declines an edited file. */
  psdExportBytes(): Promise<{ bytes: Uint8Array; fileName: string } | null>;
  /** The PSD export's document as a layered TIFF (engine ADR 1038): the
   *  composite as the TIFF's image and the layers in its ImageSourceData
   *  tag, which Photoshop reopens with its layers. Null, with the reason
   *  as the status, for a session not opened from a PSD or a document
   *  the writer refuses (16/32-bit, PSB, no layers). */
  layeredTiffExportBytes(): Promise<{
    bytes: Uint8Array;
    fileName: string;
  } | null>;
  /** What the PNG / JPEG exporters hand out: the adjusted result
   *  re-encoded in the REQUESTED format (whatever the source was). */
  rasterExportBytes(
    format: RasterFormat,
  ): Promise<{ bytes: Uint8Array; fileName: string } | null>;
  /** FILE ▸ EXPORT AS (ADR 468): the adjusted image written as `options`
   *  say — format, quality, size, colour mode, depth, metadata, profile,
   *  resolution — and handed to the host's saver when it has one (else
   *  staged on `saveBack` for the exporters). A 16-bit session at
   *  identity exports its own 16-bit samples. Null, with the reason as
   *  the status, when it cannot. */
  exportAs(options: ExportOptions): Promise<SaveBackResult | null>;
  /** Pick the CMYK output profile (.icc/.icm) Export As converts to. */
  pickExportProfile(): Promise<boolean>;
  /** Forget the picked CMYK profile. */
  clearExportProfile(): void;
  /** FILL the current selection (the whole image when none) with a
   *  generator, composited through the coverage mask. DESTRUCTIVE: it
   *  swaps the engine-held source like a crop commit (the document and
   *  the placed file are still untouched; re-ingest restores). */
  fillSelection(req: FillRequest): Promise<boolean>;
  /** Run a whole-image effect kernel and land it like a fill. */
  applyEffect(
    label: string,
    run: (handle: number) => Promise<DecodedInfo>,
  ): Promise<boolean>;
  /** Luminance through a two-stop colour ramp (adjust.gradient_map). */
  applyGradientMap(
    shadow: readonly [number, number, number],
    highlight: readonly [number, number, number],
  ): Promise<boolean>;
  /** FREE TRANSFORM (Edit ▸ Free Transform): resample the active layer —
   *  or the selection's pixels — through the forward image-px `matrix`
   *  (`geom.warp_projective`). One undo step. */
  transformLayer(
    matrix: readonly number[],
    interp?: "bilinear" | "bicubic",
  ): Promise<boolean>;
  /** A parametric distortion (geom.warp_backward). */
  applyWarp(
    kind: WarpKindName,
    amount: number,
    frequency?: number,
  ): Promise<boolean>;
  /** STYLIZE — directional relief. `height` 0 is the identity. */
  applyEmboss(angleDeg: number, height: number): Promise<boolean>;
  /** STYLIZE — inverted Sobel: dark lines on white. */
  applyFindEdges(strength: number): Promise<boolean>;
  /** BLUR GALLERY — motion. `lengthPx` 0 is the identity. */
  applyMotionBlur(angleDeg: number, lengthPx: number): Promise<boolean>;
  /** BLUR GALLERY — radial spin/zoom about a NORMALISED centre. */
  applyRadialBlur(
    cx: number,
    cy: number,
    amount: number,
    spin: boolean,
  ): Promise<boolean>;
  /** PIXELATE — mosaic. `cellPx` <= 1 is the identity. */
  applyMosaic(cellPx: number): Promise<boolean>;
  /**
   * BLUR with an arbitrary SHAPE — Filter ▸ Blur ▸ Shape Blur.
   *
   * `shapeHandle` is an ordinary decoded image, so any file the plugin
   * can open is a blur shape. Coverage is read from RED rather than
   * alpha, which is correct for both ways shape libraries ship
   * (white-on-black, where alpha is identically 1, and
   * white-on-transparent, where premultiplied red equals alpha).
   *
   * `radiusPx` is the HALF-extent; below 0.5 it is the identity, as is
   * `amount` 0.
   */
  applyShapeBlur(
    shapeHandle: number,
    radiusPx?: number,
    amount?: number,
  ): Promise<boolean>;
  /**
   * FILL with a PATTERN — Edit ▸ Fill ▸ Pattern.
   *
   * The tile is an ordinary decoded image, so any file the plugin can
   * open is a pattern. There is deliberately no pattern SWATCH: that
   * is the vector paint type walled by RFI C-31, and tiling pixels
   * into a raster layer needs none of it.
   *
   * Selection-scoped like every fill, so "fill the selection with a
   * pattern" comes free. `opacity` 0 is the identity.
   */
  fillPattern(
    tileHandle: number,
    scale?: number,
    angleDeg?: number,
    offsetX?: number,
    offsetY?: number,
    opacity?: number,
  ): Promise<boolean>;
  /**
   * Edit ▸ Define Pattern: copy the selection's bounding box (the whole
   * image when nothing is selected) into an image of its own, held by
   * the session as THE pattern. It is also the shape Shape Blur uses.
   * Replaces the previous pattern. CPU only (a window copy).
   */
  definePattern(): boolean;
  /**
   * Write the image's layers into the document and put their composite
   * in the frame, as ONE document undo step: the layer data is stored in
   * the document's parts first, then the frame's image bytes and its
   * marker change together. Reopening the frame restores the layers.
   */
  commitToDocument(): Promise<boolean>;
  /** RED-EYE removal inside the ellipse that fits the box `(x, y, w, h)`
   *  (image px); `darken` 0–1 (default 0.5). */
  applyRedEye(
    box: { x: number; y: number; w: number; h: number },
    darken?: number,
  ): Promise<boolean>;
  /** PATCH: replace the selection with the region (dx, dy) image px away,
   *  healed so it blends. Needs a selection. */
  patchSelection(dx: number, dy: number): Promise<boolean>;
  /** NOISE ▸ Median (3×3). */
  applyMedian(): Promise<boolean>;
  /** OTHER ▸ Maximum ("max") / Minimum ("min"), 3×3. */
  applyMorph(kind: "max" | "min"): Promise<boolean>;
  /** FILTER DIALOG — open `id`'s dialog with its last values (its
   *  defaults the first time) and, with preview on, show the result on
   *  the canvas. Refuses without an image. Replaces an open dialog
   *  (cancelling an open filter first). */
  openFilterDialog(
    id: FilterId,
    preset?: Record<string, FilterValue>,
  ): Promise<boolean>;
  /** FILTER ▸ BLUR GALLERY ▸ Field / Iris / Tilt-Shift / Path / Spin: the
   *  Blur Gallery workspace with that blur switched on (its last settings
   *  kept), the geometry on the canvas. */
  openBlurGallery(kind: BlurKind): Promise<boolean>;
  /** WP5.6 — Image ▸ Transform pixels ▸ Warp…, Image ▸ Transform pixels ▸ Puppet warp…, Image ▸
   *  Filters ▸ Liquify… and Image ▸ Transform pixels ▸ Content-aware scale…: the dialog opens
   *  over what it works on (Warp: the selection's bounds, else what the
   *  active layer covers) with no pins, strokes or custom mesh yet. */
  openWarpDialog(
    id: "warp" | "puppetWarp" | "liquify" | "contentAwareScale",
  ): Promise<boolean>;
  /** WP5.6 — the Perspective Crop tool's commit: the quadrilateral `quad`
   *  (NW, NE, SE, SW, image px) drawn upright onto `width`×`height`, over
   *  every layer, as ONE undo step. */
  commitPerspectiveCrop(
    quad: ReadonlyArray<readonly [number, number]>,
    width: number,
    height: number,
  ): Promise<boolean>;
  /** An `image` parameter's source: 0 this image's composite, 1 a file
   *  the host's picker returns (decoded engine-side; refused when the
   *  host has no picker or the user cancels). The preview follows. */
  chooseFilterImage(key: string, choice: 0 | 1): Promise<boolean>;
  /** The filters with no dialog (Solarize, Facet, Desaturate, Equalize):
   *  one undo step in the active layer, inside the selection. */
  applyOneShot(kind: OneShotFilter): Promise<boolean>;
  /** A pointer on the canvas while the open dialog draws there (the Blur
   *  Gallery's pins, Curves' targeted adjustment). True when it took the
   *  event, so the active tool leaves it alone. `at` in image px. */
  canvasPointer(
    phase: "down" | "move" | "up",
    at: [number, number],
    modifiers?: { alt?: boolean; shift?: boolean },
  ): boolean;
  /** Change the open filter dialog's values; the preview follows (on a
   *  resampled proxy at once where it can, at full resolution when the
   *  values rest). */
  setFilterValues(patch: Record<string, FilterValue>): void;
  /** Preview on / off. Off takes the filter back off the canvas. */
  setFilterPreview(on: boolean): Promise<void>;
  /** The before/after toggle. */
  setFilterBefore(before: boolean): Promise<void>;
  /** Image ADR 487 — the before/after split at `split` (0–1 of the
   *  image's width), or off (null). */
  setFilterSplit(split: number | null): Promise<void>;
  /** OK: the filter at the dialog's values, kept as ONE undo step. */
  commitFilterDialog(): Promise<boolean>;
  /** Cancel: the image as it was before the dialog opened. */
  cancelFilterDialog(): Promise<boolean>;
  /** Run a catalogue filter at `values` (its defaults where missing)
   *  without a dialog — the scripting and palette reach. */
  applyFilter(
    id: FilterId,
    values?: Record<string, FilterValue>,
  ): Promise<boolean>;
  /** BLUR ▸ Average: the selection filled with its average colour. */
  applyAverage(): Promise<boolean>;
  /** Show one of the Image dialogs (Image Size, Trim, Arbitrary
   *  rotation) on top of the panel. */
  openDialog(
    kind:
      | "imageSize"
      | "trim"
      | "rotate"
      | "indexedColor"
      | "exportAs"
      | "newGuide"
      | "smartTransform",
  ): boolean;
  /** Layer ▸ Layer Style ▸ Blending Options… for layer `index` (the
   *  active one by default): fill opacity, knockout and Blend If. */
  openBlendingOptions(index?: number): boolean;
  /** Layer ▸ Layer Style ▸ <effect>… / Blending Options: the Layer Style
   *  dialog on `pane` for layer `index` (the active one). Opening it on an
   *  effect the layer does not have adds it with Photoshop's defaults
   *  (one undo step), as Photoshop's menu does. */
  openLayerStyle(pane?: LayerStylePane, index?: number): Promise<boolean>;
  /** Show another pane of the open Layer Style dialog. */
  setLayerStylePane(pane: LayerStylePane): void;
  /** Layer ▸ Layer Style ▸ Global Light… / Scale Effects… (the active
   *  layer's): their small dialogs. */
  openStyleDialog(kind: "globalLight" | "scaleEffects"): boolean;
  /** The layer's style (null: none). */
  layerStyle(index: number): LayerStyle | null;
  /** Set (null: clear) a layer's style; a dialog's edits to one layer are
   *  one undo step. */
  setLayerStyle(index: number, style: LayerStyle | null): Promise<boolean>;
  /** Blending Options' style switches. */
  setLayerStyleOptions(index: number, opts: StyleOptions): Promise<boolean>;
  /** Layer ▸ Layer Style ▸ Copy Layer Style (the active layer's). */
  copyLayerStyle(): boolean;
  /** Layer ▸ Layer Style ▸ Paste Layer Style onto the active layer and the
   *  layers linked with it (one undo step). */
  pasteLayerStyle(): Promise<boolean>;
  /** Layer ▸ Layer Style ▸ Clear Layer Style (the active layer's). */
  clearLayerStyle(): Promise<boolean>;
  /** Layer ▸ Layer Style ▸ Global Light. */
  setGlobalLight(angle: number, altitude: number): Promise<boolean>;
  /** Layer ▸ Layer Style ▸ Scale Effects (percent) on the active layer. */
  scaleEffects(percent: number): Promise<boolean>;
  /** Layer ▸ Layer Style ▸ Hide / Show All Effects (toggles when `on` is
   *  not given). */
  setEffectsVisible(on?: boolean): Promise<boolean>;
  /** Styles panel: apply the preset `name` to the active layer. */
  applyStylePreset(name: string): Promise<boolean>;
  /** Styles panel: New Style… — the active layer's style saved as `name`. */
  saveStylePreset(name: string): boolean;
  /** Styles panel: delete a saved preset (a built-in one stays). */
  deleteStylePreset(name: string): boolean;
  /** The defined pattern (Edit ▸ Define Pattern) made available to the
   *  styles, returned as the reference an effect stores; null without one. */
  stylePattern(): PatternRef | null;
  /** Close the Image dialog (a filter dialog is cancelled). */
  closeDialog(): Promise<void>;
  /** IMAGE ▸ Trim away `by` (transparent pixels, or the top-left or
   *  bottom-right pixel's colour) from every side, over every layer: an
   *  exact crop, one undo step. */
  trim(by: TrimBy): Promise<boolean>;
  /** IMAGE ▸ Image Rotation ▸ Arbitrary: turn the canvas and every layer
   *  by `degrees` (positive = clockwise); the canvas grows to hold it.
   *  One undo step; GPU-only except for quarter turns. */
  rotateCanvas(degrees: number): Promise<boolean>;
  /** Image Size's resolution (ppi; null = undeclared). Metadata: no
   *  pixel changes. */
  setResolution(ppi: number | null): void;
  /** CURVES ▸ Auto — per-channel contrast (Photoshop's "Enhance Per
   *  Channel Contrast", 0.1 % clipped at each end) as per-channel curves.
   *  Returns the points set, for the panel's curve editor. */
  autoCurves(): ChannelCurves | null;
  /** Arm a Curves eyedropper: the next click on the image with an image
   *  tool samples there instead of acting (null disarms). */
  armCurvesPicker(kind: CurvesPick | null): void;
  /** Set a Curves eyedropper's point from the composite at image px `at`
   *  (a 3×3 average): black and white move the channel curves' ends,
   *  grey balances the three channels at that tone. Returns the
   *  per-channel points, or null. */
  curvesPick(kind: CurvesPick, at: [number, number]): ChannelCurves | null;
  /** Called by the image tools on pointer-down: when a Curves eyedropper
   *  is armed, it takes the click (and is disarmed). */
  takeCurvesPick(at: [number, number]): boolean;
  /** Arm (or, with null, disarm) Curves' targeted adjustment on
   *  `channel`'s curve, starting from the editor's `points`. While armed,
   *  a drag on the image (any image tool) moves the curve point for the
   *  tone under the pointer up or down — one curve change per drag, like
   *  a drag of the point itself. */
  armCurvesTarget(
    channel: CurveChannel | null,
    points?: Array<[number, number]>,
  ): void;
  /** ADJUST ▸ Color Lookup from a .cube file's text. */
  applyColorLookup(cubeText: string, name?: string): Promise<boolean>;
  /** The GRADIENT TOOL: foreground → background along the dragged line
   *  (image px), in `state().gradientKind`. */
  fillGradientLine(
    from: [number, number],
    to: [number, number],
  ): Promise<boolean>;
  setGradientKind(kind: GradientKind): void;
  /** Edit ▸ Fill with the foreground colour (the selection, or everything). */
  fillForeground(): Promise<boolean>;
  /** The paint bucket at image px `at`, in the foreground colour, using
   *  `state().wand` tolerance / contiguity. */
  bucketFill(at: [number, number]): Promise<boolean>;
  /** Image ▸ Rotate / Flip / Canvas Size (whole stack; clears history). */
  canvasOp(
    op: CanvasOpKind,
    size?: { width: number; height: number; anchorX: number; anchorY: number },
  ): Promise<boolean>;
  /** Image ▸ Color mode and proof ▸ 8 / 16 / 32 Bits/Channel (every layer; one undo
   *  step; 32 bits hold linear light, image ADR 484). */
  setBits(bits: ChannelBits): Promise<boolean>;
  /** Image ▸ Color mode and proof ▸ Indexed Color… — the image flattened and every pixel
   *  the nearest colour of `palette` (`colours` of them for Adaptive), at
   *  8 bits, one undo step (image ADR 484). */
  setIndexedColor(palette: IndexedPalette, colours?: number): Promise<boolean>;
  /** Image ▸ Color mode and proof ▸ Grayscale / RGB Color / CMYK Color / Lab Color (every
   *  layer; one undo step). CMYK converts through the chosen CMYK profile
   *  (`pickExportProfile`); without one the plain ink formula changes no
   *  colour, and the status says so. */
  setColorMode(mode: ColorModeName): Promise<boolean>;
  /** View ▸ Proof Colors / Gamut Warning on the image preview: `target`
   *  is the output simulated (Gray Gamma 2.2, or CMYK through the chosen
   *  profile or the document's own). A display transform only. */
  setProof(
    p: Partial<{ target: ProofTarget; colors: boolean; gamut: boolean }>,
  ): Promise<boolean>;
  /** Select ▸ Modify by `radius` px. */
  modifySelection(op: SelectionModifyOp, radius: number): boolean;
  /** Wand / bucket options. */
  setWandOptions(o: Partial<WandOptions>): void;
  /** Live preview on/off (`state().livePreview`). */
  setLivePreview(on: boolean): void;
  /** Set the foreground colour; the brush paints it from the next stroke. */
  setForeground(c: Rgba01): void;
  setBackground(c: Rgba01): void;
  /** Photoshop X: swap foreground and background. */
  swapColors(): void;
  /** Photoshop D: black foreground, white background. */
  resetColors(): void;
  /**
   * The eyedropper: average the COMPOSITE around image pixel `at`
   * (1 = that pixel, 3 = 3×3, 5 = 5×5, clipped at the edges) and make it
   * the foreground (or the background). Returns the colour, or null when
   * nothing is ingested or `at` is outside the image.
   */
  sampleColor(
    at: [number, number],
    size?: SampleSize,
    target?: "fg" | "bg",
    source?: SampleSource,
  ): Rgba01 | null;
  /** What `sampleColor` would read at `at`, without setting a colour
   *  (the samplers' read). `source` "layer" reads the active layer's own
   *  pixels; null for an adjustment layer, off-image, or nothing open. */
  readColor(
    at: [number, number],
    size?: SampleSize,
    source?: SampleSource,
  ): Rgba01 | null;
  /** The Eyedropper tool's options. Unknown sizes are ignored. */
  setEyedropperOptions(o: Partial<EyedropperOptions>): void;
  /** Place a colour sampler at image px `at`; its number, or null when
   *  four are placed already (or `at` is off the image). */
  addColorSampler(at: [number, number]): number | null;
  /** Move sampler `id` to `at`. */
  moveColorSampler(id: number, at: [number, number]): boolean;
  removeColorSampler(id: number): boolean;
  clearColorSamplers(): void;
  /** Fill the selection with the defined pattern (Edit ▸ Fill ▸ Pattern). */
  fillWithPattern(scale?: number, opacity?: number): Promise<boolean>;
  /** Shape blur with the defined pattern as the blur's shape. */
  shapeBlurWithPattern(radiusPx?: number): Promise<boolean>;
  /**
   * MOVE the SELECTED pixels. This is what the Move tool does when a
   * selection is live, and it is NOT `offsetLayer` — that moves the
   * whole layer. With a selection, the selected pixels relocate and
   * the region they came from is vacated.
   */
  moveSelection(dx: number, dy: number, vacate?: VacateMode): Promise<boolean>;
  // FILTER GALLERY — twelve primitives spanning the six families.
  // `amount` 0 is the identity on every one of them.
  galleryKuwahara(radiusPx: number, amount: number): Promise<boolean>;
  galleryPosterizeEdges(
    levels: number,
    edgeAmount: number,
    edgeThreshold: number,
    amount: number,
  ): Promise<boolean>;
  galleryGlowingEdges(
    intensity: number,
    smoothness: number,
    amount: number,
  ): Promise<boolean>;
  galleryHalftone(
    cellPx: number,
    angleDeg: number,
    contrast: number,
    amount: number,
  ): Promise<boolean>;
  galleryGrain(
    seed: number,
    sizePx: number,
    mono: boolean,
    amount: number,
  ): Promise<boolean>;
  galleryDiffuse(
    seed: number,
    radiusPx: number,
    angleDeg: number,
    anisotropy: number,
    amount: number,
  ): Promise<boolean>;
  galleryCrosshatch(
    angleDeg: number,
    spacingPx: number,
    strength: number,
    sets: number,
    amount: number,
  ): Promise<boolean>;
  galleryBasRelief(
    angleDeg: number,
    elevationDeg: number,
    height: number,
    amount: number,
  ): Promise<boolean>;
  galleryThresholdInk(
    threshold: number,
    softness: number,
    amount: number,
  ): Promise<boolean>;
  galleryStainedGlass(
    seed: number,
    cellPx: number,
    border: number,
    amount: number,
  ): Promise<boolean>;
  galleryGlass(
    seed: number,
    scalePx: number,
    distortion: number,
    amount: number,
  ): Promise<boolean>;
  galleryTexturizer(
    seed: number,
    kind: number,
    scalePx: number,
    relief: number,
    angleDeg: number,
    amount: number,
  ): Promise<boolean>;
  /** NOISE — despeckle; `amount` 0 is the identity. */
  applyDespeckle(edgeThreshold: number, amount: number): Promise<boolean>;
  /**
   * NOISE — dust & scratches. `radius` above the kernel maximum is
   * REJECTED rather than clamped: asking for a wider radius is asking
   * for a different filter, and quietly narrowing it reads as the
   * kernel being weak.
   */
  applyDustScratches(radius: number, threshold: number): Promise<boolean>;
  /**
   * MOVE the active layer's pixels. The host Selection tool moves the
   * FRAME on the page; this moves what is inside it.
   *
   * Whole-pixel offsets are bit-exact (single tap, no interpolation),
   * so repeated integer moves never degrade the layer. Sub-pixel ones
   * resample, which is the right trade for a drag that must track the
   * pointer at any zoom rather than stutter between whole pixels.
   */
  offsetLayer(dx: number, dy: number, edge?: EdgePolicy): Promise<boolean>;
  /**
   * Filter > Other > Offset — the SAME kernel with the edge policy
   * fixed to wrap, which is what makes a tile seamless.
   */
  offsetFilter(dx: number, dy: number): Promise<boolean>;
  /** BLUR — lens/bokeh; `radiusPx` below 0.5 is the identity. */
  applyLensBlur(
    radiusPx: number,
    threshold: number,
    boost: number,
  ): Promise<boolean>;
  /** NOISE — bilateral denoise; `amount` 0 is the identity. */
  applyReduceNoise(
    radiusPx: number,
    sigmaRange: number,
    amount: number,
  ): Promise<boolean>;
  /** SHARPEN — smart sharpen; `amount` 0 is the identity. */
  applySmartSharpen(
    radiusPx: number,
    amount: number,
    threshold: number,
    clampHi: number,
  ): Promise<boolean>;
  /** Per-range CMYK shift (0 reds .. 8 blacks). */
  applySelectiveColor(
    range: number,
    cmyk: readonly [number, number, number, number],
    absolute: boolean,
  ): Promise<boolean>;
  setParams(p: Partial<AdjustParams>): void;
  /** Set the composite levels (merged into params.levels). */
  setLevels(l: Partial<LevelsParams>): void;
  /** Build + set the curves tone LUT from `(input, output)` control points
   *  in [0,1] (an empty / identity set clears the curve). */
  /** Set a curve from control points: the composite ("rgb", default) or
   *  one channel's ("r", "g", "b"). */
  setCurvePoints(points: Array<[number, number]>, channel?: CurveChannel): void;
  /** Auto-enhance: derive levels (in black/white) + white balance
   *  (temp/tint) from the ingested image's histogram and set them on the
   *  params (PREVIEW-only — the user commits with Apply, like every other
   *  edit). A no-op estimate (flat/neutral image) leaves the result
   *  identity. */
  autoEnhance(): void;
  /** The crop interaction machine for the ingested image (null until an
   *  image is ingested + the engine is ready). The crop tool's gesture and
   *  the panel's crop controls drive it. */
  cropMachine(): CropMachine | null;
  /** The SELECTION interaction machine (null until an image is
   *  ingested). The marquee/lasso/wand tools drive it; the selection
   *  itself is engine state bound to the live source handle. */
  selectionMachine(): SelectionMachine | null;
  /** Re-read the engine's selection stats into `state().selection` and
   *  notify (the machines call this after every committed change). */
  refreshSelection(): void;
  /** The selection over `frameId`'s image as coverage bytes (one per
   *  image pixel, row-major, at the size of the image it was made on) —
   *  what `filterRegion { selection: true }` filters within. While the
   *  frame's image is open, its live selection; once it closed (another
   *  image opened), the selection it had then, which the session keeps
   *  for the last few frames of the open document. Otherwise why there
   *  is none to use: nothing selected, or never selected in this
   *  session (the editor's "no selection" means everything to an
   *  adjustment; a script asking for THE selection is told there is none
   *  instead). */
  liveSelection(
    frameId: string,
    /** The stored revision the frame shows now (its marker's record, null
     *  for none). A kept selection answers only on the revision it was
     *  made on or one a followed canvas operation made from it; omitted,
     *  the newest kept one answers. */
    record?: string | null,
  ):
    | { width: number; height: number; coverage: Uint8Array }
    | { refused: string };
  /** The open picture's edits are given up: nothing commits them any more
   *  (Discard, until the frame's picture is taken in again). */
  discardDraft(): void;
  /** Edits not yet in the document go into it, a commit under way waited
   *  for: before a save, and with `leaving` before another document comes
   *  on screen (the in-frame preview is then taken out too). */
  settleEdits(leaving: boolean): Promise<void>;
  /** A canvas operation committed on `frameId` through the object model,
   *  from stored revision `from` to `to`: the selection kept for `from`
   *  is carried along to `to` (a quarter turn or flip moves it with the
   *  pixels; a crop or canvas resize drops it, as in the editor). */
  followCanvasOps(
    frameId: string,
    from: string | null,
    to: string,
    ops: readonly CanvasOp[],
  ): void;
  /** Select the whole image (an explicit full-extent selection). */
  selectAll(): boolean;
  /** Deselect (back to "no selection" — adjust applies everywhere). */
  deselect(): boolean;
  /** Invert the selection ("everything" inverts to the empty selection). */
  invertSelection(): boolean;
  /** Gaussian-feather the selection edge (σ px; the fixed v0 default
   *  when omitted). False when there is no selection to feather. */
  featherSelection(sigma?: number): boolean;
  /** The PAINT interaction machine (null until an image is ingested).
   *  The brush / pencil / eraser tools drive it; it holds the pointer
   *  sampling only — the stroke's pixels are engine state. */
  brushMachine(): BrushMachine | null;
  /** Merge into the brush parameters (the panel's Brush section). Takes
   *  effect on the NEXT stroke — the in-flight one is frozen. */
  /** Turn a channel into the selection — `red`|`green`|`blue`|`alpha`|
   *  `luma`. Replaces the current selection (the panel's other combine
   *  modes belong to the marquee tools, not to a channel load). */
  selectionFromChannel(channel: string): boolean;
  /** SELECTION → PATH: trace the selection and insert the result as real
   *  vector polygons on the page, in DOCUMENT coordinates. The first
   *  document mutation this bundle makes — everything else it does lands
   *  in the engine or on the scene channel — so it is undoable through
   *  the host's own history, not the image journal. */
  selectionToPath(threshold?: number, tolerance?: number): Promise<boolean>;
  /** PATH → SELECTION: read the selected vector element's anchors through
   *  the host, flatten its curves, and make it the selection. */
  selectionFromPath(): Promise<boolean>;
  /** Update the type settings the tool reads on its next click. */
  setType(
    p: Partial<{
      text: string;
      family: string;
      sizePx: number;
      style: string | null;
      baselineShiftPx: number;
      hScalePct: number;
      vScalePct: number;
      skewDeg: number;
      underline: boolean;
      strikethrough: boolean;
      ligatures: boolean;
      align: "left" | "center" | "right";
      textCase: "none" | "upper" | "lower";
      trackingPerMille: number;
      leadingPx: number | null;
    }>,
  ): void;
  /** RASTER TYPE: paint shaped, rasterized text into the active layer at
   *  the BASELINE origin `point` (image px).
   *
   *  The font comes from the HOST — `assets.getFontFace` serves bytes the
   *  document already embeds, never a network fetch — so a bundle
   *  renders exactly the faces the document has and stays offline by
   *  construction. */
  paintText(
    point: [number, number],
    text: string,
    family: string,
    sizePx: number,
  ): Promise<boolean>;
  /** Set the clone/heal anchor (the alt-click). Image px. */
  setCloneSource(point: [number, number]): void;
  /** Aligned: the source keeps a fixed offset from the cursor and tracks
   *  the brush. Unaligned restarts from the anchor on every stroke,
   *  which is how a motif is stamped repeatedly. */
  setCloneAligned(aligned: boolean): void;
  /** Merge into the dodge / burn / sponge options. */
  setTone(patch: Partial<ToneOptions>): void;
  setBrushParams(p: Partial<BrushParams>): void;
  /** Load a Photoshop `.abr` brush library. Parses only — nothing about
   *  the current brush changes until `applyBrushPreset`. Resolves false
   *  (with the reader's own reason in `status`) when the bytes are not
   *  an `.abr`.
   *
   *  ASYNC because it BOOTS the engine if needed: presets are
   *  parameters, so a designer can pick a brush library before there is
   *  any image to paint on, and refusing until after an ingest would be
   *  an implementation detail leaking into the workflow. */
  loadBrushLibrary(name: string, bytes: Uint8Array): Promise<boolean>;
  /** Adopt a preset's parameters into the live brush. Applies ONLY what
   *  the engine's tip has — size, hardness, spacing — and says in
   *  `status` what the preset carried that could not be applied
   *  (roundness/angle: the tip is circular; a non-pixel diameter). */
  applyBrushPreset(index: number): boolean;
  /** Merge into Brush Settings (each pane, each jitter, field by field). */
  setBrushDynamics(patch: DynamicsPatch): void;
  /** Merge into one paint tool's options. */
  setPaintToolOptions<K extends keyof PaintToolOptions>(
    tool: K,
    patch: Partial<PaintToolOptions[K]>,
  ): void;
  /** DEFINE BRUSH PRESET: the selection's pixels (the whole image without
   *  one) become a sampled tip, added to the library and applied. */
  defineBrushPreset(name?: string): Promise<boolean>;
  /** SAVE PRESET: the brush as it is now becomes the active new preset. */
  saveBrushPreset(name?: string): string;
  /** Apply a library preset (Protect Texture keeps the current texture). */
  applyUserPreset(id: string): boolean;
  renameBrushPreset(id: string, name: string): void;
  deleteBrushPreset(id: string): void;
  moveBrushPreset(from: number, to: number): void;
  /** Import an `.abr` library or a paged preset file (`.json`) into the
   *  library. */
  importBrushPresets(): Promise<boolean>;
  /** Export the library: `abr` (Photoshop's format, what it can carry) or
   *  `json` (the session's own format, every setting). */
  exportBrushPresets(format: "abr" | "json"): Promise<boolean>;
  /** MAGIC ERASER at an image-px point (one undo step). */
  magicErase(point: [number, number]): Promise<boolean>;
  /** What the History brushes paint from and could bring back. */
  historyReading(): HistoryReading;
  /** The pixels a click at image px `at` would change; null outside the
   *  image or the selection, and where the click would be refused. */
  clickRegion(
    tool: "bucket" | "magicEraser",
    at: [number, number],
  ): EditRegion | null;
  /** OPEN a stroke on the engine-held source with the current brush
   *  params + the bound selection (both frozen for its duration).
   *  GPU-only: false with an honest status when there is no device,
   *  nothing ingested, or the engine refuses. */
  brushBegin(
    tool: StrokeTool,
    opts?: { smoothingRadiusPx?: number },
  ): Promise<boolean>;
  /** Feed one pointer sample and re-submit the in-frame preview from the
   *  painted pixels. False when no stroke is open. */
  brushExtend(sample: BrushSample): Promise<boolean>;
  /** CLOSE the stroke: the painted pixels become a NEW engine-held
   *  source (the crop / fill commit pattern — DESTRUCTIVE into the
   *  engine's working image; the document and the source file are
   *  untouched, and re-ingesting the frame is the only restore this
   *  plugin owns). Carries the selection over (the result is the same
   *  size) and re-composites through the adjust chain. */
  brushCommit(): Promise<boolean>;
  /** ABANDON the stroke — the engine-held source was never mutated, so
   *  this restores it exactly (and re-composites the frame). */
  brushCancel(): void;
  // ── THE LAYER GRAPH ───────────────────────────────────────────────
  /** Add an empty transparent layer above the active one (it becomes
   *  active) and re-composite. */
  addLayer(name?: string): Promise<boolean>;
  duplicateLayer(index: number): Promise<boolean>;
  /** Remove a layer. Refused for the last one; NOT undoable (the
   *  journal is a pixel log — stated in the panel). */
  removeLayer(index: number): Promise<boolean>;
  /** Move a layer in stack order (0 = bottom). */
  reorderLayer(from: number, to: number): Promise<boolean>;
  /** Choose the layer that paint / fill / bake land in. */
  setActiveLayer(index: number): boolean;
  setLayerVisible(index: number, visible: boolean): Promise<boolean>;
  setLayerOpacity(index: number, opacity: number): Promise<boolean>;
  setLayerBlend(index: number, blend: string): Promise<boolean>;
  setLayerLocked(index: number, locked: boolean): boolean;
  /** Make the current selection this layer's mask, then re-composite —
   *  a mask changes what the page shows, unlike a lock. */
  layerMaskFromSelection(index: number): Promise<boolean>;
  /** Toggle whether the mask applies; the coverage is retained. */
  setLayerMaskEnabled(index: number, enabled: boolean): Promise<boolean>;
  /** Clip a layer to the one beneath it (or release it). Confines it to
   *  the base's ALPHA, multiplied with any mask it already has. */
  setLayerClipped(index: number, clipped: boolean): Promise<boolean>;
  /** Group the CONTIGUOUS run `from..=to`. */
  groupLayers(from: number, to: number, name?: string): Promise<boolean>;
  /** Dissolve a group; its layers stay. */
  ungroupLayers(id: number): Promise<boolean>;
  setGroupVisible(id: number, visible: boolean): Promise<boolean>;
  setGroupOpacity(id: number, opacity: number): Promise<boolean>;
  setGroupName(id: number, name: string): Promise<boolean>;
  setGroupBlend(id: number, blend: string): Promise<boolean>;
  /** Pass-through (members reach the stack below) vs isolated. */
  setGroupPassThrough(id: number, passThrough: boolean): Promise<boolean>;
  /** Delete the mask outright. */
  clearLayerMask(index: number): Promise<boolean>;
  /** ADD LAYER MASK to `index` — reveal all (white, nothing changes until
   *  it is painted) or hide all (black). The mask becomes the paint
   *  tools' target, so the next stroke paints it. One undo step. */
  addLayerMask(index: number, revealAll: boolean): Promise<boolean>;
  /** Point the paint tools at `index`'s pixels or at its layer MASK (and
   *  make it active). On the mask the brush paints the foreground's grey
   *  and the eraser paints white (reveals). */
  setEditTarget(index: number, target: EditTarget): boolean;
  /** Convert a pixel layer into a smart object (one-way — the source is
   *  preserved and going back would discard it). */
  makeLayerSmart(index: number): Promise<boolean>;
  /** Re-render a smart object at `scale` from its preserved source. */
  renderLayerSmart(index: number, scale: number): Promise<boolean>;
  setLayerName(index: number, name: string): boolean;
  /** BAKE the panel's adjustment chain destructively into the ACTIVE
   *  layer (journaled, so undoable). The chain is otherwise a
   *  re-runnable preview that never mutates a pixel. */
  bakeAdjustToLayer(): Promise<boolean>;
  /** Stack the panel's chain as an ADJUSTMENT LAYER — the
   *  non-destructive counterpart of {@link bakeAdjustToLayer}. No pixel
   *  is written, so deleting the layer restores the original exactly. */
  addAdjustmentLayer(): Promise<boolean>;

  // ── Photoshop layer parity (WP5.3) — each verb is one undo step ──
  /** Layer ▸ New Adjustment Layer ▸ `kind`, at Photoshop's defaults,
   *  above the active layer; a selection becomes its mask. */
  addAdjustmentLayerOf(kind: AdjustmentKind): Promise<boolean>;
  /** Retune a typed adjustment layer (its Properties); `values` is the
   *  kind's block (`Adjustment::values`). */
  setTypedAdjustment(
    index: number,
    values: readonly number[],
    cube?: readonly number[],
    label?: string,
  ): Promise<boolean>;
  /** An adjustment or fill layer's parameters, or null. */
  layerParams(index: number): LayerParams | null;
  /** Layer ▸ New Fill Layer ▸ Solid Color (the foreground colour),
   *  Gradient (foreground to background) or Pattern (the defined
   *  pattern); a selection becomes its mask. */
  addFillLayer(kind: FillKind): Promise<boolean>;
  /** A fill layer's Properties: its block (`FillSource::values`). */
  setFillLayer(
    index: number,
    kind: FillKind,
    values: readonly number[],
  ): Promise<boolean>;
  /** Layer ▸ Rasterize: a fill layer's or smart object's render becomes
   *  pixels. */
  rasterizeLayer(index: number): Promise<boolean>;
  /** WP5.10 — a new TYPE layer at `frame` (image px): a point (a click)
   *  or a box (a drag), its text `text` (the Type section's when
   *  omitted, else a placeholder), styled from the Type section and the
   *  foreground colour, laid out and drawn by the engine. Opens the
   *  on-canvas editing session on it. Resolves the new layer's index, or
   *  null when nothing was added (no image, no story door). */
  addTypeLayer(frame: TypeFrame, text?: string): Promise<number | null>;
  /** A type layer's source, or null for another layer. */
  typeLayerSource(index: number): TypeSource | null;
  /** Change a type layer's source (`edit` returns the new one) and
   *  re-render it through the engine. `session` names an editing
   *  session: its writes are one undo step. */
  editTypeLayer(
    index: number,
    edit: (src: TypeSource) => TypeSource,
    session?: string,
  ): Promise<boolean>;
  /** Start editing a type layer's text on the canvas (the overlay). */
  beginTypeEdit(index: number): boolean;
  /** The text being typed in the overlay: re-rendered as it changes,
   *  every write of the session one undo step. */
  setTypeEditText(text: string): Promise<boolean>;
  /** End the editing session. */
  endTypeEdit(): void;
  /** Type ▸ Warp Text: the active type layer's warp. */
  setTypeWarp(warp: TypeWarp, index?: number): Promise<boolean>;
  /** Re-render every type layer whose pixels are stale (after a move or
   *  Image Size). */
  refreshTypeLayers(): Promise<number>;
  /** Type ▸ Paint text into layer: the raster type of before, at the
   *  last type-tool point (the image centre before any). */
  paintTextIntoLayer(): Promise<boolean>;
  setLayerFillOpacity(index: number, fill: number): Promise<boolean>;
  /** Blend If's 32 sliders, or null to clear. */
  setLayerBlendIf(
    index: number,
    sliders: readonly number[] | null,
  ): Promise<boolean>;
  setLayerKnockout(index: number, knockout: Knockout): Promise<boolean>;
  /** The four locks (any left out keep their state). */
  setLayerLocks(
    index: number,
    locks: Partial<LayerLocksInfo & { pixels: boolean }>,
  ): boolean;
  setLayerColor(index: number, color: ColorLabel): boolean;
  setGroupColor(id: number, color: ColorLabel): boolean;
  /** Link the layers at `indices` (two or more): they move together. */
  linkLayers(indices: readonly number[]): boolean;
  unlinkLayer(index: number): boolean;
  mergeDown(): Promise<boolean>;
  mergeVisible(): Promise<boolean>;
  stampVisible(): Promise<boolean>;
  flattenImage(): Promise<boolean>;
  /** Merge group `id` (the active layer's group by default). */
  mergeGroup(id?: number): Promise<boolean>;
  layerViaCopy(): Promise<boolean>;
  layerViaCut(): Promise<boolean>;
  /** New Layer Comp (records visibility, position and appearance unless
   *  told otherwise). */
  newLayerComp(
    name?: string,
    record?: Partial<{
      visibility: boolean;
      position: boolean;
      appearance: boolean;
    }>,
  ): boolean;
  updateLayerComp(id: number): boolean;
  applyLayerComp(id: number): Promise<boolean>;
  deleteLayerComp(id: number): boolean;
  renameLayerComp(id: number, name: string): boolean;
  /** Align the active layer and its links on `edge` of the canvas, the
   *  selection, or their joint bounds. */
  alignLayers(edge: AlignEdge, to?: AlignTo): Promise<boolean>;
  distributeLayers(axis: "horizontal" | "vertical"): Promise<boolean>;
  /** The Layers list's search and filter (by name, kind, colour label). */
  setLayerFilter(patch: Partial<LayerFilter>): void;
  /** Undo / redo the newest journaled PIXEL edit (paint, fill, bake).
   *  Layer STRUCTURE changes are not journaled. */
  undo(): Promise<boolean>;
  /** Walk BACK `n` journal steps — the History panel's "jump to here".
   *  The journal is a stack, not a random-access log, so this is n
   *  undos; holding every intermediate state to make it O(1) would cost
   *  exactly what the byte budget exists to bound. */
  undoSteps(n: number): Promise<boolean>;
  /** Walk FORWARD `n` journal steps. */
  redoSteps(n: number): Promise<boolean>;
  redo(): Promise<boolean>;
  /** Commit the crop: cut every layer and mask of the source to the
   *  machine's rect (straightened first at a non-zero angle), in place on
   *  the same handle as one undo step that keeps the history; drop the
   *  selection, recompute the histogram, and re-composite in-frame.
   *  Returns false when there is nothing to crop or the rect is empty. */
  commitCrop(): Promise<boolean>;
  /** COMMITTED apply: adjust on the GPU + submit the in-frame layer. */
  apply(): Promise<boolean>;
  /** C-6 — claim the ingested image's tile resource so the renderer
   *  pulls level-0 tiles for it (the v44 wire). Returns false when there
   *  is nothing ingested, no target frame, or the host wires no resource
   *  channel. Disposing the session (or re-ingesting) releases the claim. */
  claimTiles(): boolean;
  /** True while a tile resource is claimed (the panel reflects it). */
  tilesClaimed(): boolean;
  /** Clear the layer + return to identity params. */
  reset(): Promise<void>;
  dispose(): void;
}

/** The raw id string of an `ElementId`-ish value (wire ids carry a
 *  string `id`; tolerate a plain string). Structural — no wire import. */
export function elementIdOf(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null) {
    const e = value as { id?: unknown };
    if (typeof e.id === "string") return e.id;
  }
  return null;
}

/** Subdivisions per cubic segment when flattening a host path into the
 *  pixel mask. The target is a per-pixel coverage, so more precision
 *  than this buys nothing measurable and the cost stays bounded. */
/** The status line's sentences (and the notes it carries): every outcome
 *  and refusal a session action reports, in the editor's language when
 *  the action runs. */
const S = defineMessages("image.status", {
  noLayerStyleToCopy: "The active layer has no layer style",
  layerStyleCopied: "Layer style copied",
  noLayerStyleToPaste: "No layer style copied yet: use Copy layer style",
  noLayerStyleToClear: "The active layer has no layer style to clear",
  noSuchStylePreset: 'No style called "{name}"',
  nothingIngestedIngestAPlacedImage:
    "Nothing ingested — ingest a placed image first.",
  frameDeselectedInFramePreviewCleared:
    "Frame deselected — in-frame preview cleared.",
  selectExactlyOnePlacedImageFrame: "Select exactly one placed image frame.",
  selectionCarriesNoElementId: "Selection carries no element id.",
  readingPlacedBytes: "Reading placed bytes…",
  noPlacedImageOnThisFrame:
    "No placed image on this frame (or the link is unresolved).",
  patchNeedsASelectionSelectThe:
    "Patch needs a selection — select the area to replace, then drag it onto the source.",
  webgpuUnavailableTheAdjustedSaveBack:
    "WebGPU unavailable — the adjusted save-back needs a device.",
  compositingTheFullResolutionResult: "Compositing the full-resolution result…",
  psdSaveBackUnavailableTheStructural:
    "PSD save-back unavailable — the structural parse failed on this file (the adjusted PNG lane is still available via Export).",
  thisEditorVersionCannotSaveFiles:
    "This editor version cannot save files from a panel — use the Export Center.",
  webgpuUnavailableTheAdjustedExportNeeds:
    "WebGPU unavailable — the adjusted export needs a device.",
  commitNeedsAnImageIngestedFrom:
    "Commit needs an image ingested from a frame in the document.",
  committingTheImageToTheDocument: "Committing the image to the document…",
  noPatternDefinedUseDefinePattern:
    "No pattern defined — use Define pattern first.",
  shapeBlurUsesTheDefinedPattern:
    "Shape blur uses the defined pattern as its shape — define one first.",
  webgpuUnavailableTheGeneratorsAreGpu:
    "WebGPU unavailable — the generators are GPU-only kernels.",
  selectTheAreaToFillFirst:
    "Select the area to fill first — content-aware fill synthesises the SELECTION from the rest of the image.",
  autoEnhanceSetLevelsWhiteBalance:
    "Auto-enhance set levels + white balance — click Apply to composite (document unchanged).",
  selectedAllAdjustmentsApplyToThe:
    "Selected all — adjustments apply to the whole image.",
  deselectedAdjustmentsApplyToTheWhole:
    "Deselected — adjustments apply to the whole image.",
  selectionInverted: "Selection inverted.",
  nothingToResizeIngestAnImage: "Nothing to resize — ingest an image first.",
  nothingSelectedSelectARegionFirst:
    "Nothing selected — select a region first.",
  theFrameSGeometryCouldNot:
    "The frame's geometry could not be read, so the path would land in the wrong place. Nothing was inserted.",
  selectExactlyOneVectorElementOther:
    "Select exactly ONE vector element (other than the image frame) to load its path as the selection.",
  thatElementExposesNoPathWith:
    "That element exposes no path with at least three anchors (a plain rectangle often carries none).",
  theImageFrameSGeometryCould: "The image frame's geometry could not be read.",
  thisHostServesNoFontsAssets: "This host serves no fonts (assets.fonts@1).",
  theImageEngineCouldNotStart: "The image engine could not start.",
  thisHostWiresNoFilePicker:
    "This host wires no file picker (shell.pickFile@1).",
  noSuchBrushPreset: "No such brush preset.",
  nothingToPaintOnIngestA: "Nothing to paint on — ingest a placed image first.",
  webgpuUnavailablePaintingIsGpuOnly:
    "WebGPU unavailable — painting is GPU-only.",
  altClickToSetTheClone:
    "Alt-click to set the clone source first — a clone with no source has nothing to copy.",
  paintingIntoTheEngineImageSelect:
    "Painting into the engine image — select the target frame to see the stroke in-frame.",
  adjustmentLayerAddedItTransformsEverything:
    "Adjustment layer added — it transforms everything beneath it, and deleting it restores the original exactly.",
  strokeCancelledTheEnginePixelsAre:
    "Stroke cancelled — the engine pixels are exactly as they were.",
  nothingToCropIngestAPlaced: "Nothing to crop — ingest a placed image first.",
  nothingIngestedSelectAnImageFrame:
    "Nothing ingested — select an image frame and ingest first.",
  selectTheTargetFrameToComposite:
    "Select the target frame to composite the import into.",
  noSceneChannelRenderingScenelayer1:
    "No scene channel (rendering.sceneLayer@1 is false).",
  webgpuUnavailableOnlyTheIdentityComposite:
    "WebGPU unavailable — only the identity composite works.",
  adjusting: "Adjusting…",
  selectTheFrameToClaimTiles: "Select the frame to claim tiles for.",
  hostServesNoTileResourceRendering:
    "Host serves no tile resource (rendering.resourceProvider@1 is false).",
  resetInFramePreviewCleared: "Reset — in-frame preview cleared.",
  adjustmentEditFailed: "Adjustment edit failed: {error}",
  compositeFailed: "Composite failed: {error}",
  groupEditFailed: "Group edit failed: {error}",
  decodeFailed: "Decode failed: {error}",
  modifyFailed: "Modify failed: {error}",
  psdEditFailed: "PSD edit failed: {error}",
  psdRenameFailed: "PSD rename failed: {error}",
  psdRemoveFailed: "PSD remove failed: {error}",
  psdSaveFailed: "PSD save failed: {error}",
  saveBackFailed: "Save-back failed: {error}",
  exportFailed: "Export failed: {error}",
  commitFailed: "Commit failed: {error}",
  definePatternFailed: "Define pattern failed: {error}",
  fillFailed: "Fill failed: {error}",
  autoEnhanceFailed: "Auto-enhance failed: {error}",
  selectAllFailed: "Select all failed: {error}",
  invertSelectionFailed: "Invert selection failed: {error}",
  featherFailed: "Feather failed: {error}",
  resizeFailed: "Resize failed: {error}",
  channelSelectionFailed: "Channel selection failed: {error}",
  pathReadFailed: "Path read failed: {error}",
  pathSelectionFailed: "Path selection failed: {error}",
  typeFailed: "Type failed: {error}",
  paintFailed: "Paint failed: {error}",
  paintCommitFailed: "Paint commit failed: {error}",
  selectLayerFailed: "Select layer failed: {error}",
  layerMaskFailed: "Layer mask failed: {error}",
  layerMaskToggleFailed: "Layer mask toggle failed: {error}",
  clipFailed: "Clip failed: {error}",
  groupFailed: "Group failed: {error}",
  ungroupFailed: "Ungroup failed: {error}",
  convertToSmartObjectFailed: "Convert to smart object failed: {error}",
  smartReRenderFailed: "Smart re-render failed: {error}",
  addLayerMaskFailed: "Add layer mask failed: {error}",
  editTargetFailed: "Edit target failed: {error}",
  layerMaskClearFailed: "Layer mask clear failed: {error}",
  layerLockFailed: "Layer lock failed: {error}",
  renameFailed: "Rename failed: {error}",
  adjustmentLayerFailed: "Adjustment layer failed: {error}",
  bakeFailed: "Bake failed: {error}",
  cropFailed: "Crop failed: {error}",
  adjustFailed: "Adjust failed: {error}",
  initial: "Select a placed image on the page, then choose Use selected frame.",
  changedOutside:
    "This frame's image was changed outside paged.image since its layers were stored, so it opens as one layer.",
  storedUnreadable:
    "Stored layers could not be read ({reason}" + "); opened as one layer.",
  storedUnrestorable:
    "Stored layers could not be restored ({error}" + "); opened as one layer.",
  reopenedPending:
    "Reopened {count, plural, one {# stored layer} other {# stored layers}} (revision {rev}; its composite is new and will be committed).",
  reopened:
    "Reopened {count, plural, one {# stored layer} other {# stored layers}} (revision {rev}" +
    ").",
  noGpuDetail:
    "WebGPU unavailable — adjustments disabled (kernels are GPU-only; identity composite still works)",
  whatFailed: "{what} failed: {error}",
  undoFailed: "Undo failed: {error}",
  redoFailed: "Redo failed: {error}",
  nothingToUndo: "Nothing to undo.",
  nothingToRedo: "Nothing to redo.",
  droppedPermanent:
    "{count, plural, one {# older edit is past the undo budget and permanent.} other {# older edits are past the undo budget and permanent.}}",
  undid: "Undid “{label}”.",
  redid: "Redid “{label}”.",
  psdLayersOpened:
    "Opened the PSD's own {count, plural, one {# layer} other {# layers}}.",
  psdLayersDeclined: "Layered PSD import declined — {why}",
  decodedOffThread: "{name} — {width}×{height} decoded (off-thread).",
  decoded: "{name} — {width}×{height} decoded.",
  engineUnavailable: "Engine unavailable: {detail}",
  unknown: "unknown",
  importedUnbound:
    "{name} — {width}×{height} decoded. Select an image frame and Apply to composite.",
  importedPlaced:
    "{name} — {width}×{height} decoded and placed in the selected frame, {count, plural, one {# layer} other {# layers}} stored with it (revision {rev}" +
    "). Double-click the frame to edit the layers; undo in the document removes it.",
  importedNotPlaced:
    "{name} — {width}×{height} decoded into the selected frame, but not placed in it: {reason}",
  importedPreview:
    "{name} — {width}×{height} decoded into the selected frame. Apply to composite, or paint on it.",
  canvasSized: "Canvas size → {width}×{height}. One undo step.",
  canvasChanged: "Canvas → {width}×{height}. One undo step.",
  modeBitsSet: "Mode → {bits} bits per channel. One undo step.",
  modeBitsAlready: "The image already has {bits} bits per channel.",
  modeColorSet: "Mode → {mode}. One undo step.",
  modeColorAlready: "The image is already in {mode}.",
  modeCmykNoProfile:
    "CMYK Color without a CMYK profile: the plain ink formula changes no color. Choose a CMYK profile in Export as… to convert through a press.",
  proofOn: "Proof view on (the document is unchanged).",
  proofOff: "Proof view off.",
  proofFailed: "Proof view failed: {error}",
  modeNameGray: "Greyscale",
  modeNameRgb: "RGB color",
  modeNameCmyk: "CMYK color",
  modeNameLab: "Lab color",
  modeNameIndexed: "Indexed color",
  modeNameMultichannel: "Multichannel",
  modeNameDuotone: "Duotone",
  modeIndexedSet:
    "Mode → Indexed color, {count} colors. The image was flattened. One undo step.",
  psdSaveBack: "PSD save-back — {shape}.",
  jpegSaveBack:
    "JPEG save-back — re-encoded at the fixed v0 quality (the source was a JPEG).",
  pngSaveBack: "PNG save-back — lossless re-encode of the adjusted pixels.",
  tiffSaveBack:
    "TIFF save-back — LZW re-encode of the adjusted pixels, metadata kept.",
  webpSaveBack:
    "WebP save-back — lossless re-encode of the adjusted pixels, metadata kept.",
  exported: "Exported {file}, {bytes} bytes.",
  exportStaged: "{file}, {bytes} bytes — ready for the exporters.",
  exportNoteWebpLossless: "WebP is written lossless (no lossy encoder).",
  exportNoteCmykProfile: "Converted to CMYK through the profile.",
  exportNoteCmykNaive:
    "Converted to CMYK without a profile (naive formula); no profile embedded.",
  exportNoteWidened: "8-bit pixels written as 16 bits (no added precision).",
  exportNoteNarrowed: "This format holds 8 bits; the pixels were narrowed.",
  exportNoteAlphaDropped: "JPEG has no transparency; it was dropped.",
  exportNoteGrayUntagged: "Grayscale is written without a profile.",
  exportNoteGifPalette:
    "GIF holds 256 colors and one bit of transparency: the colors were reduced.",
  exportNoteJxlLossless: "JPEG XL is written lossless.",
  exportNoteNoMetadata:
    "This format carries no metadata or color profile; none was written.",
  layeredTiffNeedsPsd:
    "A TIFF with layers is written from a PSD: open the image from a PSD first.",
  layeredTiffExported:
    "{file} — a TIFF with the PSD's layers (Photoshop reopens them).",
  exportProfileSet: "CMYK profile: {name}.",
  noProfileChosen: "No profile chosen.",
  saveBackReady: "{note} {file}, {bytes} bytes — ready.",
  saveFromPanel:
    "Save it from the panel, or deliver it from the Export Center.",
  noPanelSave:
    "This editor version cannot save files from a panel — deliver it from the Export Center.",
  savedHandedOver:
    "{file} handed to the host's save path (a browser download cannot report a cancel, so this is delivery, not proof of a file on disk).",
  saveDeclined: "The host declined to save {file}.",
  psdExport: "PSD export — {note}.",
  psdExportFlattened: "PSD export flattened: {reason}.",
  gpuOnlyKernel: "WebGPU unavailable — {label} is a GPU-only kernel.",
  applied: "{label} applied.",
  sampledAverage: "Sampled {colour} at {x}, {y} ({size}×{size} average).",
  sampled: "Sampled {colour} at {x}, {y}.",
  sampledNothing:
    "The current layer has no pixels there (an adjustment layer, or transparent) — nothing sampled.",
  samplersFull:
    "{max} color samplers are placed already — Alt-click one to remove it.",
  bakedTooLarge:
    "The baked image is {size} MB; the host takes at most 8 MB per image until it accepts binary transfers. Nothing was committed.",
  committed:
    "Committed revision {rev}: {count, plural, one {# layer} other {# layers}} stored in the document ({pieces} of layer data), the composite placed in the frame. Undo in the document reverts it.",
  pieces: "{count, plural, one {# new piece} other {# new pieces}}",
  patternFromSelection:
    "Pattern defined — {w}×{h} px from the selection's bounds.",
  patternFromImage: "Pattern defined — {w}×{h} px from the whole image.",
  filledSelection:
    "Filled the selection with {what}{how} Document unchanged; Apply to recomposite.",
  filledImage:
    "Filled the whole image with {what}{how} Document unchanged; Apply to recomposite.",
  aGradient: "a {kind} gradient",
  noise: "noise",
  onLayerUndoable: " on layer “{layer}” — undoable.",
  destructive: " (destructive, no layer stack bound).",
  feathered: "Selection feathered (σ {sigma}px).",
  resampled:
    "Resampled to {width}×{height} ({filter}" +
    ") — document unchanged; Apply to recomposite.",
  fromChannel:
    "Selection loaded from the {channel} channel — its values ARE the coverage, so mid-tones select partially.",
  nothingTraced:
    "Nothing traced at coverage ≥ {threshold} — the selection is empty at that cut.",
  hostRefusedInsert: "the host refused the insert",
  pathInsertRefusedBecause: "The host refused the path insert: {error}",
  pathInsertRefused: "The host refused the path insert.",
  traced:
    "Traced {count, plural, one {# path} other {# paths}} from the selection",
  tracedHoles:
    "({count, plural, one {# of them hole} other {# of them holes}}, inserted separately — this engine emits one polygon per contour)",
  fromPath:
    "Selection loaded from a {anchors}-anchor path ({points} points after flattening).",
  noFontBytes:
    "The document carries no bytes for “{face}” — type renders the faces the document already embeds, never a web fetch.",
  typeMissingGlyphs:
    "Type set in {family} — {count, plural, one {# character has no glyph in this font and was not drawn.} other {# characters have no glyph in this font and were not drawn.}}",
  typeStyleDrift:
    "Type set in {family} — the document embeds no “{style}” face, so “{used}” was used.",
  typeSet: "Type set in {face}.",
  cloneSourceSet: "Clone source set at {x}, {y} — paint to copy from there.",
  brushLibrary:
    "{name}: {count, plural, one {# brush preset} other {# brush presets}}",
  sampledTips:
    ", {count, plural, one {# sampled tip} other {# sampled tips}} (bitmap tips are not painted — the engine's tip is parametric)",
  readerWarnings:
    ", {count, plural, one {# reader warning} other {# reader warnings}}",
  diameterIn: "diameter in {unit}",
  unknownUnit: "an unknown unit",
  noHardness: "hardness (the file carries none for this tip kind)",
  spacingDisabled: "spacing (disabled in the preset)",
  roundnessCircular: "roundness — the tip is circular",
  angleCircular: "angle — the tip is circular",
  brushPresetPartial: "Brush: {name} — not applied: {list}",
  brushPreset: "Brush: {name}",
  intoLayer: "layer “{layer}”",
  intoEngineImage: "the engine image",
  painted: "Painted {count, plural, one {# dab} other {# dabs}} into {where}",
  paintedUndoable:
    " — undoable (the stroke's tiles are journaled). The document and the source file are unchanged.",
  paintedDestructive:
    " (destructive, no layer stack bound — re-ingest to restore).",
  historyWindow:
    "History window: {steps}, {dropped} past the undo budget and now permanent.",
  steps: "{count, plural, one {# step} other {# steps}}",
  olderEdits: "{count, plural, one {# older edit} other {# older edits}}",
  layerAdded:
    "Added layer “{name}” — paint, fills and bakes land there until you pick another.",
  layerN: "layer {index}",
  layerRemoved: "Removed “{name}” — Undo brings it back.",
  editingAdjustment:
    "Editing adjustment layer “{name}” — the sliders change it directly.",
  maskRevealAll:
    "Added a reveal-all mask. Paint tools now edit the mask: the brush paints the foreground's grey, the eraser reveals.",
  maskHideAll:
    "Added a hide-all mask — the layer is hidden until you paint it back in. Paint tools now edit the mask: the brush paints the foreground's grey, the eraser reveals.",
  theActiveLayer: "the active layer",
  baked:
    "Baked the adjustments into layer “{name}” (undoable) and reset the panel to identity — the chain now lives in those pixels.",
  croppedStraightened:
    "Cropped to {width}×{height} (straightened {angle}° — bilinear resample) (document unchanged — engine source only; Apply to recomposite).",
  cropped:
    "Cropped to {width}×{height} (document unchanged — engine source only; Apply to recomposite).",
  compositedMasked:
    "Composited {width}×{height} into the frame (adjustments masked to the selection) (document unchanged — preview layer only).",
  composited:
    "Composited {width}×{height} into the frame (document unchanged — preview layer only).",
  tilesClaimed:
    "Claimed tile resource for the frame (level-0 lane; {width}×{height}" +
    "). The renderer pulls tiles at its current scale.",
  selectionExpanded: "Selection expanded by {radius} px.",
  selectionContracted: "Selection contracted by {radius} px.",
  selectionBordered: "Selection bordered by {radius} px.",
  selectionSmoothed: "Selection smoothed by {radius} px.",
  filterNeedsAnImage: "Open an image to use {label}.",
  filterCancelled: "{label} cancelled — the image is as it was.",
  trimmed: "Trimmed to {width}×{height}.",
  trimNothing: "Trim would leave nothing — nothing was trimmed.",
  trimNoop: "Nothing to trim on any side.",
  rotatedCanvas: "Rotated the canvas {degrees}° — now {width}×{height}.",
  rotateNoop: "A whole turn leaves the canvas as it is.",
  resolutionSet: "Resolution set to {ppi} ppi.",
  autoCurves: "Curves set to each channel's own contrast (0.1 % clipped).",
  autoCurvesFlat: "Auto found no contrast to stretch.",
  curvesPickArmed: "Click the image to set the {kind} point.",
  curvesPicked: "Curves {kind} point set from {colour} at {x}, {y}.",
  curvesTargetArmed:
    "Drag up or down on the image to move the curve for the tone under the pointer.",
  curvesTargeted: "Curve point {input} moved to {output}.",
  noFilterImageChosen: "No image was chosen; the filter keeps its source.",
});

/** The filters with no dialog, as the status line and the undo step
 *  name them. */
const ONE_SHOT = defineMessages("image.effect", {
  solarize: "Solarize",
  facet: "Facet",
  desaturate: "Desaturate",
  equalize: "Equalize",
});

/** The Curves eyedroppers' names, as the status line says them. */
const BS = defineMessages("image.brushEngine", {
  defineNeedsImage: "Define Brush Preset needs an image — open one first.",
  defineFailed: "Define Brush Preset: {error}",
  defined: "Brush preset “{name}” defined — {w}×{h} px tip.",
  saved: "Brush preset “{name}” saved.",
  applied: "Brush: {name}",
  noSuchPreset: "No such brush preset.",
  importChosenNothing: "No brush file chosen.",
  importedJson:
    "{count, plural, one {# brush preset} other {# brush presets}} imported from {name}.",
  importedAbr:
    "{count, plural, one {# brush preset} other {# brush presets}} imported from {name}.",
  importFailed: "{name}: {error}",
  exportedJson: "Brush presets exported ({name}).",
  exportedAbr: "Brush presets exported as .abr ({name}).",
  exportNoSaver: "This host wires no file saver (shell.saveFile@1).",
  exportDeclined: "The brush presets were not saved.",
  exportFailed: "Export failed: {error}",
  textureNoPattern:
    "Texture is on but no pattern is defined — define a pattern first; the stroke paints untextured.",
  unknownDynamicsKeys: "The engine has settings this panel cannot set: {keys}.",
  historyFailed: "History brush: {error}",
  magicEraseFailed: "Magic eraser: {error}",
  magicErased: "Erased the color region at {x},{y}.",
  noEngine: "The image engine could not start.",
});

const PICK = defineMessages("image.curvesPick", {
  black: "black",
  grey: "grey",
  white: "white",
});

/** The names of the whole-image effects and layer operations, as the
 *  status line reports them (message keys; `applyEffect` and `layerOp`
 *  read them through `t`). */
const E = defineMessages("image.effect", {
  freeTransform: "Free transform",
  redEye: "Red eye",
  patch: "Patch",
  median: "Median",
  gradient: "Gradient",
  fill: "Fill",
  paintBucket: "Paint bucket",
  gradientMap: "Gradient map",
  emboss: "Emboss",
  findEdges: "Find edges",
  motionBlur: "Motion blur",
  mosaic: "Mosaic",
  shapeBlur: "Shape blur",
  patternFill: "Pattern fill",
  moveSelection: "Move selection",
  paintDaubs: "Paint daubs",
  posterEdges: "Poster edges",
  glowingEdges: "Glowing edges",
  halftone: "Halftone",
  filmGrain: "Film grain",
  spatter: "Spatter",
  crosshatch: "Crosshatch",
  basRelief: "Bas relief",
  photocopy: "Photocopy",
  stainedGlass: "Stained glass",
  glass: "Glass",
  texturizer: "Texturizer",
  despeckle: "Despeckle",
  dustScratches: "Dust & scratches",
  move: "Move",
  offset: "Offset",
  lensBlur: "Lens blur",
  reduceNoise: "Reduce noise",
  smartSharpen: "Smart sharpen",
  selectiveColour: "Selective color",
  addLayer: "Add layer",
  duplicateLayer: "Duplicate layer",
  removeLayer: "Remove layer",
  reorderLayers: "Reorder layers",
  layerVisibility: "Layer visibility",
  layerOpacity: "Layer opacity",
  layerBlend: "Layer blend",
  maximum: "Maximum",
  minimum: "Minimum",
  spinBlur: "Spin blur",
  zoomBlur: "Zoom blur",
  distort: "Distort ({kind}" + ")",
  colorLookup: "Color lookup",
  average: "Average",
});

/** The Photoshop-parity layer verbs (WP5.3): their names, as the
 *  status line reports them, and their outcomes. */
/** The name the defined pattern goes by in a style. */
const STYLE_PATTERN_NAME = "Pattern";

const L = defineMessages("image.layerOps", {
  layerStyle: "Layer style",
  clearLayerStyle: "Clear layer style",
  pasteLayerStyle: "Paste layer style",
  blendingOptions: "Blending options",
  globalLight: "Global light",
  scaleEffects: "Scale effects",
  showEffects: "Show all effects",
  hideEffects: "Hide all effects",
  newTypeLayer: "New type layer",
  editType: "Edit type",
  typeAdded: "Type layer “{name}” added — type to edit it, Esc to finish.",
  typePlaceholder: "Lorem ipsum",
  notATypeLayer: "The layer is not a type layer.",
  noStoryDoor:
    "This host cannot lay out type layers (it has no render.story door).",
  newAdjustmentLayer: "New adjustment layer",
  adjustment: "Adjustment",
  newFillLayer: "New fill layer",
  fillLayer: "Fill layer",
  rasterize: "Rasterize layer",
  fillOpacity: "Fill opacity",
  blendIf: "Blend If",
  knockout: "Knockout",
  lock: "Lock layer",
  colorLabel: "Color label",
  link: "Link layers",
  unlink: "Unlink layer",
  mergeDown: "Merge down",
  mergeVisible: "Merge visible",
  stampVisible: "Stamp visible",
  flatten: "Flatten image",
  mergeGroup: "Merge group",
  viaCopy: "Layer via copy",
  viaCut: "Layer via cut",
  newComp: "New layer comp",
  updateComp: "Update layer comp",
  applyComp: "Apply layer comp",
  deleteComp: "Delete layer comp",
  renameComp: "Rename layer comp",
  align: "Align layers",
  distribute: "Distribute layers",
  move: "Move",
  adjustmentAdded:
    "Adjustment layer “{name}” added — it changes everything beneath it.",
  fillAdded: "Fill layer “{name}” added.",
  done: "{what} done.",
  noGroup: "The active layer is not in a group.",
  noPatternForFill: "No pattern defined — use Define pattern first.",
  compApplied: "Layer comp “{name}” applied.",
});

/** Each colour mode's name, as the status line says it. */
const MODE_NAME: Record<ColorModeName, string> = {
  gray: S.modeNameGray,
  rgb: S.modeNameRgb,
  cmyk: S.modeNameCmyk,
  lab: S.modeNameLab,
  indexed: S.modeNameIndexed,
  multichannel: S.modeNameMultichannel,
  duotone: S.modeNameDuotone,
};
const modeLabel = (m: ColorModeName): string => t(MODE_NAME[m]);

/** Each selection modification's outcome. */
const MODIFIED: Record<SelectionModifyOp, string> = {
  expand: S.selectionExpanded,
  contract: S.selectionContracted,
  border: S.selectionBordered,
  smooth: S.selectionSmoothed,
};

/** An error as the words a status line quotes. */
const errText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

const CURVE_STEPS = 16;

export function createImageSession(host: BundleHost): ImageSession {
  const listeners = new Set<() => void>();
  let engine: ImageEngine | null = null;
  /** The Curves eyedroppers' sampled colours (straight RGB), per image. */
  let curvePicks: Partial<Record<CurvesPick, [number, number, number]>> = {};
  /** The ends Curves ▸ Auto found, per channel (a pick takes over). */
  let curveAuto: Array<[number, number]> | null = null;
  let bootPromise: Promise<ImageEngine | null> | null = null;
  let sceneSurface: ReturnType<typeof host.contribute.sceneLayer> | null = null;
  // C-6 — the active tile-resource claim (null when nothing is claimed).
  let tileClaim: { elementId: string; dispose(): void; bump(): void } | null =
    null;
  // K-3 — the decode worker pool (null when the host wires no workers /
  // grants none → the session decodes on the main thread instead).
  let decodePool: DecodePool | null = null;
  let decodePoolPromise: Promise<DecodePool | null> | null = null;
  // The crop interaction machine for the live source (rebuilt on ingest).
  let cropMachineRef: CropMachine | null = null;
  // The selection interaction machine (rebuilt alongside the crop
  // machine; the selection itself is ENGINE state keyed to the handle).
  let selectionMachineRef: SelectionMachine | null = null;
  // Selection and masking (created below, once `api` helpers exist).
  let maskingRef: MaskingController | null = null;
  let vectorsRef: VectorController | null = null;
  let workspaceRef: WorkspaceController | null = null;
  let smartRef: SmartController | null = null;
  // The paint interaction machine (pointer sampling only — the stroke's
  // base snapshot + coverage live engine-side).
  let brushMachineRef: BrushMachine | null = null;
  // The frame the IN-FLIGHT stroke previews into, resolved once at
  // begin: per-sample geometry reads would put an async round-trip in
  // the middle of a drag.
  let strokeTarget: string | null = null;
  let strokeBox: { w: number; h: number } | null = null;
  let disposed = false;
  // The picture open belongs to the document it was opened in: what is
  // written for it goes to `home`, and it closes when another document
  // comes on screen (`leaveDocument`).
  let home: BundleHost = host;
  /** Counts the documents left: an ingest one of them began is not the
   *  next one's. */
  let left = 0;
  let engineIdle = (): Promise<void> => Promise.resolve();

  const state: ImageSessionState = {
    engine: "idle",
    engineDetail: null,
    gpu: false,
    source: null,
    typeEdit: null,
    params: freshIdentityParams(),
    histogram: null,
    compositedFrame: null,
    busy: false,
    status: t(S.initial),
    psd: null,
    selection: null,
    pattern: null,
    colors: freshColors(),
    eyedropper: { ...DEFAULT_EYEDROPPER },
    samplers: [],
    livePreview: true,
    wand: {
      tolerance: WAND_TOLERANCE_DEFAULT,
      contiguous: WAND_CONTIGUOUS_DEFAULT,
    },
    editingAdjustment: null,
    gradientKind: "linear",
    committedRev: null,
    smartNested: null,
    smartInfo: null,
    uncommitted: false,
    saveBack: null,
    sourceMetadata: null,
    exportProfile: null,
    mode: {
      bits: 8,
      color: "rgb",
      proof: { target: "off", colors: false, gamut: false },
    },
    brush: { ...DEFAULT_BRUSH_PARAMS, color: [...DEFAULT_BRUSH_PARAMS.color] },
    blendModes: [],
    strokeActive: false,
    strokeStats: null,
    layers: EMPTY_LAYER_STACK,
    history: null,
    layersNote: null,
    type: {
      text: "",
      family: "Helvetica",
      sizePx: 48,
      style: null,
      baselineShiftPx: 0,
      hScalePct: 100,
      vScalePct: 100,
      skewDeg: 0,
      underline: false,
      strikethrough: false,
      ligatures: true,
      align: "left",
      textCase: "none",
      trackingPerMille: 0,
      leadingPx: null,
    },
    ptPerPx: null,
    cloneSource: null,
    retouch: initialRetouch(),
    ml: initialMl(),
    tone: { ...DEFAULT_TONE },
    channels: null,
    brushLibrary: null,
    brushLibraryName: null,
    brushPreset: null,
    dynamics: cloneDynamics(DEFAULT_BRUSH_DYNAMICS),
    paintTools: structuredClone(DEFAULT_PAINT_TOOL_OPTIONS),
    brushPresets: defaultPresets(),
    brushPresetActive: null,
    dialog: null,
    styleClipboard: null,
    stylePresets: builtInPresets(),
    toolPresets: [],
    adjustmentPresets: [],
    gradientPresets: builtInGradients(),
    patternPresets: [],
    historyPrefs: { depth: 32, memoryMb: 256, autoSnapshot: true },
    globalLight: { angle: 120, altitude: 30 },
    layerStyle: null,
    layerFilter: NO_LAYER_FILTER,
    ppi: null,
    curvesPicker: null,
    channelCurves: null,
    curvesTarget: null,
  };
  /** The retained PSD parse handle (wasm-side), when state.psd is set. */
  let psdHandle: number | null = null;
  /** The ingested source's container, for the PNG/JPEG save-back lane
   *  ("jpeg" only when the ORIGINAL bytes were a JPEG — a re-encode
   *  never invents a lossy format). */
  let sourceFormat: SaveBackFormat | "psd" | null = null;
  /** The bytes the session opened: Export As and the save-back carry
   *  their EXIF, XMP and IPTC (and a CMYK source's profile). */
  let sourceBytes: Uint8Array | null = null;
  /** The picked CMYK output profile (`state.exportProfile` names it). */
  let exportProfileBytes: Uint8Array | null = null;
  /** Pixel edits since the last ingest (layer ops, strokes, fills,
   *  filters, crop, resize, undo/redo). The PSD exporter reads it: the
   *  byte-identical re-emit is only correct while it is 0, because the
   *  retained parse never sees an edit that lands in the layer stack. */
  let pixelEdits = 0;
  /** The chain of every adjustment layer this session created, by layer
   *  id — the panel's own parameters, so selecting the layer can show
   *  them again. (Layers opened from a PSD have no entry; their chain is
   *  read-only here.) */
  const adjustmentParams = new Map<number, AdjustParams>();
  /** The panel chain to restore when the sliders unbind from a layer. */
  let paramsBeforeBinding: AdjustParams | null = null;

  /** Edit the bound adjustment layer: write the chain, recomposite
   *  (coalesced), keep the mirror. */
  const editBoundAdjustment = () => {
    const bound = state.editingAdjustment;
    if (!bound || !engine) return false;
    // By id: a reorder or a removal moves indexes under the binding.
    const index = state.layers.layers.findIndex((l) => l.id === bound.id);
    if (index < 0) {
      state.editingAdjustment = null;
      return false;
    }
    bound.index = index;
    try {
      engine.layersSetAdjustment(index, state.params);
    } catch (err) {
      setStatus(t(S.adjustmentEditFailed, { error: errText(err) }));
      emit();
      return true;
    }
    adjustmentParams.set(bound.id, structuredClone(state.params));
    void recomposite();
    return true;
  };

  /** The ingested frame's element id (the object form the metadata and
   *  mutation doors need), or null for an import. */
  let sourceRef: ElementId | null = null;

  /** The largest PNG the bake sends over the JSON lane, where the image
   *  travels as a number array and past this the transfer itself is the
   *  problem. A host that takes mutation bytes as bytes
   *  (`document.mutateBinary@1`) has no such limit. */
  const MAX_BAKED_BYTES = 8 * 1024 * 1024;
  /** Committed revisions kept per frame once old ones can be deleted. */
  const KEEP_REVISIONS = 8;

  /** Is `src` still the picture open? Work that waited asks before it
   *  lands: what was made of a closed one goes nowhere. */
  const isOpen = (src: SourceImage): boolean =>
    state.source?.handle === src.handle;

  /** Reopen a committed frame: when the frame's image is EXACTLY what the
   *  last commit baked, restore that commit's layers; otherwise the image
   *  was changed outside this plugin and opens flat, saying so. */
  const reopenFromDocument = async (ref: ElementId, placed: Uint8Array) => {
    const src = state.source;
    if (!engine || !src) return;
    const here = home;
    const marker = await readMarker(here, ref);
    if (!marker || !isOpen(src)) return;
    // The frame HAS committed revisions whether or not their layers can be
    // restored below, so the next commit continues their numbering. Every
    // branch that opens flat used to leave this unset, and that commit
    // then rewrote r1.json, a record the document's undo can still reach.
    if (typeof marker.rev === "number") state.committedRev = marker.rev;
    if (!marker.record) return;
    const data = marker as CommittedMarker;
    const asCommitted = (await sha256Hex(placed)) === data.baked;
    if (!isOpen(src)) return;
    if (!asCommitted) {
      state.layersNote = t(S.changedOutside);
      return;
    }
    const stored = await readSession(here.parts, data.record);
    if (!isOpen(src)) return;
    if (!stored.ok) {
      state.layersNote = t(S.storedUnreadable, { reason: stored.reason });
      return;
    }
    try {
      await engine.layersImport(stored.manifest, stored.buffers);
    } catch (err) {
      state.layersNote = t(S.storedUnrestorable, { error: errText(err) });
      return;
    }
    if (!isOpen(src)) return;
    historyOps.resetAutoSnapshot();
    state.uncommitted = false;
    // A revision written through the OBJECT MODEL in a realm without a
    // GPU (object-model/image-objects.ts): smart objects whose source was
    // replaced still carry the old render, and the frame still shows the
    // previous composite. This realm has the device — finish both, and
    // leave the result to be committed like any other edit.
    const record = stored.record as {
      pending?: boolean;
      pendingRender?: number[];
    };
    let finished = false;
    if (record.pendingRender?.length) {
      const smart = readPgil(stored.manifest, stored.buffers).layers;
      for (const id of record.pendingRender) {
        const index = engine.layers().layers.findIndex((l) => l.id === id);
        const scale = smart.find((l) => l.id === id)?.smart?.scale ?? 1;
        if (index < 0) continue;
        try {
          await engine.layerRenderSmart(index, scale);
          finished = true;
        } catch (err) {
          host.log.warn(
            `image: re-rendering smart object ${id} failed: ${err}`,
          );
        }
      }
      if (finished) await engine.layersComposite();
      if (!isOpen(src)) return;
    }
    if (record.pending || (data as { pending?: boolean }).pending || finished)
      state.uncommitted = true;
    refreshLayers();
    refreshHistogram();
    bumpTiles();
    state.layersNote = t(state.uncommitted ? S.reopenedPending : S.reopened, {
      count: state.layers.layers.length,
      rev: data.rev,
    });
  };

  /** The engine handle of the defined pattern (`definePattern`). */
  let patternHandle: number | null = null;

  /** Re-read every colour sampler (cheap: at most four small windows). */
  const refreshSamplers = () => {
    if (state.samplers.length === 0) return;
    state.samplers = state.samplers.map((s) => ({
      ...s,
      colour: api.readColor(s.at, state.eyedropper.size, "all"),
    }));
  };
  const emit = () => {
    // A sampler shows what the image holds NOW: every change the session
    // reports may have moved pixels under it.
    refreshSamplers();
    for (const l of [...listeners]) l();
  };
  const setStatus = (s: string) => {
    state.status = s;
    emit();
  };

  // C-1 — the scene channel (lazy; warns once via supports()).
  const scene = () => {
    if (!host.supports("rendering.sceneLayer@1")) return null;
    if (!sceneSurface) sceneSurface = host.contribute.sceneLayer();
    return sceneSurface;
  };

  /** Boot the engine + GPU once, on first need. */
  const ensureEngine = async (): Promise<ImageEngine | null> => {
    if (engine) return engine;
    if (!bootPromise) {
      state.engine = "booting";
      emit();
      bootPromise = (async () => {
        try {
          const work = trackEngineWork(await bootEngine());
          const e = work.engine;
          const gpu = await e.initGpu();
          if (disposed) return null;
          engine = e;
          engineIdle = work.idle;
          state.engine = "ready";
          state.gpu = gpu;
          historyOps.applyHistoryPrefs(e);
          try {
            // The blend picker's options come from the kernel registry,
            // never from a list this side could let drift.
            state.blendModes = e.brushBlendModes();
          } catch (err) {
            host.log.debug("blend-mode registry read failed", err);
            state.blendModes = [];
          }
          state.engineDetail = gpu ? null : t(S.noGpuDetail);
          emit();
          return e;
        } catch (err) {
          state.engine = "unavailable";
          state.engineDetail = err instanceof Error ? err.message : String(err);
          emit();
          return null;
        }
      })();
    }
    return bootPromise;
  };

  // K-3 — boot the decode worker pool once, on first ingest. The pool is
  // an OPTIONAL accelerator: when the host wires no workers (or grants
  // none) createDecodePool returns null and decode falls back to the
  // main-thread engine — same pixels, just on-thread (the honest
  // degradation; never fake parallelism).
  const ensureDecodePool = async (): Promise<DecodePool | null> => {
    if (decodePool) return decodePool;
    if (!decodePoolPromise) {
      decodePoolPromise = createDecodePool(host).then((pool) => {
        if (disposed) {
          pool?.dispose();
          return null;
        }
        decodePool = pool;
        return pool;
      });
    }
    return decodePoolPromise;
  };

  /** Decode bytes to an engine-held handle. K-3 fast path: when the worker
   *  pool is available, the codec/PSD CPU decode runs OFF the main thread
   *  and the raw RGBA is registered into the engine here; otherwise the
   *  engine decodes on the main thread. Both yield the same handle the
   *  adjust + tile paths consume. */
  const decodeToHandle = async (bytes: Uint8Array): Promise<DecodedInfo> => {
    if (!engine) throw new Error("engine not booted");
    const pool = await ensureDecodePool();
    if (pool) {
      // The pool transfers the input buffer — copy first so the caller's
      // bytes survive (the importer may reuse them).
      const copy = bytes.slice();
      const decoded = await pool.decode(copy);
      // A 16-bit source crosses as its samples, so the document keeps the
      // depth the main-thread decode would have (image ADR 479).
      const info = decoded.samples16
        ? engine.ingestRgba16(decoded.width, decoded.height, decoded.samples16)
        : engine.ingestRgba8(decoded.width, decoded.height, decoded.rgba);
      // The worker already ran the display transform inside its own
      // `decode_image`; `ingestRgba8` takes raw pixels and so reports
      // "sRGB assumed". Restore the treatment the worker measured, or the
      // panel would understate what happened on the K-3 fast path.
      return { ...info, display: displayTreatmentOf(decoded.display) };
    }
    return engine.decode(bytes);
  };

  const releaseTiles = () => {
    if (tileClaim) {
      tileClaim.dispose();
      tileClaim = null;
    }
  };

  /** The pixels behind the live handle changed IN PLACE (a layer edit
   *  re-composites into the same handle), so the renderer's cached tiles
   *  are stale — bump the claim's revision to make it re-pull. */
  const bumpTiles = () => {
    tileClaim?.bump();
  };

  /** The source pixels changed after ingest. A staged save-back now
   *  describes pixels that no longer exist, so it goes too. */
  const markPixelsEdited = () => {
    pixelEdits += 1;
    state.saveBack = null;
    state.uncommitted = true;
  };

  /** Re-read the engine's layer stack + undo readout into state. */
  const refreshLayers = () => {
    if (!engine || !state.source) {
      state.layers = EMPTY_LAYER_STACK;
      state.history = null;
      return;
    }
    try {
      state.layers = engine.layers();
      state.history = engine.layersHistory();
      const act = state.layers.layers.find(
        (l) => l.index === state.layers.active,
      );
      state.smartInfo =
        act?.kind === "smart" ? engine.smartInfo(act.index) : null;
      historyOps.afterLayersRead();
      state.globalLight = engine.globalLight();
      const styled =
        state.dialog?.kind === "layerStyle"
          ? state.dialog.index
          : state.layers.active;
      state.layerStyle = engine.layerStyle(styled);
      state.mode = {
        ...state.mode,
        bits: engine.imageBits(state.source.handle),
        color: engine.imageMode(),
      };
    } catch (err) {
      host.log.debug("layer readout failed", err);
      state.layers = EMPTY_LAYER_STACK;
      state.history = null;
    }
    // The workspace rides the stack (undo, redo, open all move it).
    workspaceRef?.sync();
  };

  /** Fold the stack into the bound engine-held image, re-read the
   *  readouts, and put the adjusted composite back in-frame. Every layer
   *  mutation ends here so the canvas and the panel can never disagree.
   *  A one-layer stack short-circuits engine-side (no GPU, no dispatch). */
  const recomposite = (): Promise<boolean> => recompositeLatest();

  /** The fold itself. Coalesced latest-wins (`coalesce.ts`): a burst of
   *  slider steps costs at most two folds, each of the CURRENT stack. */
  const recompositeNow = async (): Promise<boolean> => {
    const src = state.source;
    if (!engine || !src) return false;
    // Smart filters an undo, a canvas op or a reopen left to run (ADR
    // 482) land first, so the fold shows them.
    if (state.gpu && engine.smartPending().length > 0) {
      await smartRef?.passPending();
      if (!isOpen(src)) return false;
    }
    try {
      await engine.layersComposite();
    } catch (err) {
      if (!isOpen(src)) return false;
      // The stack DID change even though the fold could not run (no
      // device); show the truth rather than a stale palette.
      refreshLayers();
      setStatus(t(S.compositeFailed, { error: errText(err) }));
      emit();
      return false;
    }
    if (!isOpen(src)) return false;
    bumpTiles();
    markPixelsEdited();
    refreshLayers();
    refreshHistogram();
    if (src.elementId) await api.apply();
    else emit();
    return true;
  };

  const recompositeLatest = latestWins(recompositeNow);

  /** Adopt a commit's result. When the engine handed back the SAME
   *  handle it edited in place (the layer lane) — the pixels changed but
   *  the handle did not, so freeing it would destroy the live document
   *  and the tile claim only needs a revision bump. A DIFFERENT handle
   *  is the pre-layer destructive commit: release the claim, free the
   *  old pixels, adopt the new. False when the edit's picture was closed
   *  meanwhile: its result is dropped. */
  const swapSource = (
    src: SourceImage,
    next: { handle: number; width: number; height: number },
  ): boolean => {
    if (!isOpen(src)) {
      if (next.handle !== src.handle) engine?.freeImage(next.handle);
      return false;
    }
    markPixelsEdited();
    if (next.handle === src.handle) {
      bumpTiles();
    } else {
      releaseTiles();
      engine?.freeImage(src.handle);
      src.handle = next.handle;
    }
    src.width = next.width;
    src.height = next.height;
    return true;
  };

  /** The layer-mutation sandwich: run `mutate` engine-side, then
   *  re-composite. A refusal (locked layer, last layer, unknown blend)
   *  becomes the panel's status verbatim — the engine owns the reason. */
  const layerOp = async (
    what: string,
    mutate: () => void,
  ): Promise<boolean> => {
    if (!engine || !state.source) {
      setStatus(t(S.nothingIngestedIngestAPlacedImage));
      return false;
    }
    try {
      mutate();
    } catch (err) {
      setStatus(t(S.whatFailed, { what: t(what), error: errText(err) }));
      refreshLayers();
      emit();
      return false;
    }
    return recomposite();
  };

  /** After a mask edit: the stack changed what it SHOWS, so re-read the
   *  rows and re-composite. A mask is unlike a lock in exactly this way —
   *  it changes pixels on the page without changing any layer's pixels. */
  const finishMaskEdit = async (): Promise<boolean> => {
    refreshLayers();
    return recomposite();
  };

  /** One shape for the four group-property setters: they differ only in
   *  which door they call, and duplicating the guard and the recomposite
   *  four times is how they drift apart. */
  const groupEdit = async (run: () => void): Promise<boolean> => {
    if (!engine || !state.source) return false;
    try {
      run();
    } catch (err) {
      setStatus(t(S.groupEditFailed, { error: errText(err) }));
      return false;
    }
    return finishMaskEdit();
  };

  /** `layerOp` for the async doors (the merges, a fill's render). */
  const layerOpAsync = async (
    what: string,
    mutate: () => Promise<unknown>,
  ): Promise<boolean> => {
    const src = state.source;
    if (!engine || !src) {
      setStatus(t(S.nothingIngestedIngestAPlacedImage));
      return false;
    }
    state.busy = true;
    emit();
    try {
      await mutate();
      if (!isOpen(src)) return false;
    } catch (err) {
      if (!isOpen(src)) return false;
      state.busy = false;
      setStatus(t(S.whatFailed, { what: t(what), error: errText(err) }));
      refreshLayers();
      emit();
      return false;
    }
    state.busy = false;
    const ok = await recomposite();
    if (ok) setStatus(t(L.done, { what: t(what) }));
    return ok;
  };

  /** A layer edit that changes no pixel (a lock, a label, a link, a comp
   *  record): re-read the rows, no composite. */
  const quietLayerEdit = (what: string, run: () => void): boolean => {
    if (!engine || !state.source) {
      setStatus(t(S.nothingIngestedIngestAPlacedImage));
      return false;
    }
    try {
      run();
    } catch (err) {
      setStatus(t(S.whatFailed, { what: t(what), error: errText(err) }));
      return false;
    }
    refreshLayers();
    emit();
    return true;
  };

  /** A move that may find nothing to move: the engine records no step
   *  then, and nothing is re-composited (the image is not edited). */
  const moveOp = async (what: string, run: () => void): Promise<boolean> => {
    if (!engine || !state.source) {
      setStatus(t(S.nothingIngestedIngestAPlacedImage));
      return false;
    }
    const before = engine.layersHistory()?.generation;
    try {
      run();
    } catch (err) {
      setStatus(t(S.whatFailed, { what: t(what), error: errText(err) }));
      refreshLayers();
      emit();
      return false;
    }
    if (engine.layersHistory()?.generation === before) {
      refreshLayers();
      emit();
      return true;
    }
    return recomposite();
  };

  const activeLayerName = (): string =>
    state.layers.layers[state.layers.active]?.name ?? "";

  /** A tool's refusal on a locked layer: the reason said, true. */
  const refuseLocked = (edit: LockedEdit): boolean => {
    const why = lockReason(state.layers, edit);
    if (why) setStatus(why);
    return why !== null;
  };

  const readHistory = historyReader(
    () => state,
    () => engine,
  );

  /** Undo/redo one journaled PIXEL edit. An empty label means the
   *  journal had nothing — said plainly rather than as a silent no-op,
   *  since a bounded journal CAN run out earlier than the user expects. */
  const historyStep = async (undo: boolean): Promise<boolean> => {
    const src = state.source;
    if (!engine || !src) {
      setStatus(t(S.nothingIngestedIngestAPlacedImage));
      return false;
    }
    // An in-flight stroke holds a base snapshot of the active layer;
    // undoing under it would commit into pixels that no longer exist.
    discardStroke();
    let label: string;
    try {
      label = undo ? await engine.layersUndo() : await engine.layersRedo();
    } catch (err) {
      setStatus(t(undo ? S.undoFailed : S.redoFailed, { error: errText(err) }));
      return false;
    }
    if (!isOpen(src)) return false;
    if (!label) {
      const h = state.history;
      setStatus(
        t(undo ? S.nothingToUndo : S.nothingToRedo) +
          (undo && h?.dropped
            ? ` ${t(S.droppedPermanent, { count: h.dropped })}`
            : ""),
      );
      emit();
      return false;
    }
    await followHistoryMove();
    const ok = await recomposite();
    if (ok) setStatus(t(undo ? S.undid : S.redid, { label }));
    return ok;
  };

  /** After the stack moved through its history (an undo, a redo, a
   *  snapshot restore): follow the extent and the restored selection. */
  const followHistoryMove = async (): Promise<void> => {
    if (!engine || !state.source) return;
    // Finding IMG-1: a step across a canvas operation changes the extent
    // (the engine re-sized the bound image); follow it here, as
    // `canvasOp` does, so readouts and Commit see the restored canvas.
    const src = state.source;
    const extent = engine.layersExtent();
    if (
      extent.width > 0 &&
      (extent.width !== src.width || extent.height !== src.height)
    ) {
      releaseTiles();
      src.width = extent.width;
      src.height = extent.height;
      refreshSourceReadout();
    }
    // The step may have restored a selection, a channel or a path.
    api.refreshSelection();
    maskingRef?.refresh();
  };

  /** Drop an in-flight stroke engine-side (the base pixels were never
   *  mutated, so this is a true restore). Shared by the explicit cancel
   *  and by every path that pulls the source out from under a stroke. */
  /** IMPORT an `.abr` into the preset library: every preset mapped onto
   *  the brush (`abr-preset.ts` — what cannot apply is reported), sampled
   *  tips fetched by their index. */
  const importAbrPresets = async (
    name: string,
    bytes: Uint8Array,
  ): Promise<boolean> => {
    const eng = await ensureEngine();
    if (!eng) {
      setStatus(t(BS.noEngine));
      return false;
    }
    try {
      const lib = eng.abrPresets(bytes);
      const notes = [...lib.warnings];
      let list = state.brushPresets;
      for (const info of lib.presets as readonly AbrPresetInfo[]) {
        const id = nextPresetId(list);
        const tip =
          info.sampleIndex !== undefined && info.sampleIndex !== null
            ? decodeTipBitmap(eng.abrTip(bytes, info.sampleIndex), id)
            : null;
        const m = abrToBrush(info, tip);
        notes.push(...m.unapplied.map((u) => `${info.name}: ${u}`));
        const dynamics = patchDynamics(
          cloneDynamics(DEFAULT_BRUSH_DYNAMICS),
          m.dynamics,
        );
        list = addPreset(list, {
          id,
          name: info.name,
          source: "abr",
          params: {
            size: m.params.size ?? state.brush.size,
            hardness: m.params.hardness ?? state.brush.hardness,
            spacing: m.params.spacing ?? state.brush.spacing,
            opacity: m.params.opacity ?? 1,
            flow: m.params.flow ?? 1,
          },
          dynamics,
        });
      }
      const count = list.length - state.brushPresets.length;
      state.brushPresets = list;
      setStatus(t(BS.importedAbr, { count, name }) + abrImportNotes(notes));
      return true;
    } catch (err) {
      setStatus(t(BS.importFailed, { name, error: errText(err) }));
      return false;
    }
  };

  /** EXPORT the library as an `.abr` — Photoshop's own format, carrying
   *  what it can (the session's `.json` keeps every setting). */
  const exportAbr = (
    eng: ImageEngine,
    list: readonly UserBrushPreset[],
  ): Uint8Array => {
    const keys = eng.abrExportKeys();
    return eng.abrExport(
      list.map((p) => ({
        name: p.name,
        values: packExportValues(keys, p).values,
        bitmap: p.dynamics.bitmap,
      })),
    );
  };

  /** The stroke's seed: a deterministic sequence from the session's
   *  start, so a recorded session replays its jitter too. */
  let strokeSeed = 1;
  /** Keys the engine reads that this glue cannot fill — reported once. */
  let reportedUnknownKeys = false;

  /** Freeze Brush Settings and the tool's options into the stroke the
   *  engine just opened (`brush-dynamics.ts`). Skipped for a plain brush
   *  with a computed tip, so that stroke stays the pre-engine one. */
  const configureStroke = (
    eng: ImageEngine,
    tool: StrokeTool,
    smoothingRadiusPx: number,
  ) => {
    const d = state.dynamics;
    const engineTool =
      tool === "smudge" ||
      tool === "mixer" ||
      tool === "history" ||
      tool === "art-history" ||
      tool === "background-eraser" ||
      tool === "color-replace";
    if (!engineTool && !dynamicsActive(d)) return;
    strokeSeed = (Math.imul(strokeSeed, 1103515245) + 12345) & 0xffffff;
    const tools = state.paintTools;
    const mixer = tools.mixer.loadAfter
      ? tools.mixer
      : { ...tools.mixer, load: 0 };
    const { values, unknown } = packDynamics(eng.brushDynamicsKeys(), {
      dynamics: d,
      tools: { ...tools, mixer },
      seed: strokeSeed,
      background: state.colors.bg,
      smoothingRadiusPx: d.smoothing.amount > 0 ? smoothingRadiusPx : 0,
    });
    if (unknown.length > 0 && !reportedUnknownKeys) {
      reportedUnknownKeys = true;
      host.log.warn(t(BS.unknownDynamicsKeys, { keys: unknown.join(", ") }));
    }
    eng.brushSetDynamics(values);
    if (d.bitmap) eng.brushSetTipBitmap(d.bitmap);
    if (d.dual.enabled && d.dual.bitmap) eng.brushSetDualBitmap(d.dual.bitmap);
    if (d.texture.enabled) {
      if (patternHandle !== null) eng.brushSetTextureImage(patternHandle);
      else setStatus(t(BS.textureNoPattern));
    }
    if (tool === "history" || tool === "art-history") {
      eng.brushSetHistorySource(tools.history.source);
    }
  };

  const discardStroke = () => {
    if (engine && state.strokeActive) {
      try {
        engine.brushCancel();
      } catch (err) {
        host.log.debug("stroke cancel failed", err);
      }
    }
    state.strokeActive = false;
    state.strokeStats = null;
    strokeTarget = null;
    strokeBox = null;
    brushMachineRef?.cancel();
  };

  // The selections of the frames whose image closed (kept-selections.ts),
  // each document's its own, and the store the open picture's goes to.
  const keptHere = perDocument(host, createKeptSelections);
  let keptSelections = keptHere.current;
  /** The stored revision the open frame shows (`frameRecordOf`), and
   *  whether a canvas operation changed it since. */
  let openRecord: string | null = null;
  let canvasSinceCommit = false;
  const keepSelection = () => {
    const src = state.source;
    if (!engine || !src?.elementId) return;
    keptSelections.keep(
      src.elementId,
      engine.selectionStats()
        ? {
            record: canvasSinceCommit ? UNCOMMITTED : openRecord,
            width: src.width,
            height: src.height,
            coverage: engine.selectionCoverageBytes().slice(),
          }
        : null,
    );
  };

  // A frame's image opens again: the selection it kept becomes the live
  // selection, as if it had never closed — at the image's size, or
  // resampled when the frame now holds the same image at another size
  // (`coverageAt`). Another crop of the image cannot say where it lies:
  // that one is dropped, as a crop drops a live selection.
  const restoreSelection = (kept: KeptSelection) => {
    const src = state.source;
    if (!engine || !src) return;
    try {
      engine.selectionSetCoverage(
        coverageAt(kept, src.width, src.height),
        "replace",
      );
    } catch (err) {
      host.log.debug("the kept selection was not restored", err);
      return;
    }
    state.selection = engine.selectionStats();
  };

  const freeSource = () => {
    keepSelection();
    // A stroke holds the OLD handle's base snapshot — a re-ingest under
    // one would commit into pixels that no longer exist.
    discardStroke();
    // A claim points at THIS source's handle — release it before the
    // pixels go (the renderer drops to the whole-image fallback lane).
    releaseTiles();
    // The stack composites INTO the source handle, so it goes with it
    // (the engine drops it on free_image too — this keeps the mirror).
    if (engine) engine.layersClose();
    state.layers = EMPTY_LAYER_STACK;
    state.history = null;
    state.layersNote = null;
    if (state.source && engine) engine.freeImage(state.source.handle);
    state.source = null;
    state.histogram = null;
    state.channels = null;
    cropMachineRef = null;
    selectionMachineRef = null;
    brushMachineRef = null;
    state.selection = null;
    if (psdHandle !== null && engine) engine.psdClose(psdHandle);
    psdHandle = null;
    state.psd = null;
    sourceFormat = null;
    sourceBytes = null;
    state.sourceMetadata = null;
    state.saveBack = null;
    pixelEdits = 0;
    sourceRef = null;
    state.committedRev = null;
    state.uncommitted = false;
    // What was SET ON this image goes with it, so the next image starts
    // clean. The panel's values used to survive a re-ingest: a PSD opened
    // after a photo's auto-enhance inherited its temperature, tint and
    // levels, and with them the PSD export took the flattening lane and
    // wrote one "Adjusted" layer instead of the file's own. The slider
    // binding and the chains behind it are keyed by LAYER ID, which the
    // next stack reuses; the healing source is in this image's pixels;
    // the pt-per-px scale is this image's layout.
    state.params = freshIdentityParams();
    state.editingAdjustment = null;
    paramsBeforeBinding = null;
    adjustmentParams.clear();
    state.cloneSource = null;
    state.ptPerPx = null;
    freeProxy();
    // A dialog belongs to the image it was opened on.
    dropFilterDialog();
    state.dialog = null;
    state.ppi = null;
    state.curvesPicker = null;
    state.channelCurves = null;
    curvePicks = {};
    curveAuto = null;
  };

  const NOTE_TEXT: Record<ExportNote, (typeof S)[keyof typeof S]> = {
    "webp-lossless": S.exportNoteWebpLossless,
    "cmyk-profile": S.exportNoteCmykProfile,
    "cmyk-naive": S.exportNoteCmykNaive,
    widened: S.exportNoteWidened,
    narrowed: S.exportNoteNarrowed,
    "alpha-dropped": S.exportNoteAlphaDropped,
    "gray-untagged": S.exportNoteGrayUntagged,
    "gif-palette": S.exportNoteGifPalette,
    "jxl-lossless": S.exportNoteJxlLossless,
    "no-metadata": S.exportNoteNoMetadata,
  };
  /** The engine's notes for the last export, as sentences. */
  const exportNoteText = (): string =>
    engine
      ? engine
          .exportNotes()
          .map((n) => t(NOTE_TEXT[n]))
          .join(" ")
      : "";

  /** Encode the session's (adjusted) pixels with `options`. At identity
   *  the engine reads its own image, so a 16-bit session keeps 16 bits. */
  const encodeExport = async (
    src: NonNullable<ImageSessionState["source"]>,
    options: ExportOptions,
  ): Promise<Uint8Array> => {
    if (!engine) throw new Error("engine unavailable");
    const spec = exportSpec(options);
    const source = sourceBytes ?? new Uint8Array(0);
    const profile = exportProfileBytes ?? new Uint8Array(0);
    if (isIdentity(state.params))
      return engine.exportImageHandle(src.handle, spec, source, profile);
    const rgba = await engine.adjust(src.handle, state.params);
    return engine.exportImage(
      rgba,
      src.width,
      src.height,
      spec,
      source,
      profile,
    );
  };

  /** The save-back's options: the format at its default quality, the
   *  source's metadata kept, sRGB embedded, the image's resolution. */
  const saveBackOptions = (format: RasterFormat): ExportOptions => ({
    format,
    quality: 90,
    ppi: state.ppi,
    keepMetadata: true,
    embedProfile: true,
    mode: "rgb",
    bits: 8,
    compression: "lzw",
    intent: "relativeColorimetric",
  });

  /** Strip the extension off a display name (a link URI or file name) so
   *  the save-back can stamp its own. */
  const baseName = (name: string): string => {
    const leaf = name.split(/[\\/]/).pop() || "image";
    const dot = leaf.lastIndexOf(".");
    return dot > 0 ? leaf.slice(0, dot) : leaf;
  };

  /** Open the PSD structural session for an imported PSD (the mutatable
   *  tier's editor reach). Failure is honest-null — the raster lane
   *  (composite decode) is unaffected. */
  const openPsdSession = (name: string, bytes: Uint8Array): void => {
    if (!engine || !isPsd(bytes)) return;
    try {
      psdHandle = engine.psdOpen(bytes);
      state.psd = { name, layers: engine.psdLayers(psdHandle) };
    } catch {
      psdHandle = null;
      state.psd = null;
    }
  };

  /** Open the layer stack from the retained PSD parse — the file's own
   *  layer tree instead of its merged composite.
   *
   *  The engine DECLINES for every PSD whose structure the layer model
   *  does not reproduce, and for smart objects whose stored render the
   *  file's composite does not vouch for. That refusal is not a failure: it is the correct answer,
   *  because a layered open replaces Photoshop's OWN composite with
   *  ours. Either way `state.layersNote` says what happened, so the
   *  flatten is never silent. */
  const openLayersFromPsd = async (): Promise<void> => {
    state.layersNote = null;
    if (!engine || !state.source || psdHandle === null) return;
    try {
      const n = await engine.layersOpenFromPsd(state.source.handle, psdHandle);
      // The document's paths come with it (ADR 476).
      vectorsRef?.importPsdPaths(psdHandle);
      historyOps.resetAutoSnapshot();
      // Our composite of the layer tree, not the file's merged one.
      await engine.layersComposite();
      state.layersNote = t(S.psdLayersOpened, { count: n });
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      state.layersNote = t(S.psdLayersDeclined, { why });
    }
  };

  const refreshPsdLayers = (): void => {
    if (psdHandle === null || !engine || !state.psd) return;
    try {
      state.psd = { ...state.psd, layers: engine.psdLayers(psdHandle) };
    } catch {
      // A failed refresh leaves the last-known list; edits still saved.
    }
  };

  /** Recompute the histogram + the CHANNELS readout + (re)build the crop
   *  machine for the live engine-held source. Called after a decode/
   *  ingest and after a crop commit (both change the source pixels).
   *  Both readouts come from the SAME buffer in ONE pass
   *  (`image_readout`), which is why the Channels panel's means can never
   *  disagree with the histogram it sits under. A read failure is non-fatal (the panel
   *  just shows no readout). */
  const refreshHistogram = () => {
    if (!engine || !state.source) return;
    // One pass for both readouts where the engine has it.
    if (typeof engine.readout === "function") {
      try {
        const r = engine.readout(state.source.handle);
        state.histogram = r.histogram;
        state.channels = r.channels;
        return;
      } catch (err) {
        host.log.debug("readout failed", err);
      }
    }
    try {
      state.histogram = engine.histogram(state.source.handle);
    } catch (err) {
      host.log.debug("histogram read failed", err);
      state.histogram = null;
    }
    try {
      state.channels = engine.channelStats(state.source.handle);
    } catch (err) {
      host.log.debug("channel stats read failed", err);
      state.channels = null;
    }
  };

  /** A whole-canvas operation changed the bound image's extent IN PLACE
   *  (same handle, layers kept): follow it. False when that image was
   *  closed meanwhile. */
  const adoptCanvasExtent = (
    src: SourceImage,
    wh: { width: number; height: number },
  ): boolean => {
    if (!isOpen(src)) return false;
    // Same handle, new extent: the tile claim and every readout
    // addressed the old one.
    releaseTiles();
    // A new source record, not the old one changed in place: a panel
    // render memoised on `state.source` (the React Compiler's cache)
    // sees the new extent only through a new reference.
    state.source = { ...src, width: wh.width, height: wh.height };
    markPixelsEdited();
    refreshSourceReadout();
    return true;
  };

  const refreshSourceReadout = () => {
    if (!engine || !state.source) return;
    refreshHistogram();
    // THE LAYER GRAPH — bind a stack to the LIVE handle so painting
    // always lands in a layer. Re-opening on the same handle keeps the
    // stack (and its undo history); crop / resize / straighten run over
    // the stack on the same handle (`adoptCanvasExtent`), so they keep
    // it too. Only a new ingest opens a fresh one.
    try {
      engine.layersOpen(state.source.handle);
    } catch (err) {
      host.log.debug("layer stack open failed", err);
    }
    refreshLayers();
    cropMachineRef = createCropMachine(
      engine,
      state.source.width,
      state.source.height,
    );
    // Bind the engine selection to the LIVE handle (a new extent drops
    // it engine-side — honest: a selection is meaningless across
    // resolutions, and a crop deselects anyway) and rebuild the machine
    // + readout.
    try {
      engine.selectionBind(state.source.handle);
    } catch (err) {
      host.log.debug("selection bind failed", err);
    }
    // The third argument is what makes Quick Selection more than an
    // inert tool: no engine door reports which handle a selection is
    // bound to, so the grower needs the source handed to it or it has
    // no pixels to read and honestly does nothing.
    selectionMachineRef = createSelectionMachine(
      engine,
      () => api.refreshSelection(),
      () =>
        state.source
          ? {
              handle: state.source.handle,
              width: state.source.width,
              height: state.source.height,
            }
          : null,
      {},
      () => state.wand,
    );
    state.selection = engine.selectionStats();
    maskingRef?.refresh();
    // The paint machine is pure pointer bookkeeping, but it is rebuilt
    // with the source so a stale sample queue can never leak across a
    // crop / resize / fill / paint handle swap.
    brushMachineRef = createBrushMachine();
  };

  /** The frame's content box in page pt (falls back to the image's own
   *  extent when the geometry read misses — an honest 1:1 rather than a
   *  throw). */
  const frameBox = async (
    target: string,
  ): Promise<{ w: number; h: number }> => {
    const src = state.source;
    const fallback = { w: src?.width ?? 1, h: src?.height ?? 1 };
    try {
      const geom = await host.document.elementGeometry([
        host.selection.get().find((i) => elementIdOf(i) === target) ??
          ({ kind: "rectangle", id: target } as never),
      ]);
      const bounds = geom[0]?.bounds;
      if (!bounds) return fallback;
      const [top, left, bottom, right] = bounds;
      return { w: Math.max(right - left, 1), h: Math.max(bottom - top, 1) };
    } catch (err) {
      host.log.debug("frame geometry read failed", err);
      return fallback;
    }
  };

  /** Submit one whole-image RGBA8 payload as the C-1 Stage-A image scene
   *  item, aspect-fit + centered in the frame's content box (the layer is
   *  clipped + transformed by core; §8.5 — the plugin never compensates).
   *  The ONE composite path: the committed Apply and the live stroke
   *  preview both land here, so they cannot lay pixels out differently. */
  /** What the frame's scene image last was, when it went through the
   *  image door — a brush sample may then patch only its tiles. */
  let submitted: { target: string; width: number; height: number } | null =
    null;

  /** Patch the rectangle a brush sample changed instead of resending the
   *  image. False when the last submission does not allow it (the caller
   *  then resends the whole image). */
  const submitDirty = async (
    target: string,
    rgba: Uint8Array,
    width: number,
    height: number,
  ) => {
    const surface = scene();
    const rect = engine?.brushDirtyRect();
    if (
      !surface ||
      // A display view re-derives the whole frame from the stroke.
      engine?.viewActive() ||
      !rect ||
      !submitted ||
      submitted.target !== target ||
      submitted.width !== width ||
      submitted.height !== height
    ) {
      return false;
    }
    const tile = new Uint8Array(rect.w * rect.h * 4);
    for (let row = 0; row < rect.h; row++) {
      const from = ((rect.y + row) * width + rect.x) * 4;
      tile.set(rgba.subarray(from, from + rect.w * 4), row * rect.w * 4);
    }
    await surface.submitImageTiles(
      target,
      [{ x: rect.x, y: rect.y, width: rect.w, height: rect.h, rgba: tile }],
      { transfer: true },
    );
    return true;
  };

  const submitLayer = async (
    target: string,
    rgba: Uint8Array,
    width: number,
    height: number,
    box: { w: number; h: number },
    // The size the image is LAID OUT at, when the pixels are a smaller
    // preview proxy of it. The layout (and `ptPerPx`) always follows the
    // full-resolution image, so a proxy lands exactly where the final
    // pixels will.
    layoutWidth = width,
    layoutHeight = height,
  ): Promise<boolean> => {
    const surface = scene();
    if (!surface) return false;
    // The display VIEW (a channel as grey, Quick Mask's overlay, a matte
    // preview) transforms what the frame shows, never the document.
    if (engine?.viewActive()) {
      try {
        rgba = engine.viewApply(rgba, width, height);
      } catch (err) {
        host.log.debug("display view failed", err);
      }
    }
    const scale = Math.min(box.w / layoutWidth, box.h / layoutHeight);
    // The SAME number the layout uses — see `state.ptPerPx`. Recorded
    // here so a panel converting image px to points cannot disagree
    // with what was drawn.
    state.ptPerPx = scale;
    const w = layoutWidth * scale;
    const h = layoutHeight * scale;
    // The image crosses as bytes, and the frame's pages alone repaint
    // (the SDK takes the JSON lane itself where a host has no binary one).
    // Shown from here on: a switch meanwhile takes it out of its document.
    const before = state.compositedFrame;
    const began = left;
    state.compositedFrame = target;
    try {
      await surface.submitImage(target, {
        rgba,
        width,
        height,
        dest: [(box.w - w) / 2, (box.h - h) / 2, w, h],
      });
    } catch (err) {
      if (began === left) state.compositedFrame = before;
      throw err;
    }
    if (began !== left) return false;
    submitted = { target, width, height };
    return true;
  };

  // ── LIVE PREVIEW ────────────────────────────────────────────────────
  //
  // A slider change re-runs the adjustment chain on a PROXY — the source
  // resampled (Lanczos) to about what the frame shows — and puts it in
  // the frame at once; the full-resolution result follows when the
  // sliders rest. Before this, nothing moved on the page until Apply.
  // Latest-wins (`coalesce.ts`): a drag costs at most one preview in
  // flight and one trailing preview of the final values.

  /** The resampled source the preview runs on, or null. Rebuilt when the
   *  source pixels or the wanted size change. */
  let proxy: {
    handle: number;
    width: number;
    height: number;
    key: string;
  } | null = null;

  const freeProxy = () => {
    if (proxy && engine) engine.freeImage(proxy.handle);
    proxy = null;
  };

  /** Proxy size: the frame box at 2 px per pt (a HiDPI screen at 100 %),
   *  never larger than the source. */
  const proxySize = (box: { w: number; h: number }, src: SourceImage) => {
    const fit = Math.min(1, (2 * box.w) / src.width, (2 * box.h) / src.height);
    return {
      w: Math.max(1, Math.round(src.width * fit)),
      h: Math.max(1, Math.round(src.height * fit)),
    };
  };

  /** Full resolution after the sliders rest this long (ms). */
  const PREVIEW_SETTLE_MS = 400;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  const previewNow = async (): Promise<boolean> => {
    const src = state.source;
    const target = src?.elementId;
    if (!src || !engine || !target || !state.gpu || !scene()) return false;
    const box = await frameBox(target);
    if (!isOpen(src)) return false;
    const { w, h } = proxySize(box, src);
    // A selection is bound at SOURCE resolution, so a masked chain cannot
    // run on the proxy; and a proxy as large as the source is the source.
    const direct = !!state.selection || (w === src.width && h === src.height);
    try {
      let handle = src.handle;
      let pw = src.width;
      let ph = src.height;
      if (!direct) {
        const key = `${src.handle}:${pixelEdits}:${w}x${h}`;
        if (proxy?.key !== key) {
          freeProxy();
          const r = await engine.resize(src.handle, w, h, "lanczos3");
          if (!isOpen(src)) {
            engine.freeImage(r.handle);
            return false;
          }
          proxy = { handle: r.handle, width: r.width, height: r.height, key };
        }
        ({ handle, width: pw, height: ph } = proxy!);
      }
      const rgba = await engine.adjust(handle, state.params);
      if (!isOpen(src)) return false;
      await submitLayer(target, rgba, pw, ph, box, src.width, src.height);
      return true;
    } catch (err) {
      host.log.debug("live preview failed", err);
      return false;
    }
  };
  const previewLatest = latestWins(previewNow);

  /** Called by every parameter setter. */
  let lastPreview: Promise<boolean> = Promise.resolve(false);
  const schedulePreview = () => {
    if (editBoundAdjustment()) return;
    if (!state.livePreview || !state.source?.elementId || !state.gpu) return;
    lastPreview = previewLatest();
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      // After the last preview has landed, so the proxy can never be the
      // image left in the frame. (A change during the full-resolution
      // pass schedules another settle, which re-runs it.)
      void lastPreview.then(() => api.apply());
    }, PREVIEW_SETTLE_MS);
  };

  const clearLayer = async () => {
    const frame = state.compositedFrame;
    if (!frame) return;
    state.compositedFrame = null;
    await scene()?.clear(frame);
    emit();
  };

  /**
   * The `x-paged:media.paged.image` marker that makes a frame
   * double-click-enterable (ADR-023 / K-13). Version 1; `data`
   * deliberately carries NO state — the marker says who owns the
   * frame's pixels and nothing else, so it can never disagree with the
   * engine about them.
   *
   * Takes the real `ElementId`, not the string id the session stores:
   * `ElementId` is a discriminated union over element KIND, so a bare
   * id cannot reconstruct one, and inventing a kind here would be a
   * guess the document would have to live with.
   */
  const stampOwnership = async (id: ElementId): Promise<void> => {
    try {
      // Already marked — do NOT write. A no-op write is still a
      // MUTATION, so re-selecting the same frame would push an undo
      // step for something the user never did.
      const { document } = home;
      if (await document.getMetadata(id)) return;
      await document.setMetadata(id, { v: 1, data: { owns: "pixels" } });
    } catch (err) {
      host.log.debug("ownership marker not written", err);
    }
  };

  const decodeInto = async (
    name: string,
    bytes: Uint8Array,
    origin: "selection" | "import",
    elementId: string | null,
    /** The frame's element (its kind included), to read its marker. */
    ref?: ElementId,
  ): Promise<boolean> => {
    if (!engine) return false;
    const here = hostHere(host);
    const began = left;
    try {
      // K-3 — off-main-thread decode when the worker pool is available;
      // honest main-thread fallback otherwise.
      const info = await decodeToHandle(bytes);
      // Open contents go with their picture: the engine keeps the parent
      // aside, and must not put it in the next one's place.
      if (state.smartNested !== null && !(await smart.closeAll(false)))
        smart.forget();
      await engineIdle();
      if (began !== left) {
        engine.freeImage(info.handle);
        return false;
      }
      freeSource();
      home = here;
      keptSelections = keptHere.current;
      const src: SourceImage = (state.source = {
        name,
        width: info.width,
        height: info.height,
        handle: info.handle,
        origin,
        elementId,
        display: info.display,
        depthReduced: info.depthReduced,
      });
      // The open frame's selection is its live one now: the one it kept
      // when it closed is set again once the image is bound (below).
      openRecord = null;
      canvasSinceCommit = false;
      const keptAll = elementId ? keptSelections.take(elementId) : [];
      sourceFormat = sniffFormat(bytes);
      sourceBytes = bytes;
      try {
        state.sourceMetadata = engine.imageMetadata(bytes);
      } catch (err) {
        host.log.debug("metadata read failed", err);
        state.sourceMetadata = null;
      }
      state.saveBack = null;
      // Metadata only: Image Size shows it and the exporters write it.
      try {
        state.ppi = engine.readPpi(bytes);
      } catch (err) {
        host.log.debug("resolution read failed", err);
        state.ppi = null;
      }
      // The PSD structural session rides EVERY PSD ingest (the K-2
      // import AND the C-5 selection lane) — it is what the PSD
      // save-back writes into.
      openPsdSession(name, bytes);
      // A PSD carries a LAYER TREE; open the stack from it rather than
      // from the flattened composite when — and only when — the layer
      // model reproduces it faithfully. The engine refuses (with its
      // reason) otherwise and we keep the flatten, saying so.
      await openLayersFromPsd();
      if (!isOpen(src)) return false;
      // Compute the levels/curves histogram, bind the stack + selection,
      // and build the crop machine.
      refreshSourceReadout();
      // The file's ruler guides (resource 1032) are where the image's
      // workspace starts — not an undo step (image ADR 475).
      if (psdHandle !== null && engine) {
        try {
          engine.adoptPsdGuides(psdHandle);
          refreshLayers();
        } catch (err) {
          host.log.debug("PSD guides not adopted", err);
        }
      }
      // The selection kept for the revision the frame shows now; one kept
      // for another revision lay over pixels that have moved since.
      const record =
        ref && (await frameRecordOf(home, ref, bytes).catch(() => null));
      if (!isOpen(src)) return false;
      openRecord = record ?? null;
      const kept = keptOn(keptAll, openRecord);
      if (kept) restoreSelection(kept);
      setStatus(
        t(decodePool ? S.decodedOffThread : S.decoded, {
          name,
          width: info.width,
          height: info.height,
        }) + (state.layersNote ? ` ${state.layersNote}` : ""),
      );
      return true;
    } catch (err) {
      if (began !== left) return false;
      // The engine's honest unsupported/decode message (16-bit, CMYK, …).
      setStatus(t(S.decodeFailed, { error: errText(err) }));
      return false;
    }
  };

  // Clear-on-deselect (the M4 contract): when the composited frame
  // leaves the selection, the in-frame layer clears — the preview is
  // session-scoped, the document untouched.
  const selectionSub = host.selection.onDidChange((ids) => {
    if (!state.compositedFrame) return;
    const still = ids.some((id) => elementIdOf(id) === state.compositedFrame);
    if (!still) {
      // Edits the document has not been given yet go into it first: a
      // deselect must not be the moment work quietly stops existing.
      const src = state.source;
      if (state.uncommitted && sourceRef && src) {
        void api.commitToDocument().then(() => {
          if (isOpen(src)) return clearLayer();
        });
        return;
      }
      void clearLayer();
      setStatus(t(S.frameDeselectedInFramePreviewCleared));
    }
  });

  // ── FILTER DIALOG (WP5.2) ───────────────────────────────────────────
  //
  // The dialog previews by APPLYING: the filter lands in the active layer
  // through `applyEffect` — the selection mask, the active layer and the
  // journal exactly as a direct apply — as the newest undo step, and a
  // change of values undoes that step and applies again. OK keeps the
  // step (one undo step, whatever was previewed); Cancel undoes it; the
  // before/after toggle undoes it and re-applies. While a slider moves,
  // the frame shows the filter on a RESAMPLED PROXY of the image (the
  // adjustment sliders' path: about what the frame shows, px lengths
  // scaled with it), and the full-resolution pass follows when the
  // values rest. The proxy needs the composite to BE the active layer
  // and no selection (a selection is bound at source resolution), so it
  // runs on a one-layer image without a selection; otherwise every
  // change previews at full resolution, latest-wins.

  /** The last values each filter's dialog was closed with. */
  const lastFilterValues = new Map<FilterId, Record<string, FilterValue>>();
  /** The files the open dialog's `image` parameters decoded (owned:
   *  freed with the dialog). */
  const filterFiles = new Map<string, number>();
  const freeFilterFiles = () => {
    for (const h of filterFiles.values()) engine?.freeImage(h);
    filterFiles.clear();
  };
  /** What a filter's run needs beyond its values (filters-schema.ts). */
  const filterCtx = (
    width: number,
    height: number,
    values: Readonly<Record<string, FilterValue>>,
  ): FilterContext => ({
    width,
    height,
    fg: [state.colors.fg[0], state.colors.fg[1], state.colors.fg[2]],
    bg: [state.colors.bg[0], state.colors.bg[1], state.colors.bg[2]],
    resource: (key) =>
      values[key] === 1
        ? (filterFiles.get(key) ?? null)
        : (state.source?.handle ?? null),
  });
  /** The image the dialog's proxy preview runs on (taken at open). */
  let filterProxy: {
    handle: number;
    width: number;
    height: number;
    factor: number;
  } | null = null;
  /** The values the applied preview step was run with. */
  let appliedKey: string | null = null;
  let filterSettle: ReturnType<typeof setTimeout> | null = null;
  let lastFilterPass: Promise<boolean> = Promise.resolve(true);

  const openFilter = (): FilterDialogState | null =>
    state.dialog?.kind === "filter" ? state.dialog.filter : null;

  const freeFilterProxy = () => {
    if (filterProxy && engine) engine.freeImage(filterProxy.handle);
    filterProxy = null;
  };

  /** Forget the dialog without touching the image (the image itself is
   *  going away, or the caller already restored it). */
  const dropFilterDialog = () => {
    const d = openFilter();
    if (d) d.applied = false;
    if (filterSettle) clearTimeout(filterSettle);
    filterSettle = null;
    freeFilterProxy();
    freeFilterFiles();
    blurDrag = null;
    warpDrag = null;
    warpBrushAt = null;
    drawBlurGallery(null);
    appliedKey = null;
    splitBefore = null;
    splitAfter = null;
    splitLayer?.clear();
  };

  // ── the Blur Gallery's geometry on the canvas ───────────────────────
  let blurDrag: BlurDrag | null = null;
  let blurLayer: ReturnType<typeof host.overlay.layer> | null = null;
  /** Draw (or clear) the open Blur Gallery's pins over the image. */
  const drawBlurGallery = (d: FilterDialogState | null) => {
    const src = state.source;
    drawWarpCanvas(d);
    if (!d || d.id !== "blurGallery" || !src?.elementId) {
      blurLayer?.clear();
      return;
    }
    void resolveFrameFit(host, src, "blur gallery").then((fit) => {
      if (openFilter() !== d) return;
      blurLayer ??= host.overlay.layer("blur-gallery");
      if (!fit) blurLayer.clear();
      else
        blurLayer.set(blurGalleryShapes(d.values, src.width, src.height, fit));
    });
  };

  // ── the pixel warps' geometry on the canvas (WP5.6) ───────────────
  let warpDrag: WarpDrag | null = null;
  let warpBrushAt: [number, number] | null = null;
  let warpLayer: ReturnType<typeof host.overlay.layer> | null = null;
  /** What the warp canvas reads from the engine for the open dialog. */
  const warpEnv = (d: FilterDialogState): WarpCanvasEnv | null => {
    const src = state.source;
    const eng = engine;
    if (!src || !eng) return null;
    const ctx = filterCtx(src.width, src.height, d.values);
    const opts = puppetOptions(d.values);
    const pins = () => puppetPins(d.values, src.width, src.height);
    return {
      width: src.width,
      height: src.height,
      mesh: () => {
        try {
          return warpMesh(eng, d.values, ctx);
        } catch {
          return [];
        }
      },
      edges: () => {
        try {
          return eng.puppetMeshEdges(src.handle, pins(), opts);
        } catch {
          return [];
        }
      },
      restPoint: (at) => {
        try {
          return eng.puppetRestPoint(src.handle, pins(), opts, at);
        } catch {
          return at;
        }
      },
      brushAt: warpBrushAt,
    };
  };
  /** Draw (or clear) the open warp dialog's geometry over the image. */
  const drawWarpCanvas = (d: FilterDialogState | null) => {
    const src = state.source;
    if (!d || !CANVAS_WARPS.has(d.id) || !src?.elementId) {
      warpLayer?.clear();
      return;
    }
    void resolveFrameFit(host, src, "warp").then((fit) => {
      if (openFilter() !== d) return;
      warpLayer ??= host.overlay.layer("warp");
      const env = warpEnv(d);
      if (!fit || !env) warpLayer.clear();
      else warpLayer.set(warpCanvasShapes(d.id, d.values, env, fit));
    });
  };

  /** Take the preview step back off the image (it is the newest step:
   *  the dialog is modal over the image's edits). */
  const unapplyFilter = async (d: FilterDialogState): Promise<void> => {
    if (!d.applied) return;
    d.applied = false;
    appliedKey = null;
    await historyStep(true);
  };

  /** The FULL-RESOLUTION preview: the filter at the dialog's values in
   *  the image, or off it when preview is off or "before" is showing. */
  const filterPassNow = async (): Promise<boolean> => {
    const d = openFilter();
    if (!d || !engine || !state.source) return false;
    const key = JSON.stringify(d.values);
    const wanted = d.preview && !d.before;
    if (d.applied && (!wanted || appliedKey !== key)) await unapplyFilter(d);
    if (!wanted) setQuality(d, null);
    if (!wanted || d.applied) {
      if (wanted && d.split !== null) await renderSplit();
      return true;
    }
    // Image ADR 487 — the full-resolution pass says it is running.
    setQuality(d, "rendering");
    const def = filterDef(d.id);
    const values = { ...d.values };
    const eng = engine;
    const ctx = filterCtx(state.source.width, state.source.height, values);
    const ok =
      smart.isSmart() && !def.transform
        ? await smart.addFilter(state.layers.active, d.id, values)
        : await api.applyEffect(def.label, (h) => def.run(eng, h, values, ctx));
    // The dialog may have closed (or moved on) while the pass ran.
    if (openFilter() !== d) {
      if (ok) await historyStep(true);
      return false;
    }
    d.applied = ok;
    appliedKey = ok ? key : null;
    d.quality = ok ? "full" : null;
    state.dialog = { kind: "filter", filter: d };
    emit();
    if (ok && d.split !== null) await renderSplit();
    return ok;
  };
  const filterPassLatest = latestWins(filterPassNow);

  /** The PROXY preview: the filter on the dialog's resampled copy, put in
   *  the frame; the image itself is not touched. False when this image
   *  cannot be previewed that way (the full pass is then the preview). */
  const filterProxyNow = async (): Promise<boolean> => {
    const d = openFilter();
    const src = state.source;
    const target = src?.elementId;
    if (!d || !src || !engine || !target || !state.gpu || !scene())
      return false;
    if (!filterProxy) return false;
    const def = filterDef(d.id);
    const values = scaledForProxy(def, d.values, filterProxy.factor);
    try {
      const out = await def.run(
        engine,
        filterProxy.handle,
        values,
        filterCtx(filterProxy.width, filterProxy.height, d.values),
      );
      let rgba: Uint8Array;
      try {
        rgba = await engine.adjust(out.handle, state.params);
      } finally {
        if (out.handle !== filterProxy?.handle) engine.freeImage(out.handle);
      }
      const box = await frameBox(target);
      if (openFilter() !== d || !filterProxy) return false;
      // Image ADR 487 — with the split on, the frame shows the image as
      // it was left of the line and the draft right of it.
      splitAfter = {
        rgba,
        width: filterProxy.width,
        height: filterProxy.height,
      };
      const shown =
        d.split !== null
          ? await splitComposite(d.split, filterProxy.width, filterProxy.height)
          : null;
      await submitLayer(
        target,
        shown ?? rgba,
        filterProxy.width,
        filterProxy.height,
        box,
        src.width,
        src.height,
      );
      if (shown) await drawSplit(d);
      setQuality(d, "draft");
      return true;
    } catch (err) {
      host.log.debug("filter proxy preview failed", err);
      return false;
    }
  };
  const filterProxyLatest = latestWins(filterProxyNow);

  // ── the before/after SPLIT (image ADR 487) ──────────────────────────
  //
  // Both halves are what the frame shows — the display adjustments
  // applied — at the preview's resolution (the reduced copy's size, about
  // what the frame shows): `splitBefore` is the image without the filter,
  // taken once; `splitAfter` the newest preview with it (the draft, then
  // the full pass read back). The composite goes to the frame like any
  // preview and is never the document; the line is an overlay layer.
  let splitBefore: { rgba: Uint8Array; width: number; height: number } | null =
    null;
  let splitAfter: { rgba: Uint8Array; width: number; height: number } | null =
    null;
  let splitLayer: ReturnType<typeof host.overlay.layer> | null = null;

  /** Say what the frame shows of the filter (draft / rendering / full). */
  const setQuality = (
    d: FilterDialogState,
    quality: FilterDialogState["quality"],
  ) => {
    if (d.quality === quality) return;
    d.quality = quality;
    if (openFilter() === d) {
      state.dialog = { kind: "filter", filter: d };
      emit();
    }
  };

  /** What the frame shows of `handle` at `width` × `height`. */
  const displayPixels = async (
    handle: number,
    srcW: number,
    srcH: number,
    width: number,
    height: number,
  ): Promise<Uint8Array> => {
    const eng = engine!;
    if (width === srcW && height === srcH)
      return eng.adjust(handle, state.params);
    const r = await eng.resize(handle, width, height, "lanczos3");
    try {
      return await eng.adjust(r.handle, state.params);
    } finally {
      eng.freeImage(r.handle);
    }
  };

  /** The split composite at `width` × `height`, or null when a half is
   *  missing (it is then taken first where it can be). */
  const splitComposite = async (
    split: number,
    width: number,
    height: number,
  ): Promise<Uint8Array | null> => {
    const src = state.source;
    if (!src || !engine) return null;
    if (
      !splitBefore ||
      splitBefore.width !== width ||
      splitBefore.height !== height
    ) {
      // The reduced copy taken at open IS the image without the filter;
      // without one the image itself is, while no preview step is in it.
      const d = openFilter();
      if (filterProxy && filterProxy.width === width) {
        splitBefore = {
          rgba: await engine.adjust(filterProxy.handle, state.params),
          width,
          height,
        };
      } else if (d && !d.applied) {
        splitBefore = {
          rgba: await displayPixels(
            src.handle,
            src.width,
            src.height,
            width,
            height,
          ),
          width,
          height,
        };
      } else return null;
    }
    if (
      !splitAfter ||
      splitAfter.width !== width ||
      splitAfter.height !== height
    )
      return null;
    return composeSplit(
      splitBefore.rgba,
      splitAfter.rgba,
      width,
      height,
      split,
    );
  };

  /** Draw (or clear) the split line over the frame. */
  const drawSplit = async (d: FilterDialogState | null) => {
    const src = state.source;
    if (!d || d.split === null || !src?.elementId) {
      splitLayer?.clear();
      return;
    }
    const fit = await resolveFrameFit(host, src, "split");
    if (openFilter() !== d) return;
    splitLayer ??= host.overlay.layer("filter-split");
    if (!fit) splitLayer.clear();
    else
      splitLayer.set(
        splitShapes(fit, src.width, src.height, d.split, {
          before: t(FILTER_SPLIT.before),
          after: t(FILTER_SPLIT.after),
        }) as never,
      );
  };

  /** Show the split from the image as it is now: after the full pass
   *  (the filter is IN the image), read the result back at the preview's
   *  size and put the composite in the frame. */
  const renderSplit = async (): Promise<void> => {
    const d = openFilter();
    const src = state.source;
    const target = src?.elementId;
    if (!d || d.split === null || !src || !engine || !target || !scene())
      return;
    const box = await frameBox(target);
    if (openFilter() !== d) return;
    const { w, h } = proxySize(box, src);
    if (d.applied) {
      splitAfter = {
        rgba: await displayPixels(src.handle, src.width, src.height, w, h),
        width: w,
        height: h,
      };
    }
    const shown = await splitComposite(d.split, w, h);
    if (!shown || openFilter() !== d) return;
    await submitLayer(target, shown, w, h, box, src.width, src.height);
    await drawSplit(d);
  };

  /** After a value change: the proxy at once (where it can), the full
   *  pass when the values have rested. */
  const scheduleFilterPreview = () => {
    const d = openFilter();
    if (!d) return;
    if (filterSettle) clearTimeout(filterSettle);
    filterSettle = null;
    if (!d.preview || d.before) {
      lastFilterPass = filterPassLatest();
      return;
    }
    if (!filterProxy) {
      lastFilterPass = filterPassLatest();
      return;
    }
    void filterProxyLatest();
    filterSettle = setTimeout(() => {
      filterSettle = null;
      lastFilterPass = filterPassLatest();
    }, PREVIEW_SETTLE_MS);
  };

  /** The proxy the dialog previews on, when this image allows one. */
  const takeFilterProxy = async (): Promise<void> => {
    freeFilterProxy();
    const src = state.source;
    const target = src?.elementId;
    if (!src || !engine || !target || !state.gpu || !scene()) return;
    if (state.selection || state.layers.layers.length !== 1) return;
    try {
      const box = await frameBox(target);
      const { w, h } = proxySize(box, src);
      if (w >= src.width && h >= src.height) return;
      const r = await engine.resize(src.handle, w, h, "lanczos3");
      if (!isOpen(src)) return engine.freeImage(r.handle);
      filterProxy = {
        handle: r.handle,
        width: r.width,
        height: r.height,
        factor: r.width / src.width,
      };
    } catch (err) {
      host.log.debug("filter proxy failed", err);
      filterProxy = null;
    }
  };

  /** Close the filter dialog, putting the image back as it was. */
  const cancelFilter = async (): Promise<boolean> => {
    const d = openFilter();
    const src = state.source;
    if (!d || !src) return false;
    if (filterSettle) clearTimeout(filterSettle);
    filterSettle = null;
    await lastFilterPass.catch(() => false);
    lastFilterValues.set(d.id, { ...d.values });
    if (!isOpen(src)) return true;
    // Closed first, so a pass still in flight sees it gone (unless
    // another dialog has already taken its place).
    if (openFilter() === d) state.dialog = null;
    await unapplyFilter(d);
    if (!isOpen(src)) return true;
    dropFilterDialog();
    // The frame may still show the proxy: put the image back in it.
    if (src.elementId) await api.apply();
    setStatus(t(S.filterCancelled, { label: t(filterDef(d.id).label) }));
    return true;
  };

  // ── CURVES TOOLS (I-55) ─────────────────────────────────────────────

  /** Build the per-channel curves from the picks (and Auto's ends):
   *  black → 0, grey → its own luminance (so the three channels meet
   *  there: neutral), white → 1. */
  const channelCurvesFromPicks = (): ChannelCurves => {
    const out = {} as ChannelCurves;
    (["r", "g", "b"] as const).forEach((ch, i) => {
      const b = curvePicks.black?.[i] ?? curveAuto?.[i]?.[0] ?? 0;
      const w = curvePicks.white?.[i] ?? curveAuto?.[i]?.[1] ?? 1;
      const pts: Array<[number, number]> = [
        [b, 0],
        [w, 1],
      ];
      const grey = curvePicks.grey;
      if (grey) {
        const target = (grey[0] + grey[1] + grey[2]) / 3;
        // Only where it keeps the curve increasing.
        if (grey[i]! > b && grey[i]! < w) pts.splice(1, 0, [grey[i]!, target]);
      }
      out[ch] =
        w > b
          ? pts
          : [
              [0, 0],
              [1, 1],
            ];
    });
    return out;
  };

  const applyChannelCurves = (curves: ChannelCurves) => {
    for (const ch of ["r", "g", "b"] as const)
      api.setCurvePoints(curves[ch], ch);
    state.channelCurves = curves;
  };

  // WP5.8 — retouching (retouch.ts), over the session's own plumbing.
  const retouch = makeRetouch({
    host,
    state: () => state,
    setDialog: (dlg) => {
      state.dialog = dlg;
      emit();
    },
    engine: () => engine,
    emit,
    setStatus,
    adopt: async (out) => {
      const src = state.source;
      if (!src || !engine) return false;
      const layered = out.handle === src.handle;
      if (!swapSource(src, out)) return false;
      state.saveBack = null;
      if (!layered) {
        try {
          engine.selectionTransfer(out.handle);
        } catch (err) {
          host.log.debug("selection transfer failed", err);
        }
      }
      return recomposite();
    },
    showPixels: async (rgba, width, height) => {
      const src = state.source;
      const target = src?.elementId;
      if (!target || !scene()) return false;
      const box = await frameBox(target);
      return isOpen(src) && submitLayer(target, rgba, width, height, box);
    },
    restoreFrame: async () => {
      if (state.source?.elementId) await api.apply();
    },
    discardStroke: () => discardStroke(),
    composite: async () => {
      const src = state.source;
      if (!src || !engine) return new Uint8Array(0);
      return engine.tile(src.handle, 0, 0, src.width, src.height);
    },
  });

  maskingRef = createMaskingController({
    engine: () => engine,
    source: () => state.source,
    setStatus,
    emit,
    refreshSelection: () => api.refreshSelection(),
    recomposite: () => recomposite(),
    redisplay: () =>
      state.source?.elementId ? api.apply() : Promise.resolve(false),
    markEdited: () => {
      state.uncommitted = true;
      refreshLayers();
    },
    wand: () => state.wand,
  });
  const masking = maskingRef;
  // WP8.2 (image ADR 485): the ML features. The matting hook is given to
  // Select and Mask once; it asks the host's door on every call.
  /** Face-aware Liquify (image ADR 486): ask `ml.landmarks` for the faces
   *  of the open image and hand the dialog their points, or the reason
   *  there are none (no model, no face); the sliders then do nothing. */
  const detectLiquifyFaces = async (): Promise<void> => {
    const dialog = openFilter();
    const src = state.source;
    if (!dialog || dialog.id !== "liquify" || !src) return;
    const found = await mlFeatures.detectFaces();
    const d = openFilter();
    // Closed, or another dialog opened, while the model worked.
    if (d !== dialog) return;
    const list = facesToList(found.faces, src.width, src.height);
    const none = found.status === "found" && list.length === 0;
    api.setFilterValues({
      faces: list,
      facesStatus: [
        found.status === "unavailable"
          ? FACES_UNAVAILABLE
          : found.status === "none" || none
            ? FACES_NONE
            : FACES_FOUND,
      ],
    });
  };
  const mlFeatures = makeMlFeatures({
    host,
    layers: () => state.layers.layers,
    state: () => state,
    engine: () => engine,
    emit,
    setStatus,
    refreshSelection: () => api.refreshSelection(),
    adopt: async (out) => {
      const src = state.source;
      if (!src || !engine || !swapSource(src, out)) return false;
      state.saveBack = null;
      return recomposite();
    },
    adoptExtent: async (wh) => {
      const src = state.source;
      if (!src) return;
      if (!adoptCanvasExtent(src, wh)) return;
      if (src.elementId) await api.apply();
    },
    activeLayer: () => state.layers.active,
    discardStroke: () => discardStroke(),
    fillContentAware: () => api.fillSelection({ kind: "contentAware" }),
  });
  masking.setMattingProvider(mlFeatures.mattingProvider());
  // ── CURVES ▸ TARGETED ADJUSTMENT (I-55) ─────────────────────────────
  const curvesTarget: {
    armed: boolean;
    /** The drag: the point index it moves, where it started, its output. */
    drag: { index: number; y0: number; out0: number } | null;
  } = { armed: false, drag: null };
  /** The tone (0..1) of the image under `at` on `channel`'s curve: the
   *  channel's value, or Rec. 709 luminance for the composite. */
  const toneAt = (
    at: [number, number],
    channel: CurveChannel,
  ): number | null => {
    const src = state.source;
    if (!src || !engine) return null;
    const [x, y] = [Math.floor(at[0]), Math.floor(at[1])];
    if (x < 0 || y < 0 || x >= src.width || y >= src.height) return null;
    let c: Rgba01 | null;
    try {
      c = averageRgba8(engine.tile(src.handle, x, y, 1, 1));
    } catch (err) {
      host.log.debug("targeted adjustment sample failed", err);
      return null;
    }
    if (!c) return null;
    if (channel === "r") return c[0];
    if (channel === "g") return c[1];
    if (channel === "b") return c[2];
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  /** The curve through `pts` at `x`, as the engine's LUT draws it. */
  const curveAt = (pts: Array<[number, number]>, x: number): number => {
    if (!engine) return x;
    const lut = engine.curveLut(pts);
    return (lut[Math.round(Math.min(1, Math.max(0, x)) * 255)] ?? 0) / 255;
  };
  const curvesTargetPointer = (
    phase: "down" | "move" | "up",
    at: [number, number],
  ): boolean => {
    const target = state.curvesTarget;
    if (!target) return false;
    if (phase === "down") {
      const tone = toneAt(at, target.channel);
      if (tone === null) return false;
      const pts = target.points.map((q) => [q[0], q[1]] as [number, number]);
      // The point within 4 levels of the tone moves; otherwise a new one
      // is placed ON the curve there, so the press alone changes nothing.
      let index = pts.findIndex((q) => Math.abs(q[0] - tone) <= 4 / 255);
      if (index < 0) {
        pts.push([tone, curveAt(pts, tone)]);
        pts.sort((a, b) => a[0] - b[0]);
        index = pts.findIndex((q) => q[0] === tone);
      }
      curvesTarget.drag = { index, y0: at[1], out0: pts[index]![1] };
      state.curvesTarget = { channel: target.channel, points: pts };
      emit();
      return true;
    }
    const drag = curvesTarget.drag;
    if (!drag) return false;
    // Up the image raises the output; a full image height is the range.
    const span = Math.max(64, state.source?.height ?? 256);
    const out = Math.min(1, Math.max(0, drag.out0 + (drag.y0 - at[1]) / span));
    const pts = target.points.map((q, i) =>
      i === drag.index ? ([q[0], out] as [number, number]) : q,
    );
    state.curvesTarget = { channel: target.channel, points: pts };
    api.setCurvePoints(pts, target.channel);
    if (phase === "up") {
      curvesTarget.drag = null;
      setStatus(
        t(S.curvesTargeted, {
          input: Math.round(pts[drag.index]![0] * 255),
          output: Math.round(out * 255),
        }),
      );
    }
    return true;
  };
  const vectors = (vectorsRef = createVectorController({
    engine: () => engine,
    source: () => state.source,
    layers: () => state.layers,
    foreground: () => state.colors.fg,
    gpu: () => state.gpu,
    setStatus,
    emit,
    markEdited: () => {
      state.uncommitted = true;
    },
    refreshLayers,
    refreshPaths: () => masking.refresh(),
    recomposite: () => recomposite(),
    applyEffect: (label, run) => api.applyEffect(label, run),
    stroke: {
      begin: (tool) => api.brushBegin(tool),
      extend: (x, y) => api.brushExtend({ x, y, pressure: 1 }),
      commit: () => api.brushCommit(),
      cancel: () => api.brushCancel(),
    },
  }));

  const smart = (smartRef = createSmartController({
    host,
    engine: () => engine,
    source: () => state.source,
    adoptSource(info, nestedName) {
      // Edit Contents: the session now addresses the open contents (or,
      // closing them, the parent again). Neither handle is freed here —
      // the engine owns both (the parent is parked, the contents are
      // freed when they close).
      const src = state.source;
      if (!src) return;
      releaseTiles();
      src.handle = info.handle;
      src.width = info.width;
      src.height = info.height;
      bumpTiles();
      state.selection = null;
      state.smartNested = nestedName;
    },
    layers: () => state.layers,
    gpu: () => state.gpu,
    setStatus,
    emit,
    refreshLayers,
    recomposite: () => recomposite(),
    filterContext: (w, h, values) => filterCtx(w, h, values),
  }));

  const presetCtx = {
    host,
    state,
    emit,
    setStatus,
    engine: () => engine,
    ensureEngine,
    api: () => api,
    usePattern(width: number, height: number, rgba: Uint8Array) {
      if (!engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      try {
        const info = engine.ingestRgba8(width, height, rgba);
        if (patternHandle !== null) engine.freeImage(patternHandle);
        patternHandle = info.handle;
        state.pattern = { width, height };
        emit();
        return true;
      } catch (err) {
        setStatus(t(S.definePatternFailed, { error: errText(err) }));
        return false;
      }
    },
    definedPattern() {
      if (!engine || patternHandle === null || !state.pattern) return null;
      const { width, height } = state.pattern;
      try {
        const rgba = engine.tile(patternHandle, 0, 0, width, height);
        return { width, height, rgba: new Uint8Array(rgba) };
      } catch {
        return null;
      }
    },
    importAbr: (name: string, bytes: Uint8Array) =>
      importAbrPresets(name, bytes),
    exportAbr,
    refresh: refreshLayers,
    async afterHistoryMove() {
      discardStroke();
      await followHistoryMove();
      await recomposite();
    },
  };
  const historyOps = createHistoryOps(presetCtx);
  const presetOps = createPresetOps(presetCtx);

  workspaceRef = createWorkspaceController({
    host,
    engine: () => engine,
    source: () => state.source,
    ppi: () => state.ppi,
    selection: () => state.selection,
    emit,
    setStatus,
    markEdited: () => {
      state.uncommitted = true;
      state.saveBack = null;
      refreshLayers();
    },
    rotateCanvas: (degrees) => api.rotateCanvas(degrees),
  });
  const workspace = workspaceRef;
  // ── type layer plumbing (WP5.10) ──
  let typeSessionCounter = 0;
  let lastTypePoint: [number, number] | null = null;
  /** The page the engine draws type stories on: the image frame's (any
   *  page would do — the story is drawn alone). */
  const storyPage = async (): Promise<string | null> => {
    const fit = await resolveFrameFit(host, state.source, "type layer");
    return fit?.pageId ?? host.viewport.activePage() ?? null;
  };
  /** The overlay's writes, latest-wins: typing faster than the engine
   *  renders drops the intermediate texts, never the last one. */
  const typeTextWrites = latestWins((): Promise<boolean> => {
    const e = state.typeEdit;
    if (!e) return Promise.resolve(false);
    return api.editTypeLayer(
      e.index,
      (src) => ({ ...src, text: e.text }),
      e.session,
    );
  });

  /** The commit under way: a save and a switch wait for it. */
  let committing: Promise<boolean> | null = null;
  const commitNow = async (): Promise<boolean> => {
    // Open contents are saved into their smart objects first: the
    // document holds the parent (ADR 482).
    if (state.smartNested !== null && !(await smart.closeAll(true))) {
      return false;
    }
    const src = state.source;
    const here = home;
    if (!src || !engine || !src.elementId || !sourceRef) {
      setStatus(t(S.commitNeedsAnImageIngestedFrom));
      emit();
      return false;
    }
    state.busy = true;
    setStatus(t(S.committingTheImageToTheDocument));
    emit();
    try {
      // The STACK's composite — what the layers show. Pending panel
      // adjustments that were never applied are not part of it. All of it
      // is read before the first wait: the engine may hold another picture
      // after one.
      const rgba = engine.tile(src.handle, 0, 0, src.width, src.height);
      const png = engine.encode(rgba, src.width, src.height, "png");
      if (
        png.length > MAX_BAKED_BYTES &&
        !host.supports("document.mutateBinary@1")
      ) {
        setStatus(
          t(S.bakedTooLarge, { size: (png.length / 1048576).toFixed(1) }),
        );
        return false;
      }
      const edits = pixelEdits;
      const frameId = src.elementId;
      const rev = (state.committedRev ?? 0) + 1;
      const { path, written } = await commitRevision(here, {
        frameId,
        ref: sourceRef,
        rev,
        width: src.width,
        height: src.height,
        png,
        layers: engine.layersExport(),
      });
      if (isOpen(src)) {
        state.committedRev = rev;
        // An edit made while this was written waits for the next commit.
        state.uncommitted = pixelEdits !== edits;
        openRecord = path;
        canvasSinceCommit = false;
      }
      // Old revisions and the layer data only they used go (the
      // document's undo can reach the last KEEP_REVISIONS commits; older
      // ones are unreachable anyway). Awaited, not fired off: a collection
      // overlapping the next commit could delete buffers written before
      // their record.
      await collectGarbage(
        here.parts,
        (path) => here.parts.delete(path),
        frameId,
        rev,
        KEEP_REVISIONS,
      ).catch((err) =>
        host.log.warn(`image: clearing old revisions failed: ${err}`),
      );
      if (isOpen(src))
        setStatus(
          t(S.committed, {
            rev,
            count: state.layers.layers.length,
            pieces: t(S.pieces, { count: written }),
          }),
        );
      return true;
    } catch (err) {
      if (isOpen(src)) setStatus(t(S.commitFailed, { error: errText(err) }));
      return false;
    } finally {
      if (isOpen(src)) state.busy = false;
      emit();
    }
  };

  /** Another document has come on screen (or none): the picture closes
   *  with everything set on it and shown of it, and the session starts
   *  with nothing open. Its work reached the document before, with the
   *  save a switch runs (`settleEdits`); the selection it had is kept. */
  const leaveDocument = () => {
    left += 1;
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = null;
    smart.forget();
    masking.forget();
    vectors.forget();
    workspace.forget();
    api.forgetRetouch();
    freeSource();
    // An operation still running puts the stack back when it ends.
    void engineIdle().then(() => {
      if (!state.source) engine?.layersClose();
    });
    state.compositedFrame = null;
    submitted = null;
    state.typeEdit = null;
    lastTypePoint = null;
    state.smartNested = null;
    state.smartInfo = null;
    state.samplers = [];
    state.layerStyle = null;
    state.curvesTarget = null;
    curvesTarget.armed = false;
    curvesTarget.drag = null;
    state.ml = initialMl();
    if (state.mode.proof.target !== "off") {
      engine?.viewSetProof("off", false, false, null);
      state.mode = {
        ...state.mode,
        proof: { target: "off", colors: false, gamut: false },
      };
    }
    state.busy = false;
    setStatus(t(S.initial));
  };
  const documentSubs = [
    host.document.onDidOpen(leaveDocument),
    // The last one closed: nothing opens.
    host.document.onDidChangeActive?.((e) => {
      if (e.docId === null) leaveDocument();
    }),
  ];

  const api: ImageSession = {
    ...historyOps,
    ...presetOps,
    ...retouch,
    masking: () => masking,
    ml: () => mlFeatures,
    vectors: () => vectors,
    workspace: () => workspace,
    smart: () => smart,
    sourcePsd: () => (sourceFormat === "psd" ? sourceBytes : null),
    readPixels(x, y, width, height) {
      const src = state.source;
      if (!src || !engine) return null;
      const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(x)));
      const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(y)));
      const w = Math.max(1, Math.min(Math.floor(width), src.width - x0));
      const h = Math.max(1, Math.min(Math.floor(height), src.height - y0));
      try {
        return {
          rgba: engine.tile(src.handle, x0, y0, w, h),
          x: x0,
          y: y0,
          width: w,
          height: h,
        };
      } catch (err) {
        host.log.debug("pixel view read failed", err);
        return null;
      }
    },
    state: () => state,

    onDidChange(listener) {
      listeners.add(listener);
      return {
        dispose() {
          listeners.delete(listener);
        },
      };
    },

    async ingestSelection() {
      const ids = host.selection.get();
      if (ids.length !== 1) {
        setStatus(t(S.selectExactlyOnePlacedImageFrame));
        return false;
      }
      const id = elementIdOf(ids[0]);
      if (!id) {
        setStatus(t(S.selectionCarriesNoElementId));
        return false;
      }
      const here = hostHere(host);
      const began = left;
      if (!(await ensureEngine())) {
        setStatus(
          t(S.engineUnavailable, {
            detail: state.engineDetail ?? t(S.unknown),
          }),
        );
        return false;
      }
      if (began !== left) return false;
      state.busy = true;
      setStatus(t(S.readingPlacedBytes));
      try {
        const asset = await here.assets.getPlacedImage(id);
        if (began !== left) return false;
        if (!asset) {
          setStatus(t(S.noPlacedImageOnThisFrame));
          return false;
        }
        const ok = await decodeInto(
          asset.uri || "placed image",
          asset.bytes,
          "selection",
          id,
          ids[0] as ElementId,
        );
        if (ok) {
          // ADR-023 / K-13 — MARK THE FRAME AS OURS, so double-clicking
          // it enters the `rasterImage` context and the host Layers /
          // Character panels retarget here.
          //
          // The context matcher is a PURE PREDICATE over a snapshot
          // carrying only id / kind / groupChain / this plugin's own
          // metadata. It cannot ask the document "does this rectangle
          // hold placed raster bytes?" — which is the condition we
          // actually claim on — and matching by KIND instead would
          // claim every rectangle in the document and hijack a gesture
          // that belongs to the host. So we do what the contract
          // intends and paged.web already does: a bundle matches on the
          // namespace it owns.
          //
          // FIRE-AND-FORGET, and after the `ok` gate rather than before
          // it: a marker on a frame we failed to read would claim a
          // context that then has nothing to show. This is a
          // convenience marker and not part of the ingest contract — a
          // host with no metadata door, or an engine that refuses the
          // write, leaves the image fully editable through the panel
          // exactly as before. It only ever costs the double-click.
          sourceRef = ids[0] as ElementId;
          // A frame committed by an earlier session: reopen its layers.
          // Before the marker write, which must not replace a v2 marker
          // (stampOwnership writes only where there is none).
          await reopenFromDocument(sourceRef, asset.bytes);
          if (began === left) void stampOwnership(ids[0]);
        }
        return ok && began === left;
      } finally {
        if (began === left) state.busy = false;
        emit();
      }
    },

    async importBytes(name, bytes) {
      const began = left;
      if (!(await ensureEngine())) {
        setStatus(
          t(S.engineUnavailable, {
            detail: state.engineDetail ?? t(S.unknown),
          }),
        );
        return false;
      }
      if (began !== left) return false;
      state.busy = true;
      emit();
      try {
        // BIND THE SELECTED FRAME when there is exactly one, the same way
        // `ingestSelection` does. Without an `elementId` the session holds
        // pixels that no page element owns, and every frame-fit tool —
        // brush, pencil, eraser, crop — is dead on arrival:
        // `resolveFrameFit` returns null without the id, so the gesture's
        // `onPointerDown` returns before opening a stroke. That failed
        // SILENTLY (no error, no dab, an unchanged composite), which is
        // how it survived: import an image, reach for the brush, and
        // nothing happens for a reason nothing reports.
        //
        // Binding is a strict improvement and never a lie: with no
        // selection, or an ambiguous multi-selection, the id stays null
        // and the status line keeps asking for a frame — exactly as
        // before.
        const selected = host.selection.get();
        const boundTo = selected.length === 1 ? elementIdOf(selected[0]) : null;
        const ok = await decodeInto(name, bytes, "import", boundTo);
        if (!ok) return false;
        const size = {
          name,
          width: state.source?.width ?? 0,
          height: state.source?.height ?? 0,
        };
        if (!boundTo) {
          setStatus(t(S.importedUnbound, size));
          return true;
        }
        // AN EMPTY FRAME RECEIVES THE IMAGE: it is placed there the way a
        // commit places an edited one — the composite baked into the
        // frame, the layers stored with it (ADR 462) — so the page shows
        // it at once, keeps it, and a double-click reopens the layers.
        // Before, the frame stayed empty: the import could never be
        // committed (no frame reference), and the preview an Apply put up
        // vanished with the selection. A frame that already holds an
        // image keeps it; the file is only previewed there.
        const empty = await frameIsEmpty(home, boundTo);
        const rev =
          empty && (await markerRevision(home, selected[0] as ElementId));
        if (began !== left) return false;
        if (empty) {
          sourceRef = selected[0] as ElementId;
          state.committedRev = rev || null;
          const placed = await api.commitToDocument();
          if (began !== left) return placed;
          if (placed) {
            const n = state.layers.layers.length;
            setStatus(
              t(S.importedPlaced, {
                ...size,
                count: n,
                rev: state.committedRev ?? 0,
              }),
            );
            return true;
          }
          // Not placed (the host keeps no plugin data, or refused the
          // write): the commit's reason, and the import stays a preview.
          const reason = state.status;
          sourceRef = null;
          state.committedRev = null;
          setStatus(t(S.importedNotPlaced, { ...size, reason }));
          return true;
        }
        setStatus(t(S.importedPreview, size));
        return true;
      } finally {
        if (began === left) state.busy = false;
        emit();
      }
    },

    setParams(p) {
      state.params = { ...state.params, ...p };
      emit();
      schedulePreview();
    },

    setLivePreview(on) {
      state.livePreview = on;
      emit();
    },

    setWandOptions(o) {
      state.wand = { ...state.wand, ...o };
      emit();
    },

    async applyRedEye(box, darken = 0.5) {
      if (box.w < 1 || box.h < 1) return false;
      return api.applyEffect(E.redEye, (h) =>
        engine!.applyRedEye(
          h,
          box.x + box.w / 2,
          box.y + box.h / 2,
          box.w / 2,
          box.h / 2,
          darken,
        ),
      );
    },

    async patchSelection(dx, dy) {
      if (!state.selection) {
        setStatus(t(S.patchNeedsASelectionSelectThe));
        return false;
      }
      if (Math.round(dx) === 0 && Math.round(dy) === 0) return false;
      return api.applyEffect(E.patch, (h) => engine!.patchSelection(h, dx, dy));
    },

    async applyMedian() {
      return api.applyEffect(E.median, (h) => engine!.applyMedian(h));
    },

    async applyMorph(kind) {
      return api.applyEffect(kind === "max" ? E.maximum : E.minimum, (h) =>
        engine!.applyMorph(h, kind),
      );
    },

    async openFilterDialog(id, preset) {
      const def = filterDef(id);
      if (openFilter()) await cancelFilter();
      if (!state.source || !engine) {
        setStatus(t(S.filterNeedsAnImage, { label: t(def.label) }));
        return false;
      }
      discardStroke();
      const filter: FilterDialogState = {
        id,
        values: {
          ...filterDefaults(def),
          ...lastFilterValues.get(id),
          ...preset,
        },
        preview: true,
        before: false,
        split: null,
        quality: null,
        applied: false,
        files: {},
      };
      state.dialog = { kind: "filter", filter };
      emit();
      drawBlurGallery(filter);
      await takeFilterProxy();
      if (openFilter() !== filter) {
        freeFilterProxy();
        return false;
      }
      lastFilterPass = filterPassLatest();
      await lastFilterPass;
      return true;
    },

    setFilterValues(patch) {
      const d = openFilter();
      if (!d) return;
      d.values = { ...d.values, ...patch };
      // A new dialog record, so a render memoised on it sees the change.
      state.dialog = { kind: "filter", filter: d };
      emit();
      drawBlurGallery(d);
      scheduleFilterPreview();
    },

    async openWarpDialog(id) {
      const src = state.source;
      const eng = engine;
      if (!src || !eng) {
        setStatus(t(S.filterNeedsAnImage, { label: t(filterDef(id).label) }));
        return false;
      }
      let preset: Record<string, FilterValue> = {};
      if (id === "warp") {
        let bounds = { x: 0, y: 0, w: src.width, h: src.height };
        try {
          bounds = eng.warpBounds(src.handle);
        } catch (err) {
          host.log.debug("warp bounds failed", err);
        }
        preset = warpPreset(bounds, src.width, src.height);
      } else if (id === "puppetWarp") preset = { pins: [] };
      else if (id === "liquify")
        // The faces of an earlier image and the last sliders do not carry
        // over; detection follows once the dialog is up.
        preset = {
          strokes: [],
          faces: [],
          facesStatus: [FACES_DETECTING],
          ...Object.fromEntries(FACE_SLIDERS.map((k) => [k, 0])),
        };
      const opened = await api.openFilterDialog(id, preset);
      if (opened && id === "liquify") await detectLiquifyFaces();
      return opened;
    },

    async commitPerspectiveCrop(quad, width, height) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingToCropIngestAPlaced));
        return false;
      }
      discardStroke();
      const w = Math.round(width);
      const h = Math.round(height);
      let wh: { width: number; height: number };
      try {
        engine.layersOpen(src.handle);
        wh = await engine.layersPerspectiveCrop(quad, w, h);
      } catch (err) {
        setStatus(t(S.cropFailed, { error: errText(err) }));
        emit();
        return false;
      }
      if (!adoptCanvasExtent(src, wh)) return false;
      if (src.elementId) await api.apply();
      setStatus(t(S.cropped, { width: wh.width, height: wh.height }));
      emit();
      return true;
    },

    openBlurGallery(kind) {
      const last = lastFilterValues.get("blurGallery") ?? {};
      return api.openFilterDialog(
        "blurGallery",
        blurPreset(last, kind) as Record<string, FilterValue>,
      );
    },

    async chooseFilterImage(key, choice) {
      const d = openFilter();
      if (!d || !engine) return false;
      if (choice === 0) {
        const own = filterFiles.get(key);
        if (own !== undefined) engine.freeImage(own);
        filterFiles.delete(key);
        const { [key]: _gone, ...files } = d.files;
        d.files = files;
        api.setFilterValues({ [key]: 0 });
        return true;
      }
      if (!host.supports("shell.pickFile@1")) {
        setStatus(t(S.thisHostWiresNoFilePicker));
        return false;
      }
      const picked = await host.shell.pickFile({
        accept: [".png", ".jpg", ".jpeg", ".webp", ".psd", ".tif", ".tiff"],
      });
      const file = picked[0];
      if (!file || openFilter() !== d) {
        setStatus(t(S.noFilterImageChosen));
        return false;
      }
      let h: number;
      try {
        h = engine.decode(file.bytes).handle;
      } catch (err) {
        setStatus(t(S.whatFailed, { what: file.name, error: errText(err) }));
        return false;
      }
      const own = filterFiles.get(key);
      if (own !== undefined) engine.freeImage(own);
      filterFiles.set(key, h);
      d.files = { ...d.files, [key]: file.name };
      api.setFilterValues({ [key]: 1 });
      return true;
    },

    async applyOneShot(kind) {
      const eng = engine;
      if (!eng || !state.source) {
        setStatus(t(S.filterNeedsAnImage, { label: t(ONE_SHOT[kind]) }));
        return false;
      }
      return api.applyEffect(ONE_SHOT[kind], (h) => {
        switch (kind) {
          case "solarize":
            return eng.applySolarize(h);
          case "facet":
            // Facet clumps similar neighbours into flat facets: the
            // gallery's Kuwahara regions at their smallest radius.
            return eng.galleryKuwahara(h, 2, 1);
          case "desaturate":
            return eng.applyDesaturate(h);
          case "equalize":
            return eng.applyEqualize(h, state.selection !== null);
        }
      });
    },

    canvasPointer(phase, at, modifiers = {}) {
      // A drag cut off (the tool deactivated, the pointer left the frame)
      // ends where it last was.
      if (!Number.isFinite(at[0]) || !Number.isFinite(at[1])) {
        const had =
          blurDrag !== null || curvesTarget.drag !== null || warpDrag !== null;
        blurDrag = null;
        warpDrag = null;
        warpBrushAt = null;
        curvesTarget.drag = null;
        return had;
      }
      const d = openFilter();
      const src = state.source;
      if (curvesTarget.armed && src) return curvesTargetPointer(phase, at);
      if (d && src && CANVAS_WARPS.has(d.id)) {
        if (phase === "down") {
          const env = warpEnv(d);
          warpDrag = env
            ? warpCanvasHit(d.id, d.values, env, at, modifiers.alt === true)
            : null;
          if (!warpDrag) return false;
        }
        if (!warpDrag) return false;
        if (d.id === "liquify") warpBrushAt = phase === "up" ? null : at;
        const patch = warpDrag.move(at);
        if (patch) api.setFilterValues(patch);
        else drawWarpCanvas(d);
        if (phase === "up") {
          warpDrag = null;
          warpBrushAt = null;
          drawWarpCanvas(openFilter());
        }
        return true;
      }
      if (!d || d.id !== "blurGallery" || !src) return false;
      if (phase === "down") {
        blurDrag = blurGalleryHit(
          d.values,
          src.width,
          src.height,
          at,
          modifiers.alt === true,
        );
        if (!blurDrag) return false;
      }
      if (!blurDrag) return false;
      const patch = blurDrag.move(at, src.width, src.height);
      if (patch) api.setFilterValues(patch);
      if (phase === "up") blurDrag = null;
      return true;
    },

    async setFilterPreview(on) {
      const d = openFilter();
      if (!d) return;
      d.preview = on;
      state.dialog = { kind: "filter", filter: d };
      emit();
      scheduleFilterPreview();
      await lastFilterPass;
    },

    async setFilterBefore(before) {
      const d = openFilter();
      if (!d) return;
      d.before = before;
      state.dialog = { kind: "filter", filter: d };
      emit();
      scheduleFilterPreview();
      await lastFilterPass;
    },

    async setFilterSplit(split) {
      const d = openFilter();
      if (!d) return;
      const next =
        split === null ? null : Math.max(0, Math.min(1, Number(split) || 0));
      const wasOff = d.split === null;
      d.split = next;
      state.dialog = { kind: "filter", filter: d };
      emit();
      if (next === null) {
        splitLayer?.clear();
        // The whole result back in the frame.
        if (d.applied) await api.apply();
        else scheduleFilterPreview();
        await lastFilterPass;
        return;
      }
      if (wasOff && !splitBefore && !filterProxy && d.applied) {
        // The image without the filter is taken once, with the preview
        // step out of it; the preview then comes back.
        await lastFilterPass.catch(() => false);
        await unapplyFilter(d);
        const src = state.source;
        const target = src?.elementId;
        if (src && target && engine) {
          const { w, h } = proxySize(await frameBox(target), src);
          splitBefore = {
            rgba: await displayPixels(src.handle, src.width, src.height, w, h),
            width: w,
            height: h,
          };
        }
        scheduleFilterPreview();
        await lastFilterPass;
        return;
      }
      if (d.applied) await renderSplit();
      else if (splitAfter) {
        const src = state.source;
        const target = src?.elementId;
        if (!src || !target) return;
        const shown = await splitComposite(
          next,
          splitAfter.width,
          splitAfter.height,
        );
        if (shown) {
          await submitLayer(
            target,
            shown,
            splitAfter.width,
            splitAfter.height,
            await frameBox(target),
            src.width,
            src.height,
          );
          await drawSplit(d);
        }
      } else scheduleFilterPreview();
    },

    async commitFilterDialog() {
      const d = openFilter();
      if (!d) return false;
      if (filterSettle) clearTimeout(filterSettle);
      filterSettle = null;
      await lastFilterPass.catch(() => false);
      // OK applies what the dialog SAYS, preview or not.
      d.preview = true;
      d.before = false;
      lastFilterPass = filterPassLatest();
      const ok = await lastFilterPass;
      if (!ok || !d.applied) return false;
      lastFilterValues.set(d.id, { ...d.values });
      // The step stays: it IS the filter, one undo step.
      d.applied = false;
      const wasSplit = d.split !== null;
      state.dialog = null;
      dropFilterDialog();
      // The split was a view: the whole result goes back in the frame.
      if (wasSplit && state.source?.elementId) await api.apply();
      setStatus(t(S.applied, { label: t(filterDef(d.id).label) }));
      return true;
    },

    cancelFilterDialog() {
      return cancelFilter();
    },

    async applyFilter(id, values) {
      const def = filterDef(id);
      const v = { ...filterDefaults(def), ...values };
      const eng = engine;
      if (!eng) {
        setStatus(t(S.filterNeedsAnImage, { label: t(def.label) }));
        return false;
      }
      // On a smart object a filter is a SMART FILTER (ADR 482).
      if (smart.isSmart()) return smart.addFilter(state.layers.active, id, v);
      const src = state.source;
      const ctx = filterCtx(src?.width ?? 1, src?.height ?? 1, v);
      return api.applyEffect(def.label, (h) => def.run(eng, h, v, ctx));
    },

    async applyAverage() {
      return api.applyEffect(E.average, (h) => engine!.applyAverage(h));
    },

    openDialog(kind) {
      if (!state.source) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      if (kind === "smartTransform" && !smart.isSmart()) {
        setStatus(t(SO.notSmart));
        emit();
        return false;
      }
      if (openFilter()) void cancelFilter();
      state.dialog = { kind };
      emit();
      return true;
    },

    async closeDialog() {
      if (state.dialog?.kind === "contentAwareFill") {
        await retouch.cancelContentAwareFill();
        return;
      }
      if (openFilter()) {
        await cancelFilter();
        return;
      }
      state.dialog = null;
      emit();
    },

    async trim(by) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      let rect: { x: number; y: number; w: number; h: number } | null;
      try {
        rect = engine.trimRect(src.handle, by);
      } catch (err) {
        setStatus(t(S.whatFailed, { what: "trim", error: errText(err) }));
        return false;
      }
      if (!rect) {
        setStatus(t(S.trimNothing));
        return false;
      }
      if (rect.w === src.width && rect.h === src.height) {
        setStatus(t(S.trimNoop));
        return false;
      }
      discardStroke();
      let wh: { width: number; height: number };
      try {
        engine.layersOpen(src.handle);
        wh = await engine.layersCrop(rect, 0);
      } catch (err) {
        setStatus(t(S.whatFailed, { what: "trim", error: errText(err) }));
        emit();
        return false;
      }
      if (!adoptCanvasExtent(src, wh)) return false;
      canvasSinceCommit = true;
      if (src.elementId) await api.apply();
      if (state.dialog?.kind === "trim") state.dialog = null;
      setStatus(t(S.trimmed, { width: wh.width, height: wh.height }));
      return true;
    },

    async rotateCanvas(degrees) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      if (!Number.isFinite(degrees) || ((degrees % 360) + 360) % 360 === 0) {
        setStatus(t(S.rotateNoop));
        return false;
      }
      discardStroke();
      let wh: { width: number; height: number };
      try {
        engine.layersOpen(src.handle);
        wh = await engine.layersRotate(degrees);
      } catch (err) {
        setStatus(t(S.whatFailed, { what: "rotate", error: errText(err) }));
        emit();
        return false;
      }
      if (!adoptCanvasExtent(src, wh)) return false;
      if (src.elementId) await api.apply();
      if (state.dialog?.kind === "rotate") state.dialog = null;
      setStatus(
        t(S.rotatedCanvas, { degrees, width: wh.width, height: wh.height }),
      );
      return true;
    },

    setResolution(ppi) {
      state.ppi = ppi !== null && Number.isFinite(ppi) && ppi > 0 ? ppi : null;
      setStatus(t(S.resolutionSet, { ppi: state.ppi ?? 72 }));
    },

    autoCurves() {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return null;
      }
      let lv: Array<[number, number]>;
      try {
        lv = engine.autoContrastLevels(src.handle, 0.001);
      } catch (err) {
        setStatus(t(S.whatFailed, { what: "auto", error: errText(err) }));
        return null;
      }
      curveAuto = lv;
      // Auto restarts the ends; a grey pick stays.
      delete curvePicks.black;
      delete curvePicks.white;
      const curves = channelCurvesFromPicks();
      applyChannelCurves(curves);
      const flat = lv.every(([b, w]) => b === 0 && w === 1);
      setStatus(t(flat ? S.autoCurvesFlat : S.autoCurves));
      return curves;
    },

    armCurvesPicker(kind) {
      state.curvesPicker = kind;
      if (kind) setStatus(t(S.curvesPickArmed, { kind: t(PICK[kind]) }));
      else emit();
    },

    curvesPick(kind, at) {
      const src = state.source;
      if (!src || !engine) return null;
      const [px, py] = [Math.floor(at[0]), Math.floor(at[1])];
      if (px < 0 || py < 0 || px >= src.width || py >= src.height) return null;
      const x0 = Math.max(0, px - 1);
      const y0 = Math.max(0, py - 1);
      const x1 = Math.min(src.width, px + 2);
      const y1 = Math.min(src.height, py + 2);
      let c: Rgba01 | null;
      try {
        c = averageRgba8(engine.tile(src.handle, x0, y0, x1 - x0, y1 - y0));
      } catch (err) {
        host.log.debug("curves sample failed", err);
        return null;
      }
      if (!c) return null;
      curvePicks[kind] = [c[0], c[1], c[2]];
      const curves = channelCurvesFromPicks();
      applyChannelCurves(curves);
      state.curvesPicker = null;
      setStatus(
        t(S.curvesPicked, {
          kind: t(PICK[kind]),
          colour: toHex(c),
          x: px,
          y: py,
        }),
      );
      return curves;
    },

    armCurvesTarget(channel, points) {
      curvesTarget.armed = channel !== null;
      curvesTarget.drag = null;
      state.curvesTarget = channel
        ? {
            channel,
            points: points
              ? [...points]
              : [
                  [0, 0],
                  [1, 1],
                ],
          }
        : null;
      if (channel) setStatus(t(S.curvesTargetArmed));
      else emit();
    },

    takeCurvesPick(at) {
      const kind = state.curvesPicker;
      if (!kind) return false;
      api.curvesPick(kind, at);
      state.curvesPicker = null;
      emit();
      return true;
    },

    async applyColorLookup(cubeText, name = t(E.colorLookup)) {
      let cube: Float32Array;
      try {
        cube = toKernelCube(parseCube(cubeText));
      } catch (err) {
        setStatus(`${name}: ${err instanceof Error ? err.message : err}`);
        emit();
        return false;
      }
      return api.applyEffect(name, (h) => engine!.applyLut3d(h, cube));
    },

    async fillGradientLine(from, to) {
      if (refuseLocked("pixels")) return false;
      const { fg, bg } = state.colors;
      const kind = state.gradientKind;
      return api.applyEffect(E.gradient, (h) =>
        engine!.fillGradientLine(h, kind, fg, bg, from, to),
      );
    },

    setGradientKind(kind) {
      state.gradientKind = kind;
      emit();
    },

    async fillForeground() {
      if (refuseLocked("pixels")) return false;
      const fg = state.colors.fg;
      return api.applyEffect(E.fill, (h) => engine!.fillSolid(h, fg));
    },

    async bucketFill(at) {
      const src = state.source;
      if (!src) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      const [x, y] = [Math.floor(at[0]), Math.floor(at[1])];
      if (x < 0 || y < 0 || x >= src.width || y >= src.height) return false;
      if (refuseLocked("pixels")) return false;
      const { tolerance, contiguous } = state.wand;
      const fg = state.colors.fg;
      return api.applyEffect(E.paintBucket, (h) =>
        engine!.bucketFill(h, x, y, tolerance, contiguous, fg),
      );
    },

    async canvasOp(op, size) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      discardStroke();
      let wh: { width: number; height: number };
      try {
        wh = await engine.layersCanvasOp(
          op,
          size?.width,
          size?.height,
          size?.anchorX,
          size?.anchorY,
        );
      } catch (err) {
        setStatus(t(S.whatFailed, { what: op, error: errText(err) }));
        emit();
        return false;
      }
      if (!adoptCanvasExtent(src, wh)) return false;
      // Composite first: Apply writes its own status line, and this one
      // (what the operation did) is the one to keep.
      if (src.elementId) await api.apply();
      setStatus(
        t(op === "canvas" ? S.canvasSized : S.canvasChanged, {
          width: wh.width,
          height: wh.height,
        }),
      );
      emit();
      return true;
    },

    async setBits(bits) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      discardStroke();
      let changed: boolean;
      try {
        engine.layersOpen(src.handle);
        changed = await engine.imageSetBits(src.handle, bits);
      } catch (err) {
        setStatus(
          t(S.whatFailed, { what: `${bits} bits`, error: errText(err) }),
        );
        emit();
        return false;
      }
      if (!isOpen(src)) return false;
      refreshLayers();
      if (changed) {
        markPixelsEdited();
        bumpTiles();
        if (src.elementId) await api.apply();
      }
      setStatus(t(changed ? S.modeBitsSet : S.modeBitsAlready, { bits }));
      emit();
      return changed;
    },

    async setIndexedColor(palette, colours = 256) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      discardStroke();
      let changed: boolean;
      try {
        engine.layersOpen(src.handle);
        changed = await engine.imageSetIndexed(src.handle, palette, colours);
      } catch (err) {
        setStatus(
          t(S.whatFailed, {
            what: modeLabel("indexed"),
            error: errText(err),
          }),
        );
        emit();
        return false;
      }
      if (!isOpen(src)) return false;
      refreshLayers();
      if (changed) {
        markPixelsEdited();
        bumpTiles();
        if (src.elementId) await api.apply();
      }
      if (state.dialog?.kind === "indexedColor") state.dialog = null;
      const count =
        palette === "web" ? 216 : palette === "adaptive" ? colours : null;
      setStatus(
        changed
          ? t(S.modeIndexedSet, { count: count ?? "≤ 256" })
          : t(S.modeColorAlready, { mode: modeLabel("indexed") }),
      );
      emit();
      return changed;
    },

    async setColorMode(mode) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      discardStroke();
      const profile = mode === "cmyk" ? exportProfileBytes : null;
      let changed: boolean;
      try {
        engine.layersOpen(src.handle);
        changed = await engine.imageSetMode(src.handle, mode, profile);
      } catch (err) {
        setStatus(
          t(S.whatFailed, { what: modeLabel(mode), error: errText(err) }),
        );
        emit();
        return false;
      }
      if (!isOpen(src)) return false;
      refreshLayers();
      if (changed) {
        markPixelsEdited();
        bumpTiles();
        if (src.elementId) await api.apply();
      }
      setStatus(
        mode === "cmyk" && !profile
          ? t(S.modeCmykNoProfile)
          : t(changed ? S.modeColorSet : S.modeColorAlready, {
              mode: modeLabel(mode),
            }),
      );
      emit();
      return changed;
    },

    async setProof(p) {
      if (!engine || !state.source) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      const next = { ...state.mode.proof, ...p };
      const on = next.target !== "off" && (next.colors || next.gamut);
      try {
        engine.viewSetProof(
          on ? next.target : "off",
          next.colors,
          next.gamut,
          next.target === "cmyk" ? exportProfileBytes : null,
        );
      } catch (err) {
        setStatus(t(S.proofFailed, { error: errText(err) }));
        emit();
        return false;
      }
      state.mode = { ...state.mode, proof: next };
      // The frame re-derives from the composite through the view.
      if (state.source.elementId) await api.apply();
      setStatus(on ? t(S.proofOn) : t(S.proofOff));
      emit();
      return true;
    },

    modifySelection(op, radius) {
      if (!engine || !state.source) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      try {
        engine.selectionModify(op, radius);
      } catch (err) {
        setStatus(t(S.modifyFailed, { error: errText(err) }));
        emit();
        return false;
      }
      api.refreshSelection();
      setStatus(t(MODIFIED[op], { radius }));
      return true;
    },

    psdSetLayerOpacity(index, opacity) {
      if (psdHandle === null || !engine) return false;
      try {
        engine.psdSetLayerOpacity(
          psdHandle,
          index,
          Math.max(0, Math.min(255, Math.round(opacity))),
        );
        refreshPsdLayers();
        emit();
        return true;
      } catch (err) {
        setStatus(t(S.psdEditFailed, { error: errText(err) }));
        emit();
        return false;
      }
    },

    psdRenameLayer(index, name) {
      if (psdHandle === null || !engine) return false;
      try {
        engine.psdSetLayerName(psdHandle, index, name);
        refreshPsdLayers();
        emit();
        return true;
      } catch (err) {
        setStatus(t(S.psdRenameFailed, { error: errText(err) }));
        emit();
        return false;
      }
    },

    psdRemoveLayer(index) {
      if (psdHandle === null || !engine) return false;
      try {
        engine.psdRemoveLayer(psdHandle, index);
        refreshPsdLayers();
        emit();
        return true;
      } catch (err) {
        setStatus(t(S.psdRemoveFailed, { error: errText(err) }));
        emit();
        return false;
      }
    },

    psdExport() {
      if (psdHandle === null || !engine || !state.psd) return null;
      try {
        // The image's guides as the file's resource 1032 (unchanged
        // guides leave the bytes alone: the preservation rule).
        engine.psdWriteGuides(psdHandle);
        return { bytes: engine.psdSave(psdHandle), fileName: state.psd.name };
      } catch (err) {
        setStatus(t(S.psdSaveFailed, { error: errText(err) }));
        emit();
        return null;
      }
    },

    async applyToFile() {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return null;
      }
      if (!state.gpu && !isIdentity(state.params)) {
        setStatus(t(S.webgpuUnavailableTheAdjustedSaveBack));
        return null;
      }
      state.busy = true;
      setStatus(t(S.compositingTheFullResolutionResult));
      try {
        // The SAME chain the canvas preview runs, at full resolution and
        // through the same selection mask — the file gets exactly what
        // the user saw.
        const rgba = await engine.adjust(src.handle, state.params);
        if (!isOpen(src)) return null;
        const stem = baseName(src.name);
        let result: SaveBackResult;
        if (sourceFormat === "psd" && psdHandle !== null) {
          const shape = engine.psdApplyAdjusted(
            psdHandle,
            src.width,
            src.height,
            rgba,
          );
          refreshPsdLayers();
          engine.psdWriteGuides(psdHandle);
          result = {
            bytes: engine.psdSave(psdHandle),
            fileName: `${stem}.psd`,
            mimeType: "image/vnd.adobe.photoshop",
            note: t(S.psdSaveBack, { shape }),
          };
        } else if (sourceFormat === "psd") {
          // A PSD whose structural parse failed (the raster lane still
          // decoded it) — say so instead of silently writing a PNG.
          setStatus(t(S.psdSaveBackUnavailableTheStructural));
          return null;
        } else {
          const fmt: SaveBackFormat = sourceFormat ?? "png";
          // The source's EXIF, XMP and IPTC ride along, the pixels are
          // tagged sRGB, the resolution is written (ADR 468).
          result = {
            bytes: engine.exportImage(
              rgba,
              src.width,
              src.height,
              exportSpec(saveBackOptions(fmt)),
              sourceBytes ?? new Uint8Array(0),
              new Uint8Array(0),
            ),
            fileName: `${stem}${EXPORT_FORMATS[fmt].extension}`,
            mimeType: EXPORT_FORMATS[fmt].mimeType,
            note: t(
              {
                jpeg: S.jpegSaveBack,
                png: S.pngSaveBack,
                tiff: S.tiffSaveBack,
                webp: S.webpSaveBack,
              }[fmt],
            ),
          };
        }
        state.saveBack = result;
        setStatus(
          t(S.saveBackReady, {
            note: result.note,
            file: result.fileName,
            bytes: result.bytes.length,
          }) +
            " " +
            (host.supports("shell.saveFile@1")
              ? t(S.saveFromPanel)
              : t(S.noPanelSave)),
        );
        return result;
      } catch (err) {
        setStatus(t(S.saveBackFailed, { error: errText(err) }));
        return null;
      } finally {
        state.busy = false;
        emit();
      }
    },

    async saveToFile() {
      if (!host.supports("shell.saveFile@1")) {
        // Probed, not assumed. Without this the door's `false` would be
        // indistinguishable from a user cancel.
        setStatus(t(S.thisEditorVersionCannotSaveFiles));
        return false;
      }
      const staged = state.saveBack ?? (await api.applyToFile());
      if (!staged) return false;
      const accepted = await host.shell.saveFile({
        suggestedName: staged.fileName,
        bytes: staged.bytes,
        mimeType: staged.mimeType,
      });
      setStatus(
        t(accepted ? S.savedHandedOver : S.saveDeclined, {
          file: staged.fileName,
        }),
      );
      return accepted;
    },

    async exportAs(options) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return null;
      }
      if (!state.gpu && !isIdentity(state.params)) {
        setStatus(t(S.webgpuUnavailableTheAdjustedExportNeeds));
        return null;
      }
      state.busy = true;
      emit();
      try {
        const fmt = EXPORT_FORMATS[options.format];
        const result: SaveBackResult = {
          bytes: await encodeExport(src, options),
          fileName: `${baseName(src.name)}${fmt.extension}`,
          mimeType: fmt.mimeType,
          note: exportNoteText(),
        };
        const size = { file: result.fileName, bytes: result.bytes.length };
        if (host.supports("shell.saveFile@1")) {
          const accepted = await host.shell.saveFile({
            suggestedName: result.fileName,
            bytes: result.bytes,
            mimeType: result.mimeType,
          });
          if (!isOpen(src)) return result;
          setStatus(
            `${t(accepted ? S.exported : S.saveDeclined, size)} ${result.note}`.trim(),
          );
        } else {
          state.saveBack = result;
          setStatus(`${t(S.exportStaged, size)} ${result.note}`.trim());
        }
        state.dialog = null;
        return result;
      } catch (err) {
        setStatus(t(S.exportFailed, { error: errText(err) }));
        return null;
      } finally {
        state.busy = false;
        emit();
      }
    },

    async pickExportProfile() {
      if (!host.supports("shell.pickFile@1")) {
        setStatus(t(S.thisHostWiresNoFilePicker));
        return false;
      }
      const picked = await host.shell.pickFile({ accept: [".icc", ".icm"] });
      const file = picked[0];
      if (!file) {
        setStatus(t(S.noProfileChosen));
        return false;
      }
      exportProfileBytes = file.bytes;
      state.exportProfile = file.name;
      setStatus(t(S.exportProfileSet, { name: file.name }));
      emit();
      return true;
    },

    clearExportProfile() {
      exportProfileBytes = null;
      state.exportProfile = null;
      emit();
    },

    async psdExportBytes() {
      if (psdHandle === null || !engine || !state.psd) return null;
      // The retained PSD is the parent's: open contents close first.
      if (state.smartNested !== null && !(await smart.closeAll(true))) {
        return null;
      }
      // PRESERVATION FIRST: an unedited export must stay byte-identical,
      // so the save-back only runs when the panel is off identity OR the
      // pixels changed since ingest. Identity alone is not enough: a
      // stroke, a layer edit, a crop all land in the layer stack, which
      // the retained parse never sees — re-emitting it would hand back
      // the original file with every one of those edits missing.
      if (isIdentity(state.params) && pixelEdits === 0) return api.psdExport();
      // LAYERED save when the stack has more than its one layer and no
      // pending panel adjustments (those only exist as a chain over the
      // composite, which only the flattened save can apply).
      let layeredRefusal: string | null = null;
      if (isIdentity(state.params) && state.layers.layers.length > 1) {
        try {
          const note = engine.psdSaveLayers(psdHandle);
          refreshPsdLayers();
          setStatus(t(S.psdExport, { note }));
          emit();
          return api.psdExport();
        } catch (err) {
          layeredRefusal = err instanceof Error ? err.message : String(err);
        }
      }
      const back = await api.applyToFile();
      if (back && layeredRefusal) {
        setStatus(
          `${t(S.psdExportFlattened, { reason: layeredRefusal })} ${state.status}`,
        );
        emit();
      }
      if (back && back.mimeType === "image/vnd.adobe.photoshop") {
        return { bytes: back.bytes, fileName: back.fileName };
      }
      // The save-back lane declined (unsupported mode or size; its reason
      // is already the status). Exporting the original instead would
      // look like success and drop the edits, so export nothing.
      return null;
    },

    async layeredTiffExportBytes() {
      if (psdHandle === null || !engine || !state.psd) {
        setStatus(t(S.layeredTiffNeedsPsd));
        emit();
        return null;
      }
      const psd = await api.psdExportBytes();
      if (!psd) return null;
      try {
        const bytes = engine.psdToLayeredTiff(psd.bytes, "lzw");
        const fileName = `${baseName(psd.fileName)}.tif`;
        setStatus(t(S.layeredTiffExported, { file: fileName }));
        emit();
        return { bytes, fileName };
      } catch (err) {
        setStatus(t(S.exportFailed, { error: errText(err) }));
        emit();
        return null;
      }
    },

    async rasterExportBytes(format) {
      const src = state.source;
      if (!src || !engine) return null;
      if (!state.gpu && !isIdentity(state.params)) {
        setStatus(t(S.webgpuUnavailableTheAdjustedExportNeeds));
        return null;
      }
      try {
        const bytes = await encodeExport(src, saveBackOptions(format));
        return {
          bytes,
          fileName: `${baseName(src.name)}${EXPORT_FORMATS[format].extension}`,
        };
      } catch (err) {
        setStatus(t(S.exportFailed, { error: errText(err) }));
        emit();
        return null;
      }
    },

    /** Apply a whole-image EFFECT kernel and land it exactly the way a
     *  fill lands: into the active layer when a stack is bound (journaled
     *  and re-composited into the same handle), destructively otherwise.
     *  Sharing this is what stops a new effect from quietly acquiring
     *  different semantics from the fills. */
    async applyEffect(label, run) {
      // A message key from this file, or a caller's own words.
      const name = t(label);
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      if (!state.gpu) {
        setStatus(t(S.gpuOnlyKernel, { label: name }));
        return false;
      }
      state.busy = true;
      emit();
      let out: DecodedInfo;
      try {
        out = await run(src.handle);
      } catch (err) {
        setStatus(t(S.whatFailed, { what: name, error: errText(err) }));
        state.busy = false;
        emit();
        return false;
      }
      const layered = out.handle === src.handle;
      if (!swapSource(src, out)) return false;
      state.saveBack = null;
      if (!layered) {
        try {
          engine.selectionTransfer(out.handle);
        } catch (err) {
          host.log.debug("selection transfer failed", err);
        }
      }
      state.busy = false;
      const ok = await recomposite();
      if (ok) setStatus(t(S.applied, { label: name }));
      return ok;
    },

    async applyGradientMap(shadow, highlight) {
      return this.applyEffect(E.gradientMap, (h) =>
        engine!.applyGradientMap(h, shadow, highlight),
      );
    },

    async transformLayer(matrix, interp = "bicubic") {
      return this.applyEffect(E.freeTransform, (h) =>
        engine!.applyProjective(h, matrix, interp),
      );
    },
    async applyWarp(kind, amount, frequency = 1) {
      return this.applyEffect(
        t(E.distort, { kind: warpKindLabel(kind) }),
        (h) => engine!.applyWarp(h, kind, amount, frequency),
      );
    },
    // All six ride `applyEffect`, so they inherit the SAME journal
    // entry, status line and layered-vs-flat landing every other effect
    // has. A new effect that reached the engine directly would acquire
    // different undo semantics without anyone deciding that.
    async applyEmboss(angleDeg, height) {
      return this.applyEffect(E.emboss, (h) =>
        engine!.applyEmboss(h, angleDeg, height),
      );
    },
    async applyFindEdges(strength) {
      return this.applyEffect(E.findEdges, (h) =>
        engine!.applyFindEdges(h, strength),
      );
    },
    async applyMotionBlur(angleDeg, lengthPx) {
      return this.applyEffect(E.motionBlur, (h) =>
        engine!.applyMotionBlur(h, angleDeg, lengthPx),
      );
    },
    async applyRadialBlur(cx, cy, amount, spin) {
      return this.applyEffect(spin ? E.spinBlur : E.zoomBlur, (h) =>
        engine!.applyRadialBlur(h, cx, cy, amount, spin),
      );
    },
    async applyMosaic(cellPx) {
      return this.applyEffect(E.mosaic, (h) => engine!.applyMosaic(h, cellPx));
    },
    async applyShapeBlur(shapeHandle, radiusPx = 8, amount = 1) {
      return this.applyEffect(E.shapeBlur, (h) =>
        engine!.applyShapeBlur(h, shapeHandle, radiusPx, amount),
      );
    },
    async fillPattern(
      tileHandle,
      scale = 1,
      angleDeg = 0,
      offsetX = 0,
      offsetY = 0,
      opacity = 1,
    ) {
      return this.applyEffect(E.patternFill, (h) =>
        engine!.fillPattern(
          h,
          tileHandle,
          scale,
          angleDeg,
          offsetX,
          offsetY,
          opacity,
        ),
      );
    },
    setForeground(c) {
      state.colors = { ...state.colors, fg: [...c] };
      state.brush = { ...state.brush, color: [...c] };
      emit();
    },

    setBackground(c) {
      state.colors = { ...state.colors, bg: [...c] };
      emit();
    },

    swapColors() {
      state.colors = swapped(state.colors);
      state.brush = { ...state.brush, color: [...state.colors.fg] };
      emit();
    },

    resetColors() {
      const c = freshColors();
      api.setForeground(c.fg);
      api.setBackground(c.bg);
    },

    readColor(at, size = 1, source = "all") {
      const src = state.source;
      if (!src || !engine) return null;
      const win = sampleWindow(at, size, src.width, src.height);
      if (!win) return null;
      const active = state.layers.active;
      try {
        // "Current layer" with a stack open reads the active layer's own
        // pixels; without a stack the image IS its one layer.
        const px =
          source === "layer" && active >= 0
            ? engine.layersWindow(active, win.x, win.y, win.w, win.h)
            : engine.tile(src.handle, win.x, win.y, win.w, win.h);
        return averageRgba8(px);
      } catch (err) {
        host.log.debug("color sample failed", err);
        return null;
      }
    },

    setEyedropperOptions(o) {
      const next = { ...state.eyedropper };
      if (isSampleSize(o.size)) next.size = o.size;
      if (o.source === "layer" || o.source === "all") next.source = o.source;
      state.eyedropper = next;
      emit();
    },

    addColorSampler(at) {
      const src = state.source;
      if (!src) return null;
      if (state.samplers.length >= MAX_SAMPLERS) {
        setStatus(t(S.samplersFull, { max: MAX_SAMPLERS }));
        return null;
      }
      if (!sampleWindow(at, 1, src.width, src.height)) return null;
      const id = nextSamplerId(state.samplers);
      if (id === null) return null;
      const point: [number, number] = [Math.floor(at[0]), Math.floor(at[1])];
      state.samplers = [
        ...state.samplers,
        { id, at: point, colour: null },
      ].sort((a, b) => a.id - b.id);
      emit();
      return id;
    },

    moveColorSampler(id, at) {
      const src = state.source;
      if (!src || !sampleWindow(at, 1, src.width, src.height)) return false;
      if (!state.samplers.some((s) => s.id === id)) return false;
      const point: [number, number] = [Math.floor(at[0]), Math.floor(at[1])];
      state.samplers = state.samplers.map((s) =>
        s.id === id ? { ...s, at: point } : s,
      );
      emit();
      return true;
    },

    removeColorSampler(id) {
      if (!state.samplers.some((s) => s.id === id)) return false;
      state.samplers = state.samplers.filter((s) => s.id !== id);
      emit();
      return true;
    },

    clearColorSamplers() {
      if (state.samplers.length === 0) return;
      state.samplers = [];
      emit();
    },

    sampleColor(at, size = 1, target = "fg", source = "all") {
      const src = state.source;
      if (!src || !engine) return null;
      const [px, py] = [Math.floor(at[0]), Math.floor(at[1])];
      const read = api.readColor(at, size, source);
      // A transparent read of the current layer is "nothing there", not
      // a colour (the composite's transparency is still a colour: what
      // the frame shows through it is the document, not the image).
      const c = read && source === "layer" && read[3] === 0 ? null : read;
      if (!c) {
        if (source === "layer" && state.layers.active >= 0) {
          setStatus(t(S.sampledNothing));
        }
        return null;
      }
      if (target === "fg") api.setForeground(c);
      else api.setBackground(c);
      setStatus(
        t(size > 1 ? S.sampledAverage : S.sampled, {
          colour: toHex(c),
          x: px,
          y: py,
          size,
        }),
      );
      emit();
      return c;
    },

    sourceElement: () => sourceRef,
    colorPicker: () =>
      host.supports("widgets.colorPicker@1") ? host.widgets.ColorPicker : null,

    async commitToDocument() {
      // One at a time: two would take the same revision number. Who asks
      // while one runs waits for it, and commits what came after it.
      const asked = state.source;
      while (committing) {
        const ok = await committing;
        if (!state.uncommitted) return ok;
        if (!asked || !isOpen(asked)) return false;
      }
      const run = commitNow().finally(() => {
        if (committing === run) committing = null;
      });
      committing = run;
      return run;
    },

    discardDraft() {
      state.uncommitted = false;
      emit();
    },

    async settleEdits(leaving) {
      if (leaving) await engineIdle();
      await committing;
      if (state.uncommitted) await api.commitToDocument();
      if (!leaving) return;
      // Contents still open hold nothing to save: their picture comes back.
      if (state.smartNested !== null) await smart.closeAll(false);
      // The preview is drawn into the document on screen: it is taken out
      // while that is still this one.
      await clearLayer();
    },

    definePattern() {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      const sel = state.selection;
      const box =
        sel && sel.w > 0 && sel.h > 0
          ? sel
          : { x: 0, y: 0, w: src.width, h: src.height };
      try {
        const rgba = engine.tile(src.handle, box.x, box.y, box.w, box.h);
        const info = engine.ingestRgba8(box.w, box.h, rgba);
        if (patternHandle !== null) engine.freeImage(patternHandle);
        patternHandle = info.handle;
        state.pattern = { width: box.w, height: box.h };
        setStatus(
          t(sel && sel.w > 0 ? S.patternFromSelection : S.patternFromImage, {
            w: box.w,
            h: box.h,
          }),
        );
        emit();
        return true;
      } catch (err) {
        setStatus(t(S.definePatternFailed, { error: errText(err) }));
        emit();
        return false;
      }
    },

    async fillWithPattern(scale = 1, opacity = 1) {
      if (patternHandle === null) {
        setStatus(t(S.noPatternDefinedUseDefinePattern));
        emit();
        return false;
      }
      return api.fillPattern(patternHandle, scale, 0, 0, 0, opacity);
    },

    async shapeBlurWithPattern(radiusPx = 8) {
      if (patternHandle === null) {
        setStatus(t(S.shapeBlurUsesTheDefinedPattern));
        emit();
        return false;
      }
      return api.applyShapeBlur(patternHandle, radiusPx, 1);
    },

    async moveSelection(dx, dy, vacate = VacateMode.Transparent) {
      if (refuseLocked("position")) return false;
      return this.applyEffect(E.moveSelection, (h) =>
        engine!.applyMoveSelection(h, dx, dy, vacate),
      );
    },
    async galleryKuwahara(radiusPx, amount) {
      return this.applyEffect(E.paintDaubs, (h) =>
        engine!.galleryKuwahara(h, radiusPx, amount),
      );
    },
    async galleryPosterizeEdges(levels, edgeAmount, edgeThreshold, amount) {
      return this.applyEffect(E.posterEdges, (h) =>
        engine!.galleryPosterizeEdges(
          h,
          levels,
          edgeAmount,
          edgeThreshold,
          amount,
        ),
      );
    },
    async galleryGlowingEdges(intensity, smoothness, amount) {
      return this.applyEffect(E.glowingEdges, (h) =>
        engine!.galleryGlowingEdges(h, intensity, smoothness, amount),
      );
    },
    async galleryHalftone(cellPx, angleDeg, contrast, amount) {
      return this.applyEffect(E.halftone, (h) =>
        engine!.galleryHalftone(h, cellPx, angleDeg, contrast, amount),
      );
    },
    async galleryGrain(seed, sizePx, mono, amount) {
      return this.applyEffect(E.filmGrain, (h) =>
        engine!.galleryGrain(h, seed, sizePx, mono, amount),
      );
    },
    async galleryDiffuse(seed, radiusPx, angleDeg, anisotropy, amount) {
      return this.applyEffect(E.spatter, (h) =>
        engine!.galleryDiffuse(h, seed, radiusPx, angleDeg, anisotropy, amount),
      );
    },
    async galleryCrosshatch(angleDeg, spacingPx, strength, sets, amount) {
      return this.applyEffect(E.crosshatch, (h) =>
        engine!.galleryCrosshatch(
          h,
          angleDeg,
          spacingPx,
          strength,
          sets,
          amount,
        ),
      );
    },
    async galleryBasRelief(angleDeg, elevationDeg, height, amount) {
      return this.applyEffect(E.basRelief, (h) =>
        engine!.galleryBasRelief(h, angleDeg, elevationDeg, height, amount),
      );
    },
    async galleryThresholdInk(threshold, softness, amount) {
      return this.applyEffect(E.photocopy, (h) =>
        engine!.galleryThresholdInk(h, threshold, softness, amount),
      );
    },
    async galleryStainedGlass(seed, cellPx, border, amount) {
      return this.applyEffect(E.stainedGlass, (h) =>
        engine!.galleryStainedGlass(h, seed, cellPx, border, amount),
      );
    },
    async galleryGlass(seed, scalePx, distortion, amount) {
      return this.applyEffect(E.glass, (h) =>
        engine!.galleryGlass(h, seed, scalePx, distortion, amount),
      );
    },
    async galleryTexturizer(seed, kind, scalePx, relief, angleDeg, amount) {
      return this.applyEffect(E.texturizer, (h) =>
        engine!.galleryTexturizer(
          h,
          seed,
          kind,
          scalePx,
          relief,
          angleDeg,
          amount,
        ),
      );
    },
    async applyDespeckle(edgeThreshold, amount) {
      return this.applyEffect(E.despeckle, (h) =>
        engine!.applyDespeckle(h, edgeThreshold, amount),
      );
    },
    async applyDustScratches(radius, threshold) {
      return this.applyEffect(E.dustScratches, (h) =>
        engine!.applyDustScratches(h, radius, threshold),
      );
    },
    async offsetLayer(dx, dy, edge = EdgePolicy.Transparent) {
      if (refuseLocked("position")) return false;
      // A LINKED layer moves with its links, as one step (an exact
      // whole-pixel move engine-side).
      const row = state.layers.layers[state.layers.active];
      if (row?.link != null && edge === EdgePolicy.Transparent) {
        return layerOp(L.move, () =>
          engine!.layersTranslate(Math.round(dx), Math.round(dy)),
        );
      }
      return this.applyEffect(E.move, (h) =>
        engine!.applyOffset(h, dx, dy, edge),
      );
    },
    async offsetFilter(dx, dy) {
      return this.applyEffect(E.offset, (h) =>
        engine!.applyOffset(h, dx, dy, EdgePolicy.Wrap),
      );
    },
    async applyLensBlur(radiusPx, threshold, boost) {
      return this.applyEffect(E.lensBlur, (h) =>
        engine!.applyLensBlur(h, radiusPx, threshold, boost),
      );
    },
    async applyReduceNoise(radiusPx, sigmaRange, amount) {
      return this.applyEffect(E.reduceNoise, (h) =>
        engine!.applyReduceNoise(h, radiusPx, sigmaRange, amount),
      );
    },
    async applySmartSharpen(radiusPx, amount, threshold, clampHi) {
      return this.applyEffect(E.smartSharpen, (h) =>
        engine!.applySmartSharpen(h, radiusPx, amount, threshold, clampHi),
      );
    },
    async applySelectiveColor(range, cmyk, absolute) {
      return this.applyEffect(E.selectiveColour, (h) =>
        engine!.applySelectiveColor(h, range, cmyk, absolute),
      );
    },

    async fillSelection(req) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      // Content-aware fill is a CPU search, so it works with no device —
      // the generators do not. Gating it on WebGPU would refuse a fill
      // that has no GPU work in it.
      if (req.kind !== "contentAware" && !state.gpu) {
        setStatus(t(S.webgpuUnavailableTheGeneratorsAreGpu));
        return false;
      }
      if (req.kind === "contentAware" && !state.selection) {
        setStatus(t(S.selectTheAreaToFillFirst));
        return false;
      }
      state.busy = true;
      emit();
      let filled: { handle: number; width: number; height: number };
      try {
        filled =
          req.kind === "gradient"
            ? await engine.fillGradient(
                src.handle,
                req.gradient,
                req.c0,
                req.c1,
              )
            : req.kind === "contentAware"
              ? await engine.fillContentAware(src.handle)
              : await engine.fillNoise(
                  src.handle,
                  req.amount,
                  req.seed ?? FILL_NOISE_SEED_DEFAULT,
                );
      } catch (err) {
        setStatus(t(S.fillFailed, { error: errText(err) }));
        state.busy = false;
        emit();
        return false;
      }
      // With a layer stack bound the fill went INTO the active layer
      // (journaled) and re-composited into the SAME handle; without one
      // it is the pre-layer destructive commit (see fill.rs).
      const layerName = state.layers.layers[state.layers.active]?.name ?? null;
      const layered = filled.handle === src.handle;
      if (!swapSource(src, filled)) return false;
      state.saveBack = null;
      if (!layered) {
        // The fill is same-size, so the SELECTION is still meaningful on
        // the result — carry it over instead of making the user
        // reselect (a crop/resize swap still drops it).
        try {
          engine.selectionTransfer(filled.handle);
        } catch (err) {
          host.log.debug("selection transfer failed", err);
        }
      }
      refreshSourceReadout();
      setStatus(
        t(state.selection ? S.filledSelection : S.filledImage, {
          what:
            req.kind === "gradient"
              ? t(S.aGradient, { kind: gradientKindLabel(req.gradient) })
              : t(S.noise),
          how:
            layered && layerName
              ? t(S.onLayerUndoable, { layer: layerName })
              : t(S.destructive),
        }),
      );
      state.busy = false;
      emit();
      return true;
    },

    setLevels(l) {
      state.params = {
        ...state.params,
        levels: { ...state.params.levels, ...l },
      };
      emit();
      schedulePreview();
    },

    setCurvePoints(points, channel = "rgb") {
      if (!engine) return;
      // The identity curve [(0,0),(1,1)] clears the LUT (no curve pass).
      const isIdentityCurve =
        points.length === 2 &&
        points[0][0] === 0 &&
        points[0][1] === 0 &&
        points[1][0] === 1 &&
        points[1][1] === 1;
      const table = isIdentityCurve ? null : engine.curveLut(points);
      if (channel === "rgb") {
        state.params = { ...state.params, curveLut: table };
      } else {
        const rgb = [
          ...state.params.curveLutRgb,
        ] as AdjustParams["curveLutRgb"];
        rgb[{ r: 0, g: 1, b: 2 }[channel]] = table;
        state.params = { ...state.params, curveLutRgb: rgb };
      }
      // An armed targeted adjustment moves THIS curve next time.
      const target = state.curvesTarget;
      if (target && target.channel === channel && target.points !== points)
        state.curvesTarget = { channel, points: [...points] };
      emit();
      schedulePreview();
    },

    autoEnhance() {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return;
      }
      try {
        // Pure CPU readout (no GPU needed) — derive auto-levels + gray-world
        // WB from the histogram and merge into the SAME params the sliders
        // drive. The composite still waits for the explicit Apply.
        const a = engine.autoEnhanceParams(src.handle);
        state.params = {
          ...state.params,
          temp: a.temp,
          tint: a.tint,
          levels: {
            ...state.params.levels,
            inBlack: a.inBlack,
            inWhite: a.inWhite,
          },
        };
        emit();
        setStatus(t(S.autoEnhanceSetLevelsWhiteBalance));
      } catch (err) {
        setStatus(t(S.autoEnhanceFailed, { error: errText(err) }));
      }
    },

    cropMachine() {
      return cropMachineRef;
    },

    selectionMachine() {
      return selectionMachineRef;
    },

    refreshSelection() {
      if (!engine || !state.source) return;
      state.selection = engine.selectionStats();
      // A selection change is an undo step (ADR 470): the readout follows.
      try {
        state.history = engine.layersHistory();
      } catch (err) {
        host.log.debug("history readout failed", err);
      }
      emit();
    },

    followCanvasOps(frameId, from, to, ops) {
      keptHere.current.follow(frameId, from, to, ops);
    },

    liveSelection(frameId, record) {
      const src = state.source;
      if (!engine || !src || src.elementId !== frameId) {
        const kept = keptHere.current.on(frameId, record);
        if (kept)
          return {
            width: kept.width,
            height: kept.height,
            coverage: kept.coverage.slice(),
          };
        if (keptHere.current.has(frameId))
          return {
            refused: `the image of ${frameId} has changed since its selection was made (a crop, a canvas resize or another edit moved its pixels); select again`,
          };
        return {
          refused: !src
            ? `no image is open in the editor and no selection was made on ${frameId}, so there is no selection`
            : `the editor's open image is ${src.elementId ?? "an import"}, and no selection was made on ${frameId}`,
        };
      }
      if (!engine.selectionStats())
        return { refused: "nothing is selected in the editor" };
      return {
        width: src.width,
        height: src.height,
        coverage: engine.selectionCoverageBytes().slice(),
      };
    },

    selectAll() {
      if (!engine || !state.source) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      try {
        engine.selectionSelectAll();
      } catch (err) {
        setStatus(t(S.selectAllFailed, { error: errText(err) }));
        return false;
      }
      api.refreshSelection();
      setStatus(t(S.selectedAllAdjustmentsApplyToThe));
      return true;
    },

    deselect() {
      if (!engine || !state.source) return false;
      engine.selectionClear();
      api.refreshSelection();
      setStatus(t(S.deselectedAdjustmentsApplyToTheWhole));
      return true;
    },

    invertSelection() {
      if (!engine || !state.source) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      try {
        engine.selectionInvert();
      } catch (err) {
        setStatus(t(S.invertSelectionFailed, { error: errText(err) }));
        return false;
      }
      api.refreshSelection();
      setStatus(t(S.selectionInverted));
      return true;
    },

    featherSelection(sigma = FEATHER_SIGMA_DEFAULT) {
      if (!engine || !state.source) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      try {
        engine.selectionFeather(sigma);
      } catch (err) {
        // The honest miss: feather needs an explicit selection.
        setStatus(t(S.featherFailed, { error: errText(err) }));
        return false;
      }
      api.refreshSelection();
      setStatus(t(S.feathered, { sigma }));
      return true;
    },

    async resizeTo(w, h, filter, ppi) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingToResizeIngestAnImage));
        return false;
      }
      discardStroke();
      let wh: { width: number; height: number };
      try {
        // Image Size over the whole layer stack, in place on the same
        // handle: every layer and mask resampled (GPU), smart objects
        // re-rendered from their sources; one undo step.
        engine.layersOpen(src.handle);
        wh = await engine.layersResample(w, h, filter);
      } catch (err) {
        setStatus(t(S.resizeFailed, { error: errText(err) }));
        emit();
        return false;
      }
      if (!adoptCanvasExtent(src, wh)) return false;
      if (ppi !== undefined) state.ppi = ppi;
      if (state.dialog?.kind === "imageSize") state.dialog = null;
      setStatus(
        t(S.resampled, {
          width: wh.width,
          height: wh.height,
          filter,
        }),
      );
      emit();
      return true;
    },

    brushMachine() {
      return brushMachineRef;
    },

    selectionFromChannel(channel) {
      const src = state.source;
      if (!engine || !src) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      try {
        engine.selectionFromChannel(src.handle, channel, "replace");
      } catch (err) {
        // The engine names the channel it refused; a generic failure
        // would hide a typo'd channel behind "could not select".
        setStatus(t(S.channelSelectionFailed, { error: errText(err) }));
        return false;
      }
      api.refreshSelection();
      setStatus(t(S.fromChannel, { channel }));
      return true;
    },

    async selectionToPath(threshold = 128, tolerance = 0.5) {
      const src = state.source;
      if (!engine || !src) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      if (!state.selection) {
        setStatus(t(S.nothingSelectedSelectARegionFirst));
        return false;
      }
      const contours = engine.selectionToPaths(threshold, tolerance);
      if (contours.length === 0) {
        // A selection that exists but covers nothing at this threshold is
        // a real state, and raising the threshold is the fix — so say
        // which threshold produced nothing rather than "no paths".
        setStatus(t(S.nothingTraced, { threshold }));
        return false;
      }
      // Image px → page pt, through the SAME fit the paint tools use, so
      // a traced path lands exactly on top of what it traced.
      const here = home;
      const fit = await resolveFrameFit(here, src, "selectionToPath");
      if (!fit) {
        setStatus(t(S.theFrameSGeometryCouldNot));
        return false;
      }
      let inserted = 0;
      let lastError: string | null = null;
      for (const contour of contours) {
        // Straight segments: each anchor's handles sit ON the anchor,
        // which is how a bezier path expresses a corner. Fitting curves
        // to a traced staircase would invent smoothness the mask does
        // not have — so `smooth: false`, and the Pen is right there for
        // anyone who wants curves.
        const anchors = contour.points.map((pt) => {
          const [x, y] = imageToPage(fit, pt);
          return {
            anchor: [x, y] as [number, number],
            left: [x, y] as [number, number],
            right: [x, y] as [number, number],
          };
        });
        try {
          // `MutationOutcome` is a discriminated union and a REFUSAL is a
          // resolved value, not a throw — so truthiness proves nothing.
          // Counting on it once produced "Traced 1 path" over a document
          // that had gained no path at all.
          const outcome = await here.document.mutate({
            op: "insertPath",
            args: {
              pageId: fit.pageId,
              anchors,
              open: false,
              smooth: false,
            },
          });
          if (outcome.applied) {
            inserted += 1;
          } else {
            // In words (the panel kit's refusalText): an engine error is an
            // object, and String() made it "[object Object]".
            lastError =
              outcome.error == null
                ? t(S.hostRefusedInsert)
                : refusalText(outcome.error);
            host.log.debug("path insert refused", outcome.error);
          }
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          host.log.debug("path insert failed", err);
        }
      }
      if (inserted === 0) {
        setStatus(
          lastError
            ? t(S.pathInsertRefusedBecause, { error: lastError })
            : t(S.pathInsertRefused),
        );
        return false;
      }
      const holes = contours.filter((c) => !c.outer).length;
      setStatus(
        t(S.traced, { count: inserted }) +
          (holes > 0 ? ` ${t(S.tracedHoles, { count: holes })}` : ""),
      );
      return true;
    },

    async selectionFromPath() {
      const src = state.source;
      if (!engine || !src) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      const picked = host.selection
        .get()
        .filter((i) => elementIdOf(i) !== src.elementId);
      if (picked.length !== 1) {
        setStatus(t(S.selectExactlyOneVectorElementOther));
        return false;
      }
      let result;
      try {
        result = await home.document.pathAnchors(picked[0]);
      } catch (err) {
        setStatus(t(S.pathReadFailed, { error: errText(err) }));
        return false;
      }
      if (!result || result.anchors.length < 3) {
        // A rectangle can legitimately carry NO PathGeometry, which the
        // contract documents as "nothing to draw" — reporting that is
        // more useful than an error the designer cannot act on.
        setStatus(t(S.thatElementExposesNoPathWith));
        return false;
      }
      const fit = await resolveFrameFit(home, src, "selectionFromPath");
      if (!isOpen(src)) return false;
      if (!fit) {
        setStatus(t(S.theImageFrameSGeometryCould));
        return false;
      }
      // Flatten each cubic segment. A fixed subdivision is honest here:
      // the target is a PIXEL mask, so more than a pixel's worth of
      // precision buys nothing and the cost is bounded.
      const flat: Array<[number, number]> = [];
      const a = result.anchors;
      for (let i = 0; i < a.length; i += 1) {
        const cur = a[i];
        const nxt = a[(i + 1) % a.length];
        flat.push(pageToImage(fit, cur.anchor as [number, number]));
        const straight =
          cur.anchor[0] === cur.right[0] &&
          cur.anchor[1] === cur.right[1] &&
          nxt.anchor[0] === nxt.left[0] &&
          nxt.anchor[1] === nxt.left[1];
        if (straight) continue;
        for (let step = 1; step < CURVE_STEPS; step += 1) {
          const t = step / CURVE_STEPS;
          flat.push(
            pageToImage(
              fit,
              evalCubic(cur.anchor, cur.right, nxt.left, nxt.anchor, t),
            ),
          );
        }
      }
      try {
        engine.selectionSetPolygon(flat, "replace");
      } catch (err) {
        setStatus(t(S.pathSelectionFailed, { error: errText(err) }));
        return false;
      }
      api.refreshSelection();
      setStatus(t(S.fromPath, { anchors: a.length, points: flat.length }));
      return true;
    },

    setType(p) {
      state.type = { ...state.type, ...p };
      emit();
      // The Character and Paragraph panels act on the active TYPE layer
      // too (WP5.10): the whole layer takes the new setting.
      const active = state.layers.layers[state.layers.active];
      if (active?.kind === "type" && engine) {
        const session = state.typeEdit?.session;
        void api.editTypeLayer(
          active.index,
          (src) => applyTypeSettings(src, p),
          session,
        );
      }
    },

    async paintText([x, y], text, family, sizePx) {
      const src = state.source;
      if (!engine || !src) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      if (!host.supports("assets.fonts@1")) {
        // PROBED, not assumed. Without the probe an unwired asset door
        // and a font the document does not carry look identical, and
        // they need different sentences.
        setStatus(t(S.thisHostServesNoFontsAssets));
        return false;
      }
      // The STYLE axis rides the same door — the contract has taken
      // `style?` all along, so this needed no SDK change. Null asks for
      // the family's default face.
      const face = await host.assets.getFontFace(
        family,
        state.type.style ?? undefined,
      );
      if (!isOpen(src)) return false;
      if (!face) {
        const asked = state.type.style ? ` ${state.type.style}` : "";
        setStatus(t(S.noFontBytes, { face: `${family}${asked}` }));
        return false;
      }
      // WHAT CAME BACK, not what was asked for. A host may resolve a
      // request for Bold to the family's regular face, and a designer
      // who typed Bold and got Regular should be told rather than left
      // to notice. `face.style` is the host's own answer.
      const resolvedStyle = face.style ?? null;
      const styleDrift =
        state.type.style !== null &&
        resolvedStyle !== null &&
        resolvedStyle.toLowerCase() !== state.type.style.toLowerCase();
      state.busy = true;
      emit();
      let missing = 0;
      try {
        // CASE is applied to the STRING, before shaping — it is a
        // different text, not a different rendering, and shaping the
        // mapped string is what makes locale-aware casing (and the
        // ligatures that follow from it) come out right.
        const cased =
          state.type.textCase === "upper"
            ? text.toUpperCase()
            : state.type.textCase === "lower"
              ? text.toLowerCase()
              : text;
        missing = await engine.textPaint(
          src.handle,
          face.bytes,
          cased,
          sizePx,
          x,
          y,
          state.brush.color,
          state.type.trackingPerMille,
          // The wasm reads non-positive as AUTO, so null passes through
          // as 0 rather than needing a second parameter to mean "unset".
          state.type.leadingPx ?? 0,
          state.type.baselineShiftPx,
          // PERCENT here, MULTIPLE across the boundary — converted once,
          // at the seam, rather than letting two units travel together.
          state.type.hScalePct / 100,
          state.type.vScalePct / 100,
          state.type.skewDeg,
          state.type.underline ? 1 : 0,
          state.type.strikethrough ? 1 : 0,
          state.type.ligatures ? 1 : 0,
          state.type.align === "center"
            ? 1
            : state.type.align === "right"
              ? 2
              : 0,
        );
      } catch (err) {
        setStatus(t(S.typeFailed, { error: errText(err) }));
        state.busy = false;
        emit();
        return false;
      }
      if (!isOpen(src)) return false;
      refreshSourceReadout();
      state.busy = false;
      setStatus(
        missing > 0
          ? t(S.typeMissingGlyphs, { family, count: missing })
          : styleDrift
            ? t(S.typeStyleDrift, {
                family,
                style: state.type.style ?? "",
                used: resolvedStyle ?? "",
              })
            : t(S.typeSet, {
                face: resolvedStyle ? `${family} ${resolvedStyle}` : family,
              }),
      );
      return true;
    },

    setCloneSource([x, y]) {
      const aligned = state.cloneSource?.aligned ?? true;
      state.cloneSource = { x, y, aligned };
      // The anchor belongs to the Clone Source panel's active source.
      retouch.onAnchor(x, y);
      setStatus(t(S.cloneSourceSet, { x: Math.round(x), y: Math.round(y) }));
    },

    setTone(patch) {
      state.tone = { ...state.tone, ...patch };
      state.tone.exposure = Math.min(1, Math.max(0, state.tone.exposure));
      emit();
    },

    setCloneAligned(aligned) {
      state.cloneSource = state.cloneSource
        ? { ...state.cloneSource, aligned }
        : null;
      emit();
    },

    setBrushParams(p) {
      const was = JSON.stringify(state.brush);
      state.brush = { ...state.brush, ...p };
      // The brush paints the FOREGROUND: one colour, two names for it.
      if (p.color) state.colors = { ...state.colors, fg: [...p.color] };
      // A moved setting means the brush is no longer the preset applied.
      state.brushPreset = null;
      if (JSON.stringify(state.brush) !== was) state.brushPresetActive = null;
      emit();
    },

    async loadBrushLibrary(name, bytes) {
      const eng = await ensureEngine();
      if (!eng) {
        setStatus(t(S.theImageEngineCouldNotStart));
        return false;
      }
      let library: BrushLibraryInfo;
      try {
        library = eng.abrPresets(bytes);
      } catch (e) {
        // The reader's message names WHAT it refused (legacy version,
        // bad signature); a generic "could not load" would throw that
        // away. "Not an .abr" and "an .abr with no presets" are
        // different answers and the panel shows both.
        setStatus(`${name}: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
      state.brushLibrary = library;
      state.brushLibraryName = name;
      state.brushPreset = null;
      const warned = library.warnings.length;
      setStatus(
        t(S.brushLibrary, { name, count: library.presetCount }) +
          (library.sampleCount > 0
            ? t(S.sampledTips, { count: library.sampleCount })
            : "") +
          (warned > 0 ? t(S.readerWarnings, { count: warned }) : ""),
      );
      return true;
    },

    applyBrushPreset(index) {
      const preset = state.brushLibrary?.presets.find((p) => p.index === index);
      if (!preset) {
        setStatus(t(S.noSuchBrushPreset));
        return false;
      }
      // Apply only what the engine's tip HAS. Everything else is
      // reported rather than silently dropped — a designer who picks a
      // 45°-angled elliptical brush and gets a circle should be told.
      const patch: Partial<BrushParams> = {};
      const unapplied: string[] = [];
      if (preset.diameter !== null && preset.diameterUnit === "#Pxl") {
        patch.size = Math.max(1, Math.round(preset.diameter));
      } else if (preset.diameter !== null) {
        unapplied.push(
          t(S.diameterIn, { unit: preset.diameterUnit ?? t(S.unknownUnit) }),
        );
      }
      if (preset.hardness !== null) {
        patch.hardness = Math.min(1, Math.max(0, preset.hardness));
      } else {
        // A sampled tip's softness lives in its BITMAP, which this
        // engine does not stamp; saying so beats leaving the previous
        // brush's hardness silently in force.
        unapplied.push(t(S.noHardness));
      }
      if (preset.spacing !== null && preset.spacingEnabled !== false) {
        patch.spacing = Math.max(0.01, preset.spacing);
      } else if (preset.spacing !== null) {
        unapplied.push(t(S.spacingDisabled));
      }
      if (preset.roundness !== null && Math.abs(preset.roundness - 1) > 0.001) {
        unapplied.push(t(S.roundnessCircular));
      }
      if (preset.angle !== null && Math.abs(preset.angle) > 0.001) {
        unapplied.push(t(S.angleCircular));
      }
      state.brush = { ...state.brush, ...patch };
      state.brushPreset = index;
      setStatus(
        unapplied.length > 0
          ? t(S.brushPresetPartial, {
              name: preset.name,
              list: unapplied.join("; "),
            })
          : t(S.brushPreset, { name: preset.name }),
      );
      return true;
    },

    setBrushDynamics(patch) {
      state.dynamics = patchDynamics(state.dynamics, patch);
      state.brushPresetActive = null;
      emit();
    },

    setPaintToolOptions(tool, patch) {
      state.paintTools = {
        ...state.paintTools,
        [tool]: { ...state.paintTools[tool], ...patch },
      };
      emit();
    },

    async defineBrushPreset(name) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(BS.defineNeedsImage));
        return false;
      }
      let tip;
      try {
        tip = engine.brushTipFromSelection(src.handle);
      } catch (err) {
        setStatus(t(BS.defineFailed, { error: errText(err) }));
        return false;
      }
      const id = nextPresetId(state.brushPresets);
      const n = state.brushPresets.filter((p) => p.source === "defined").length;
      const presetName = name?.trim() || untitledName(n + 1);
      const dynamics = cloneDynamics(state.dynamics);
      dynamics.bitmap = { id, ...tip };
      const preset: UserBrushPreset = {
        id,
        name: presetName,
        source: "defined",
        params: {
          size: Math.max(tip.width, tip.height),
          hardness: state.brush.hardness,
          spacing: 0.25,
          opacity: state.brush.opacity,
          flow: state.brush.flow,
        },
        dynamics,
      };
      state.brushPresets = addPreset(state.brushPresets, preset);
      api.applyUserPreset(id);
      setStatus(
        t(BS.defined, { name: presetName, w: tip.width, h: tip.height }),
      );
      return true;
    },

    saveBrushPreset(name) {
      const p = presetFromBrush(
        state.brushPresets,
        state.brush,
        state.dynamics,
        name,
      );
      state.brushPresets = addPreset(state.brushPresets, p);
      state.brushPresetActive = p.id;
      setStatus(t(BS.saved, { name: p.name }));
      return p.id;
    },

    applyUserPreset(id) {
      const p = state.brushPresets.find((x) => x.id === id);
      if (!p) {
        setStatus(t(BS.noSuchPreset));
        return false;
      }
      const { params, dynamics } = applyPreset(p, state.dynamics);
      state.brush = { ...state.brush, ...params };
      state.dynamics = dynamics;
      state.brushPresetActive = id;
      state.brushPreset = null;
      setStatus(t(BS.applied, { name: p.name }));
      return true;
    },

    renameBrushPreset(id, name) {
      state.brushPresets = renamePreset(state.brushPresets, id, name);
      emit();
    },

    deleteBrushPreset(id) {
      state.brushPresets = deletePreset(state.brushPresets, id);
      if (state.brushPresetActive === id) state.brushPresetActive = null;
      emit();
    },

    moveBrushPreset(from, to) {
      state.brushPresets = movePreset(state.brushPresets, from, to);
      emit();
    },

    async importBrushPresets() {
      if (!host.supports("shell.pickFile@1")) {
        setStatus(t(S.thisHostWiresNoFilePicker));
        return false;
      }
      const picked = await host.shell.pickFile({ accept: [".abr", ".json"] });
      const file = picked[0];
      if (!file) {
        setStatus(t(BS.importChosenNothing));
        return false;
      }
      if (file.name.toLowerCase().endsWith(".json")) {
        try {
          const text = new TextDecoder().decode(file.bytes);
          let list = state.brushPresets;
          for (const p of deserializePresets(text)) {
            const id = nextPresetId(list);
            list = addPreset(list, {
              ...p,
              id,
              source: "imported",
              dynamics: p.dynamics.bitmap
                ? { ...p.dynamics, bitmap: { ...p.dynamics.bitmap, id } }
                : p.dynamics,
            });
          }
          const count = list.length - state.brushPresets.length;
          state.brushPresets = list;
          setStatus(t(BS.importedJson, { count, name: file.name }));
          return true;
        } catch (err) {
          setStatus(
            t(BS.importFailed, { name: file.name, error: errText(err) }),
          );
          return false;
        }
      }
      return await importAbrPresets(file.name, file.bytes);
    },

    async exportBrushPresets(format) {
      if (!host.supports("shell.saveFile@1")) {
        setStatus(t(BS.exportNoSaver));
        return false;
      }
      let bytes: Uint8Array;
      let name: string;
      try {
        if (format === "json") {
          bytes = new TextEncoder().encode(
            serializePresets(state.brushPresets),
          );
          name = "brush-presets.json";
        } else {
          const eng = await ensureEngine();
          if (!eng) {
            setStatus(t(BS.noEngine));
            return false;
          }
          bytes = exportAbr(eng, state.brushPresets);
          name = "brush-presets.abr";
        }
      } catch (err) {
        setStatus(t(BS.exportFailed, { error: errText(err) }));
        return false;
      }
      const ok = await host.shell.saveFile({
        suggestedName: name,
        bytes,
        mimeType:
          format === "json" ? "application/json" : "application/octet-stream",
      });
      setStatus(
        ok
          ? t(format === "json" ? BS.exportedJson : BS.exportedAbr, { name })
          : t(BS.exportDeclined),
      );
      return ok;
    },

    async magicErase(point) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingToPaintOnIngestA));
        return false;
      }
      if (refuseLocked("erase")) return false;
      if (!state.gpu) {
        setStatus(t(S.webgpuUnavailablePaintingIsGpuOnly));
        return false;
      }
      const o = state.paintTools.magicEraser;
      const x = Math.floor(point[0]);
      const y = Math.floor(point[1]);
      let painted;
      try {
        painted = await engine.magicErase(src.handle, x, y, o);
      } catch (err) {
        setStatus(t(BS.magicEraseFailed, { error: errText(err) }));
        return false;
      }
      if (!swapSource(src, painted)) return false;
      state.saveBack = null;
      refreshSourceReadout();
      if (src.elementId) await api.apply();
      setStatus(t(BS.magicErased, { x, y }));
      return true;
    },

    historyReading: readHistory,

    clickRegion(tool, at) {
      const src = state.source;
      const [x, y] = [Math.floor(at[0]), Math.floor(at[1])];
      if (!src || !engine || x < 0 || y < 0) return null;
      if (x >= src.width || y >= src.height) return null;
      const erase = tool === "magicEraser";
      if (lockReason(state.layers, erase ? "erase" : "pixels")) return null;
      const o = state.paintTools.magicEraser;
      const { tolerance, contiguous } = erase ? o : state.wand;
      const from = !erase ? "target" : o.sampleAll ? "composite" : "layer";
      return engine.floodRegion(src.handle, x, y, tolerance, contiguous, from);
    },

    async brushBegin(tool, opts) {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingToPaintOnIngestA));
        return false;
      }
      // Refused with the reason before anything is asked of the engine: a
      // locked layer, and a History brush with nothing to paint from.
      if (refuseLocked(ERASING_TOOLS.includes(tool) ? "erase" : "pixels"))
        return false;
      if (HISTORY_TOOLS.includes(tool)) {
        const { refusal } = readHistory();
        if (refusal) {
          setStatus(refusal);
          return false;
        }
      }
      if (!state.gpu) {
        // No CPU blend path ships (spec §6) — the dab composite IS a
        // registered WGSL dispatch.
        setStatus(t(S.webgpuUnavailablePaintingIsGpuOnly));
        return false;
      }
      if (state.strokeActive) return false;
      // A sampling tool with no anchor would paint NOTHING and look
      // broken, so it declines with the instruction instead. Photoshop
      // says the same thing in a modal; this says it in the status line.
      if (SAMPLING_TOOLS.includes(tool) && !state.cloneSource) {
        setStatus(t(S.altClickToSetTheClone));
        return false;
      }
      try {
        // The colour replacement tool paints through its MODE (hue,
        // saturation, colour or luminosity) instead of the brush's blend.
        engine.brushBegin(
          src.handle,
          tool,
          tool === "color-replace"
            ? { ...state.brush, blend: state.paintTools.colorReplace.mode }
            : state.brush,
        );
        if (SAMPLING_TOOLS.includes(tool) && state.cloneSource) {
          // BEFORE the first extend: the offset is fixed at the first
          // dab, and an anchor arriving later would be ignored silently.
          engine.brushSetSource(
            state.cloneSource.x,
            state.cloneSource.y,
            state.cloneSource.aligned,
          );
        }
        if (TONE_TOOLS.includes(tool)) engine.brushSetTone(state.tone);
        configureStroke(engine, tool, opts?.smoothingRadiusPx ?? 0);
        // WP5.8 — the Clone Source panel / healing options: sample mode,
        // transform, offset, diffusion, spot type.
        const sampling = retouch.strokeSampling(
          tool,
          state.cloneSource?.aligned ?? true,
        );
        if (sampling) await engine.brushSetSampling(sampling);
        if (!isOpen(src)) return false;
      } catch (err) {
        setStatus(t(S.paintFailed, { error: errText(err) }));
        return false;
      }
      state.strokeActive = true;
      state.strokeStats = null;
      // Resolve the preview frame ONCE — a geometry read per pointer
      // sample would put an async round-trip inside the drag.
      strokeTarget = src.elementId;
      if (!strokeTarget) {
        const ids = host.selection.get();
        strokeTarget = ids.length === 1 ? elementIdOf(ids[0]) : null;
        if (strokeTarget) src.elementId = strokeTarget;
      }
      const box = strokeTarget ? await frameBox(strokeTarget) : null;
      if (!isOpen(src)) return false;
      strokeBox = box;
      if (!strokeTarget) {
        // The stroke still paints into the engine image — say why nothing
        // shows on the canvas rather than letting it look broken.
        setStatus(t(S.paintingIntoTheEngineImageSelect));
      }
      emit();
      return true;
    },

    async brushExtend(sample) {
      const src = state.source;
      if (!src || !engine || !state.strokeActive) return false;
      let rgba: Uint8Array;
      try {
        rgba =
          sample.tiltX !== undefined || sample.tiltY !== undefined
            ? await engine.brushExtendPen({
                x: sample.x,
                y: sample.y,
                pressure: sample.pressure,
                tiltX: sample.tiltX ?? 0,
                tiltY: sample.tiltY ?? 0,
                rotation: sample.rotation ?? 0,
                wheel: sample.wheel ?? 1,
              })
            : await engine.brushExtend(sample.x, sample.y, sample.pressure);
      } catch (err) {
        setStatus(t(S.paintFailed, { error: errText(err) }));
        discardStroke();
        emit();
        return false;
      }
      if (!isOpen(src)) return false;
      state.strokeStats = engine.brushStats();
      // The LIVE preview is the painted pixels themselves — NOT the
      // adjust chain's output. The chain is a function of the source, so
      // re-running it per sample would double the GPU work in the middle
      // of a drag; the committed Apply (which brushCommit triggers) puts
      // the adjusted composite back. Stated in the panel.
      if (strokeTarget && strokeBox) {
        // Only the dabs' rectangle crosses when the host takes tiles.
        const patched = await submitDirty(
          strokeTarget,
          rgba,
          src.width,
          src.height,
        );
        if (!patched)
          await submitLayer(
            strokeTarget,
            rgba,
            src.width,
            src.height,
            strokeBox,
          );
      }
      emit();
      return true;
    },

    async brushCommit() {
      const src = state.source;
      if (!src || !engine || !state.strokeActive) return false;
      const dabs = state.strokeStats?.dabs ?? 0;
      const layerName = state.layers.layers[state.layers.active]?.name ?? null;
      let painted: { handle: number; width: number; height: number };
      try {
        // An Aligned clone carries this stroke's offset to the next one.
        if (state.cloneSource?.aligned)
          retouch.afterStroke(engine.brushSourceOffset());
        painted = await engine.brushCommit();
        if (!isOpen(src)) return false;
      } catch (err) {
        setStatus(t(S.paintCommitFailed, { error: errText(err) }));
        discardStroke();
        emit();
        return false;
      }
      state.strokeActive = false;
      state.strokeStats = null;
      strokeTarget = null;
      strokeBox = null;
      brushMachineRef?.cancel();
      // With a layer stack bound the engine wrote the stroke INTO the
      // active layer (journaled) and re-composited into the SAME handle
      // — so there is nothing to swap and the old handle must NOT be
      // freed. Without one it is the pre-layer destructive commit.
      const layered = painted.handle === src.handle;
      if (!swapSource(src, painted)) return false;
      state.saveBack = null;
      if (!layered) {
        // Same size, so the SELECTION is still meaningful on the result.
        try {
          engine.selectionTransfer(painted.handle);
        } catch (err) {
          host.log.debug("selection transfer failed", err);
        }
      }
      refreshSourceReadout();
      // Put the ADJUSTED composite back over the raw stroke preview.
      if (src.elementId) await api.apply();
      const where = layerName
        ? t(S.intoLayer, { layer: layerName })
        : t(S.intoEngineImage);
      setStatus(
        t(S.painted, { count: dabs, where }) +
          t(layered ? S.paintedUndoable : S.paintedDestructive) +
          (state.history?.dropped
            ? ` ${t(S.historyWindow, {
                steps: t(S.steps, { count: state.history.depth }),
                dropped: t(S.olderEdits, { count: state.history.dropped }),
              })}`
            : ""),
      );
      return true;
    },

    // ── THE LAYER GRAPH ─────────────────────────────────────────────

    async addLayer(name = "") {
      const ok = await layerOp(E.addLayer, () => engine!.layerAdd(name));
      if (ok) {
        const l = state.layers.layers[state.layers.active];
        setStatus(t(S.layerAdded, { name: l?.name ?? name }));
      }
      return ok;
    },

    duplicateLayer(index) {
      return layerOp(E.duplicateLayer, () => engine!.layerDuplicate(index));
    },

    async removeLayer(index) {
      const name = state.layers.layers[index]?.name ?? t(S.layerN, { index });
      const ok = await layerOp(E.removeLayer, () => engine!.layerRemove(index));
      if (ok) {
        setStatus(t(S.layerRemoved, { name }));
      }
      return ok;
    },

    reorderLayer(from, to) {
      return layerOp(E.reorderLayers, () => engine!.layerReorder(from, to));
    },

    setActiveLayer(index) {
      if (!engine || !state.source) return false;
      try {
        engine.layerSetActive(index);
      } catch (err) {
        setStatus(t(S.selectLayerFailed, { error: errText(err) }));
        return false;
      }
      refreshLayers();
      const row = state.layers.layers[index];
      const params = row ? adjustmentParams.get(row.id) : undefined;
      if (row && row.kind === "adjustment" && params) {
        if (!state.editingAdjustment) paramsBeforeBinding = state.params;
        state.editingAdjustment = { index, id: row.id };
        state.params = structuredClone(params);
        setStatus(t(S.editingAdjustment, { name: row.name }));
      } else if (state.editingAdjustment) {
        state.editingAdjustment = null;
        state.params = paramsBeforeBinding ?? freshIdentityParams();
        paramsBeforeBinding = null;
      }
      emit();
      return true;
    },

    setLayerVisible(index, visible) {
      return layerOp(E.layerVisibility, () =>
        engine!.layerSetVisible(index, visible),
      );
    },

    setLayerOpacity(index, opacity) {
      return layerOp(E.layerOpacity, () =>
        engine!.layerSetOpacity(index, opacity),
      );
    },

    setLayerBlend(index, blend) {
      return layerOp(E.layerBlend, () => engine!.layerSetBlend(index, blend));
    },

    async layerMaskFromSelection(index) {
      if (!engine || !state.source) return false;
      try {
        engine.layerMaskFromSelection(index);
      } catch (err) {
        // The engine refuses with no selection rather than attaching an
        // all-one mask that would look like success and mask nothing.
        setStatus(t(S.layerMaskFailed, { error: errText(err) }));
        return false;
      }
      return finishMaskEdit();
    },

    async setLayerMaskEnabled(index, enabled) {
      if (!engine || !state.source) return false;
      try {
        engine.layerSetMaskEnabled(index, enabled);
      } catch (err) {
        setStatus(t(S.layerMaskToggleFailed, { error: errText(err) }));
        return false;
      }
      return finishMaskEdit();
    },

    async setLayerClipped(index, clipped) {
      if (!engine || !state.source) return false;
      try {
        engine.layerSetClipped(index, clipped);
      } catch (err) {
        setStatus(t(S.clipFailed, { error: errText(err) }));
        return false;
      }
      return finishMaskEdit();
    },

    async groupLayers(from, to, name = "Group") {
      if (!engine || !state.source) return false;
      try {
        engine.layersGroup(from, to, name);
      } catch (err) {
        // The engine's refusal names its reason (out of range, already
        // grouped) — a generic message would hide which.
        setStatus(t(S.groupFailed, { error: errText(err) }));
        return false;
      }
      return finishMaskEdit();
    },

    async ungroupLayers(id) {
      if (!engine || !state.source) return false;
      try {
        engine.layersUngroup(id);
      } catch (err) {
        setStatus(t(S.ungroupFailed, { error: errText(err) }));
        return false;
      }
      return finishMaskEdit();
    },

    async setGroupVisible(id, visible) {
      return groupEdit(() => engine!.layerSetGroupVisible(id, visible));
    },
    async setGroupOpacity(id, opacity) {
      return groupEdit(() => engine!.layerSetGroupOpacity(id, opacity));
    },
    async setGroupName(id, name) {
      return groupEdit(() => engine!.layerSetGroupName(id, name));
    },
    async setGroupBlend(id, blend) {
      return groupEdit(() => engine!.layerSetGroupBlend(id, blend));
    },
    async setGroupPassThrough(id, passThrough) {
      return groupEdit(() => engine!.layerSetGroupPassThrough(id, passThrough));
    },

    async makeLayerSmart(index) {
      if (!engine || !state.source) return false;
      try {
        engine.layerMakeSmart(index);
      } catch (err) {
        setStatus(t(S.convertToSmartObjectFailed, { error: errText(err) }));
        return false;
      }
      refreshLayers();
      emit();
      // Converting alone changes no pixel, so there is nothing to
      // re-composite — unlike a mask edit.
      return true;
    },

    async renderLayerSmart(index, scale) {
      const src = state.source;
      if (!engine || !src) return false;
      state.busy = true;
      emit();
      try {
        await engine.layerRenderSmart(index, scale);
        if (!isOpen(src)) return false;
      } catch (err) {
        setStatus(t(S.smartReRenderFailed, { error: errText(err) }));
        state.busy = false;
        emit();
        return false;
      }
      state.busy = false;
      const ok = await finishMaskEdit();
      if (ok) {
        setStatus(
          `Re-rendered from the preserved source at ${Math.round(scale * 100)}% — ` +
            "scaling a smart object never loses the original.",
        );
      }
      return ok;
    },

    async addLayerMask(index, revealAll) {
      if (!engine || !state.source) return false;
      try {
        engine.layerAddMask(index, revealAll);
      } catch (err) {
        setStatus(t(S.addLayerMaskFailed, { error: errText(err) }));
        return false;
      }
      const ok = await finishMaskEdit();
      if (ok) {
        setStatus(t(revealAll ? S.maskRevealAll : S.maskHideAll));
      }
      return ok;
    },

    setEditTarget(index, target) {
      if (!engine || !state.source) return false;
      try {
        engine.layerSetEditTarget(index, target);
      } catch (err) {
        setStatus(t(S.editTargetFailed, { error: errText(err) }));
        return false;
      }
      refreshLayers();
      emit();
      return true;
    },

    async clearLayerMask(index) {
      if (!engine || !state.source) return false;
      try {
        engine.layerClearMask(index);
      } catch (err) {
        setStatus(t(S.layerMaskClearFailed, { error: errText(err) }));
        return false;
      }
      return finishMaskEdit();
    },

    setLayerLocked(index, locked) {
      // A lock changes no pixel, so it does not re-composite.
      if (!engine || !state.source) return false;
      try {
        engine.layerSetLocked(index, locked);
      } catch (err) {
        setStatus(t(S.layerLockFailed, { error: errText(err) }));
        return false;
      }
      refreshLayers();
      emit();
      return true;
    },

    setLayerName(index, name) {
      if (!engine || !state.source) return false;
      try {
        engine.layerSetName(index, name);
      } catch (err) {
        setStatus(t(S.renameFailed, { error: errText(err) }));
        return false;
      }
      refreshLayers();
      emit();
      return true;
    },

    async addAdjustmentLayer() {
      if (!engine || !state.source) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      state.busy = true;
      emit();
      try {
        const at = engine.layersAddAdjustment("", state.params);
        const id = engine.layers().layers[at]?.id;
        if (id !== undefined)
          adjustmentParams.set(id, structuredClone(state.params));
      } catch (err) {
        // Identity is the common refusal, and it is honest: a row that
        // adjusts nothing would just be clutter that looks like work.
        setStatus(t(S.adjustmentLayerFailed, { error: errText(err) }));
        state.busy = false;
        emit();
        return false;
      }
      state.busy = false;
      const ok = await finishMaskEdit();
      if (ok) {
        setStatus(t(S.adjustmentLayerAddedItTransformsEverything));
      }
      return ok;
    },

    // ── Photoshop layer parity (WP5.3) ───────────────────────────

    async addAdjustmentLayerOf(kind) {
      const ok = await layerOp(L.newAdjustmentLayer, () => {
        engine!.layerAddTypedAdjustment(kind, "", [], [], "", true);
      });
      if (ok) setStatus(t(L.adjustmentAdded, { name: activeLayerName() }));
      return ok;
    },

    setTypedAdjustment(index, values, cube = [], label = "") {
      const kind = state.layers.layers[index]?.adjustKind;
      return layerOp(L.adjustment, () => {
        if (!kind) throw new Error(`layer ${index} is not an adjustment layer`);
        engine!.layerSetTypedAdjustment(index, kind, values, cube, label);
      });
    },

    layerParams(index) {
      if (!engine || !state.source) return null;
      try {
        const p = engine.layerParams(index);
        return p.adjustment || p.fill ? p : null;
      } catch (err) {
        host.log.debug("layer params failed", err);
        return null;
      }
    },

    async addFillLayer(kind) {
      const src = state.source;
      if (!engine || !src) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      if (!state.gpu) {
        setStatus(t(S.gpuOnlyKernel, { label: t(L.newFillLayer) }));
        return false;
      }
      const rgb = (c: Rgba01) => [c[0] * 255, c[1] * 255, c[2] * 255];
      const { fg, bg } = state.colors;
      let values: number[];
      let tile = -1;
      if (kind === "solid") values = rgb(fg);
      else if (kind === "gradient")
        values = [0, 90, 100, 0, 0, 0, 2, 0, ...rgb(fg), 1, ...rgb(bg)];
      else {
        if (patternHandle === null) {
          setStatus(t(L.noPatternForFill));
          return false;
        }
        values = [100, 0];
        tile = patternHandle;
      }
      state.busy = true;
      emit();
      try {
        await engine.layerAddFill(kind, values, tile, "", true);
        if (!isOpen(src)) return false;
      } catch (err) {
        state.busy = false;
        setStatus(
          t(S.whatFailed, { what: t(L.newFillLayer), error: errText(err) }),
        );
        refreshLayers();
        emit();
        return false;
      }
      state.busy = false;
      const ok = await recomposite();
      if (ok) setStatus(t(L.fillAdded, { name: activeLayerName() }));
      return ok;
    },

    async setFillLayer(index, kind, values) {
      return layerOpAsync(L.fillLayer, () =>
        engine!.layerSetFill(index, kind, values, -1),
      );
    },

    rasterizeLayer(index) {
      if (state.typeEdit?.index === index) api.endTypeEdit();
      return layerOp(L.rasterize, () => engine!.layerRasterize(index));
    },

    // ── TYPE LAYERS (WP5.10) ──
    async addTypeLayer(frame, text) {
      const image = state.source;
      if (!engine || !image) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return null;
      }
      lastTypePoint = [frame.x, frame.y];
      const body = text ?? (state.type.text || t(L.typePlaceholder));
      const src = sourceFromTypeState(
        state.type,
        state.brush.color,
        frame,
        body,
      );
      const pageId = await storyPage();
      if (!isOpen(image)) return null;
      if (!pageId) {
        setStatus(t(L.noStoryDoor));
        return null;
      }
      state.busy = true;
      emit();
      let index: number;
      try {
        const render =
          (await renderTypeSource(host, pageId, src)) ?? emptyRender(src);
        if (!isOpen(image)) return null;
        index = await engine.layerAddType(JSON.stringify(src), render, "");
        if (!isOpen(image)) return null;
        refreshLayers();
      } catch (err) {
        if (!isOpen(image)) return null;
        state.busy = false;
        setStatus(
          t(S.whatFailed, { what: t(L.newTypeLayer), error: errText(err) }),
        );
        refreshLayers();
        emit();
        return null;
      }
      state.busy = false;
      await recomposite();
      if (!isOpen(image)) return null;
      setStatus(t(L.typeAdded, { name: activeLayerName() }));
      api.beginTypeEdit(index);
      return index;
    },

    typeLayerSource(index) {
      if (!engine) return null;
      try {
        return (engine.layerTypeSource(index)?.source as TypeSource) ?? null;
      } catch {
        return null;
      }
    },

    async editTypeLayer(index, edit, session) {
      const current = api.typeLayerSource(index);
      const image = state.source;
      if (!engine || !current || !image) {
        setStatus(t(L.notATypeLayer));
        return false;
      }
      const next = edit(structuredClone(current));
      next.runs = fitRuns(next.runs, next.text);
      const pageId = await storyPage();
      if (!isOpen(image)) return false;
      if (!pageId) {
        setStatus(t(L.noStoryDoor));
        return false;
      }
      return layerOpAsync(L.editType, async () => {
        const render =
          (await renderTypeSource(host, pageId, next)) ?? emptyRender(next);
        if (!isOpen(image)) return;
        await engine!.layerSetType(
          index,
          JSON.stringify(next),
          render,
          session ?? "",
        );
        // The rows now (the composite that follows may decline without a
        // GPU; the layer changed either way).
        refreshLayers();
      });
    },

    beginTypeEdit(index) {
      const src = api.typeLayerSource(index);
      if (!src) {
        setStatus(t(L.notATypeLayer));
        return false;
      }
      typeSessionCounter += 1;
      const sessionId = `edit-${typeSessionCounter}`;
      state.typeEdit = { index, session: sessionId, text: src.text, fit: null };
      emit();
      void resolveFrameFit(host, state.source, "type overlay").then((fit) => {
        if (state.typeEdit?.session !== sessionId) return;
        state.typeEdit = { ...state.typeEdit, fit };
        emit();
      });
      return true;
    },

    async setTypeEditText(text) {
      const edit = state.typeEdit;
      if (!edit) return false;
      state.typeEdit = { ...edit, text };
      emit();
      return typeTextWrites();
    },

    endTypeEdit() {
      if (!state.typeEdit) return;
      state.typeEdit = null;
      emit();
    },

    async setTypeWarp(warp, index) {
      const i = index ?? state.layers.active;
      return api.editTypeLayer(i, (src) => ({ ...src, warp: { ...warp } }));
    },

    async refreshTypeLayers() {
      if (!engine) return 0;
      let n = 0;
      for (const row of state.layers.layers) {
        if (row.kind !== "type" || !row.typeStale) continue;
        if (await api.editTypeLayer(row.index, (src) => src)) n++;
      }
      return n;
    },

    async paintTextIntoLayer() {
      const src = state.source;
      if (!src) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      const at = lastTypePoint ?? [src.width / 2, src.height / 2];
      return api.paintText(
        at,
        state.type.text || t(L.typePlaceholder),
        state.type.family,
        state.type.sizePx,
      );
    },

    setLayerFillOpacity(index, fill) {
      return layerOp(L.fillOpacity, () =>
        engine!.layerSetFillOpacity(index, fill),
      );
    },

    setLayerBlendIf(index, sliders) {
      return layerOp(L.blendIf, () => engine!.layerSetBlendIf(index, sliders));
    },

    setLayerKnockout(index, knockout) {
      return layerOp(L.knockout, () =>
        engine!.layerSetKnockout(index, knockout),
      );
    },

    setLayerLocks(index, locks) {
      const row = state.layers.layers[index];
      if (!row) return false;
      // A lock changes no pixel, so it does not re-composite.
      return quietLayerEdit(L.lock, () =>
        engine!.layerSetLocks(
          index,
          locks.pixels ?? row.locked,
          locks.transparency ?? row.locks.transparency,
          locks.position ?? row.locks.position,
          locks.all ?? row.locks.all,
        ),
      );
    },

    setLayerColor(index, color) {
      return quietLayerEdit(L.colorLabel, () =>
        engine!.layerSetColor(index, color),
      );
    },

    setGroupColor(id, color) {
      return quietLayerEdit(L.colorLabel, () =>
        engine!.groupSetColor(id, color),
      );
    },

    linkLayers(indices) {
      return quietLayerEdit(L.link, () => {
        engine!.layersLink(indices);
      });
    },

    unlinkLayer(index) {
      return quietLayerEdit(L.unlink, () => engine!.layerUnlink(index));
    },

    mergeDown() {
      return layerOpAsync(L.mergeDown, () => engine!.layersMergeDown());
    },
    mergeVisible() {
      return layerOpAsync(L.mergeVisible, () => engine!.layersMergeVisible());
    },
    stampVisible() {
      return layerOpAsync(L.stampVisible, () => engine!.layersStampVisible());
    },
    flattenImage() {
      return layerOpAsync(L.flatten, () => engine!.layersFlatten());
    },
    async mergeGroup(id) {
      const gid = id ?? state.layers.layers[state.layers.active]?.group ?? null;
      if (gid === null) {
        setStatus(t(L.noGroup));
        return false;
      }
      return layerOpAsync(L.mergeGroup, () => engine!.layersMergeGroup(gid));
    },
    layerViaCopy() {
      return layerOp(L.viaCopy, () => {
        engine!.layerVia(false);
      });
    },
    layerViaCut() {
      return layerOp(L.viaCut, () => {
        engine!.layerVia(true);
      });
    },

    newLayerComp(name = "", record = {}) {
      return quietLayerEdit(L.newComp, () => {
        engine!.compNew(
          name,
          record.visibility ?? true,
          record.position ?? true,
          record.appearance ?? true,
        );
      });
    },
    updateLayerComp(id) {
      return quietLayerEdit(L.updateComp, () => engine!.compUpdate(id));
    },
    async applyLayerComp(id) {
      const name = state.layers.comps.find((c) => c.id === id)?.name ?? "";
      const ok = await layerOp(L.applyComp, () => engine!.compApply(id));
      if (ok) setStatus(t(L.compApplied, { name }));
      return ok;
    },
    deleteLayerComp(id) {
      return quietLayerEdit(L.deleteComp, () => engine!.compDelete(id));
    },
    renameLayerComp(id, name) {
      return quietLayerEdit(L.renameComp, () => engine!.compRename(id, name));
    },

    alignLayers(edge, to = "canvas") {
      return moveOp(L.align, () => engine!.layersAlign(edge, to));
    },
    distributeLayers(axis) {
      return moveOp(L.distribute, () => engine!.layersDistribute(axis));
    },

    setLayerFilter(patch) {
      state.layerFilter = { ...state.layerFilter, ...patch };
      emit();
    },

    async openLayerStyle(pane = "blending", index) {
      if (!engine || !state.source || state.layers.layers.length === 0) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      if (openFilter()) void cancelFilter();
      const at = index ?? state.layers.active;
      if (pane !== "blending") {
        const style = api.layerStyle(at) ?? emptyStyle();
        if (!effectEnabled(style, pane)) {
          const pattern =
            pane === "patternOverlay"
              ? (api.stylePattern() ?? undefined)
              : undefined;
          // The effect is added whether or not the composite can be
          // redrawn here (a realm without WebGPU still edits the style).
          try {
            engine.layerSetStyle(
              at,
              setEffectEnabled(style, pane, true, pattern),
            );
          } catch (err) {
            setStatus(
              t(S.whatFailed, { what: t(L.layerStyle), error: errText(err) }),
            );
            refreshLayers();
            emit();
            return false;
          }
          await recomposite();
        }
      }
      state.dialog = { kind: "layerStyle", index: at, pane };
      refreshLayers();
      emit();
      return true;
    },

    setLayerStylePane(pane) {
      if (state.dialog?.kind !== "layerStyle") return;
      state.dialog = { ...state.dialog, pane };
      emit();
    },

    openStyleDialog(kind) {
      if (!engine || !state.source || state.layers.layers.length === 0) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      if (openFilter()) void cancelFilter();
      state.dialog =
        kind === "globalLight"
          ? { kind }
          : { kind, index: state.layers.active };
      emit();
      return true;
    },

    layerStyle(index) {
      if (!engine || !state.source) return null;
      try {
        return engine.layerStyle(index);
      } catch {
        return null;
      }
    },

    setLayerStyle(index, style) {
      return layerOp(style ? L.layerStyle : L.clearLayerStyle, () =>
        engine!.layerSetStyle(index, style),
      );
    },

    setLayerStyleOptions(index, opts) {
      return layerOp(L.blendingOptions, () =>
        engine!.layerSetStyleOptions(index, styleOptionsBits(opts)),
      );
    },

    copyLayerStyle() {
      const style = api.layerStyle(state.layers.active);
      if (!style) {
        setStatus(t(S.noLayerStyleToCopy));
        emit();
        return false;
      }
      state.styleClipboard = style;
      setStatus(t(S.layerStyleCopied));
      emit();
      return true;
    },

    pasteLayerStyle() {
      const style = state.styleClipboard;
      if (!style) {
        setStatus(t(S.noLayerStyleToPaste));
        emit();
        return Promise.resolve(false);
      }
      const active = state.layers.active;
      const link = state.layers.layers[active]?.link ?? null;
      const targets = state.layers.layers
        .map((l, i) =>
          i === active || (link !== null && l.link === link) ? i : -1,
        )
        .filter((i) => i >= 0);
      return layerOp(L.pasteLayerStyle, () =>
        engine!.layersPasteStyle(targets, style),
      );
    },

    clearLayerStyle() {
      const at = state.layers.active;
      if (!api.layerStyle(at)) {
        setStatus(t(S.noLayerStyleToClear));
        emit();
        return Promise.resolve(false);
      }
      return api.setLayerStyle(at, null);
    },

    setGlobalLight(angle, altitude) {
      return layerOp(L.globalLight, () =>
        engine!.setGlobalLight(angle, altitude),
      );
    },

    scaleEffects(percent) {
      const at = state.layers.active;
      return layerOp(L.scaleEffects, () =>
        engine!.layerScaleEffects(at, percent),
      );
    },

    setEffectsVisible(on) {
      const at = state.layers.active;
      const row = state.layers.layers[at];
      const next = on ?? !(row?.styleOn ?? false);
      return layerOp(next ? L.showEffects : L.hideEffects, () =>
        engine!.layerSetEffectsVisible(at, next),
      );
    },

    applyStylePreset(name) {
      const preset = state.stylePresets.find((p) => p.name === name);
      if (!preset) {
        setStatus(t(S.noSuchStylePreset, { name }));
        emit();
        return Promise.resolve(false);
      }
      return api.setLayerStyle(state.layers.active, cloneStyle(preset.style));
    },

    saveStylePreset(name) {
      const style = api.layerStyle(state.layers.active);
      const trimmed = name.trim();
      if (!style || trimmed === "") {
        setStatus(t(S.noLayerStyleToCopy));
        emit();
        return false;
      }
      const kept = state.stylePresets.filter(
        (p) => p.name !== trimmed || p.builtIn,
      );
      state.stylePresets = [
        ...kept,
        {
          id: freshId("style", kept),
          name: trimmed,
          style: cloneStyle(style),
        },
      ];
      emit();
      return true;
    },

    deleteStylePreset(name) {
      const before = state.stylePresets.length;
      state.stylePresets = state.stylePresets.filter(
        (p) => p.builtIn || p.name !== name,
      );
      emit();
      return state.stylePresets.length !== before;
    },

    stylePattern() {
      if (!engine || patternHandle === null || !state.pattern) return null;
      const { width, height } = state.pattern;
      try {
        const rgba = engine.tile(patternHandle, 0, 0, width, height);
        engine.defineStylePattern(STYLE_PATTERN_NAME, rgba, width, height);
        return { name: STYLE_PATTERN_NAME, id: STYLE_PATTERN_NAME };
      } catch (err) {
        host.log.debug("style pattern failed", err);
        return null;
      }
    },

    openBlendingOptions(index) {
      if (!state.source || state.layers.layers.length === 0) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      if (openFilter()) void cancelFilter();
      state.dialog = {
        kind: "blendingOptions",
        index: index ?? state.layers.active,
      };
      emit();
      return true;
    },

    async bakeAdjustToLayer() {
      const src = state.source;
      if (!engine || !src) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      state.busy = true;
      emit();
      try {
        await engine.layersBakeAdjust(state.params);
        if (!isOpen(src)) return false;
      } catch (err) {
        // Identity, a locked layer, or no device — the engine's reason.
        setStatus(t(S.bakeFailed, { error: errText(err) }));
        state.busy = false;
        emit();
        return false;
      }
      const name =
        state.layers.layers[state.layers.active]?.name ?? t(S.theActiveLayer);
      state.busy = false;
      // The chain is now IN the pixels, so the panel returns to identity
      // — leaving the sliders up would apply it a second time on Apply.
      state.params = freshIdentityParams();
      state.saveBack = null;
      const ok = await recomposite();
      if (ok) {
        setStatus(t(S.baked, { name }));
      }
      return ok;
    },

    undo() {
      return historyStep(true);
    },

    async undoSteps(n) {
      let ok = true;
      for (let i = 0; i < n && ok; i++) ok = await historyStep(true);
      return ok;
    },

    async redoSteps(n) {
      let ok = true;
      for (let i = 0; i < n && ok; i++) ok = await historyStep(false);
      return ok;
    },

    redo() {
      return historyStep(false);
    },

    brushCancel() {
      if (!state.strokeActive) return;
      discardStroke();
      setStatus(t(S.strokeCancelledTheEnginePixelsAre));
      // The frame is still showing the abandoned preview; put the
      // committed composite back.
      if (state.compositedFrame && state.source?.elementId) void api.apply();
      else emit();
    },

    async commitCrop() {
      const src = state.source;
      if (!src || !engine || !cropMachineRef) {
        setStatus(t(S.nothingToCropIngestAPlaced));
        return false;
      }
      discardStroke();
      // Read before the commit: adopting the new extent rebuilds the
      // machine (angle 0).
      const angle = cropMachineRef.state().angle;
      let wh: { width: number; height: number };
      try {
        // Over the whole layer stack, in place on the same handle: every
        // layer and mask is cut (and at a non-zero angle straightened
        // first, geom.rotate_bilinear), as ONE undo step that keeps the
        // history. The selection is dropped, as Photoshop's crop does.
        engine.layersOpen(src.handle);
        wh = await cropMachineRef.commit(engine);
      } catch (err) {
        setStatus(t(S.cropFailed, { error: errText(err) }));
        emit();
        return false;
      }
      if (!adoptCanvasExtent(src, wh)) return false;
      if (src.elementId) await api.apply();
      setStatus(
        angle !== 0
          ? t(S.croppedStraightened, {
              width: wh.width,
              height: wh.height,
              angle,
            })
          : t(S.cropped, { width: wh.width, height: wh.height }),
      );
      emit();
      return true;
    },

    async apply() {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedSelectAnImageFrame));
        return false;
      }
      // An import targets the currently selected frame at Apply time.
      let target = src.elementId;
      if (!target) {
        const ids = host.selection.get();
        target = ids.length === 1 ? elementIdOf(ids[0]) : null;
        if (!target) {
          setStatus(t(S.selectTheTargetFrameToComposite));
          return false;
        }
        src.elementId = target;
      }
      const surface = scene();
      if (!surface) {
        setStatus(t(S.noSceneChannelRenderingScenelayer1));
        return false;
      }
      if (!state.gpu && !isIdentity(state.params)) {
        setStatus(t(S.webgpuUnavailableOnlyTheIdentityComposite));
        return false;
      }

      state.busy = true;
      setStatus(t(S.adjusting));
      try {
        const rgba = await engine.adjust(src.handle, state.params);
        const box = isOpen(src) && (await frameBox(target));
        if (!box || !isOpen(src)) return false;
        await submitLayer(target, rgba, src.width, src.height, box);
        if (!isOpen(src)) return false;
        // The engine masked the chain by the bound selection (if any) —
        // say so, honestly.
        setStatus(
          t(state.selection ? S.compositedMasked : S.composited, {
            width: src.width,
            height: src.height,
          }),
        );
        return true;
      } catch (err) {
        if (isOpen(src)) setStatus(t(S.adjustFailed, { error: errText(err) }));
        return false;
      } finally {
        if (isOpen(src)) state.busy = false;
        emit();
      }
    },

    claimTiles() {
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return false;
      }
      // An import claims the frame it was (or will be) composited into; a
      // selection ingest already carries its frame.
      let target = src.elementId;
      if (!target) {
        const ids = host.selection.get();
        target = ids.length === 1 ? elementIdOf(ids[0]) : null;
        if (!target) {
          setStatus(t(S.selectTheFrameToClaimTiles));
          return false;
        }
        src.elementId = target;
      }
      if (!host.supports("rendering.resourceProvider@1")) {
        setStatus(t(S.hostServesNoTileResourceRendering));
        return false;
      }
      releaseTiles();
      // The provider reads the LIVE handle on each pull — a re-ingest of
      // the same frame is picked up without re-claiming.
      const claim = claimImageTiles(
        host,
        {
          elementId: target,
          handle: src.handle,
          width: src.width,
          height: src.height,
        },
        engine,
        () => (state.source ? state.source.handle : null),
      );
      tileClaim = {
        elementId: target,
        dispose: () => claim.dispose(),
        bump: () => claim.bump(),
      };
      setStatus(t(S.tilesClaimed, { width: src.width, height: src.height }));
      return true;
    },

    tilesClaimed() {
      return tileClaim !== null;
    },

    async reset() {
      state.params = freshIdentityParams();
      state.saveBack = null;
      cropMachineRef?.reset(
        state.source?.width ?? 0,
        state.source?.height ?? 0,
      );
      await clearLayer();
      setStatus(t(S.resetInFramePreviewCleared));
    },

    dispose() {
      disposed = true;
      if (settleTimer) clearTimeout(settleTimer);
      dropFilterDialog();
      selectionSub.dispose();
      for (const sub of documentSubs) sub?.dispose();
      keptHere.dispose();
      discardStroke();
      releaseTiles();
      // K-3 — terminate the decode pool's workers (the host ALSO
      // auto-terminates them on bundle dispose; this is the explicit,
      // earlier teardown, and terminate is idempotent).
      decodePool?.dispose();
      decodePool = null;
      if (patternHandle !== null && engine) engine.freeImage(patternHandle);
      patternHandle = null;
      freeSource();
      // The host tears the scene surface down (contribute-tracked); its
      // dispose clears every submitted layer.
      listeners.clear();
    },
  };
  return api;
}
