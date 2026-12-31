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

// TYPED COMMANDS (ADR 323) — the typed twin of every paged.draw command
// a caller other than the editor can meaningfully run.
//
// A twin carries the SAME id as its untyped command (that is what
// plugin-cli counts as "typed"), a struct `args` schema the registry
// validates BEFORE anything runs, and a handler that lowers the args to
// the untyped payload and calls the untyped handler itself (looked up in
// src/command-registry.ts) — one implementation, no second copy to drift.
//
// CONVENTIONS:
//   · `targets: [frame refs]` — the objects to act on. Most draw commands
//     act on the SELECTION, so a non-empty list SELECTS those objects
//     first (the Illustrator scripting model: select, then run); `[]`, the
//     default, = act on the current selection.
//   · a recipe / library id (`style`, `symbol`, `repeat`, …) takes the
//     bare id or the object address; `""`, the default, = resolve from the
//     selection.
//   · what a command cannot do without is required (the sizes of a shape, a
//     cut, a colour); a name, a page and a switch have the default a menu
//     would use; the settings of a trace and a brush may be left out, and
//     mean what the engine says then (`maybe`).
//   · `select*` commands answer the selection they made, as addresses.
//   · library-only verbs (rename / delete a graphic style or symbol) run
//     through `host.objects` instead, so they are ONE undo step — the
//     untyped versions are container writes nothing can undo.
// NOT twinned: the ten Path Options "…" commands. They raise a panel and
// mutate nothing — a typed caller sets the parameters in the args of the
// command the panel would run. They stay in the untyped baseline.

import type {
  BundleHost,
  ElementId,
  StructField,
  TypedCommandContribution,
  ValueType,
} from "@paged-media/plugin-api";
import {
  fromElementId,
  parseAddress,
  toElementId,
} from "@paged-media/plugin-sdk";

import { NOTHING_NAMED, orRefused } from "../commands/drawing";
import { commandHandler } from "../command-registry";
import type {
  ArcParams,
  PolarGridParams,
  RectGridParams,
  SpiralParams,
} from "../commands/insert-shapes";
import { SYMBOL_REGISTRATIONS } from "../commands/symbols";
import type { FlareParams } from "../commands/star-flare";
import {
  FLIP_PATH_EFFECTS,
  PATH_TYPE_ALIGNMENTS,
} from "../commands/text-on-path";
import type { TraceOptions } from "../trace-engine";
import { TRACE_PRESET_IDS } from "../commands/trace-presets";
import { RECOLOR_WAYS } from "../commands/recolor";
import { GENERATIVE_ROUTES } from "../commands/generative";
import { WARP_STYLES } from "../commands/envelope";
import { HARMONY_RULES } from "@paged-media/vector-geometry";
import { LIQUIFY_KINDS } from "@paged-media/vector-tools";
import {
  BOOL,
  COLOR,
  DEG,
  INT,
  LEN,
  NUM,
  POINT,
  REFS,
  TEXT,
  bareIdOf,
  enumOf,
} from "./shared";
import { hostHere, isOnScreen } from "../open-document";

const C = "media.paged.draw.command";

type Fields = Record<string, StructField>;

/** A field that may be left out, and what it is then. */
const or = (type: ValueType, value: unknown): StructField => ({
  ...type,
  default: value,
});
/** Fields that may be left out: nothing is filled in. */
const maybe = (fields: Record<string, ValueType>): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, { ...v, optional: true }]),
  );
/** A name the command thinks of itself, a page it takes from its targets. */
const ANY = or(TEXT, "");
const OFF = or(BOOL, false);

/** One twin, as data (the manifest view) plus how it lowers. */
export interface TwinSpec {
  id: string;
  title: string;
  fields: Fields;
  /** args → the untyped payload (default: every field but `targets`,
   *  `""` ids dropped, renamed by `rename`). */
  payload?: (args: Record<string, unknown>) => unknown;
  rename?: Record<string, string>;
  /** The id-valued fields and the object kind each names. */
  ids?: Record<string, string>;
  result?: ValueType;
  /** It has something to do without targets. */
  alone?: true;
  /** What a call must name: an editor's menu means the chosen one. */
  needs?: string;
}

const T: Fields = { targets: or(REFS, []) };
const SELECTION_RESULT: ValueType = REFS;

const titleOf = (id: string): string => {
  const name = id.slice(C.length + 1);
  const words = name.replace(/([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Every field of a params interface, typed (exhaustive by construction). */
const FLARE: Record<keyof FlareParams, StructField> = {
  cx: LEN,
  cy: LEN,
  centreRadius: LEN,
  haloScale: NUM,
  rays: INT,
  rayLength: LEN,
  rings: INT,
  endX: LEN,
  endY: LEN,
  ringRadius: LEN,
};
const ARC: Record<keyof ArcParams, StructField> = {
  cx: LEN,
  cy: LEN,
  rx: LEN,
  ry: LEN,
  startAngleDeg: DEG,
  sweepDeg: DEG,
  closed: OFF,
};
const SPIRAL: Record<keyof SpiralParams, StructField> = {
  cx: LEN,
  cy: LEN,
  r0: LEN,
  decay: NUM,
  turns: NUM,
  segmentsPerTurn: INT,
};
const RECT_GRID: Record<keyof RectGridParams, StructField> = {
  x: LEN,
  y: LEN,
  width: LEN,
  height: LEN,
  rows: INT,
  cols: INT,
};
const POLAR_GRID: Record<keyof PolarGridParams, StructField> = {
  cx: LEN,
  cy: LEN,
  r: LEN,
  rings: INT,
  radials: INT,
};
const TRACE: Record<keyof TraceOptions, ValueType> = {
  mode: enumOf(["color", "bw", "centerline"]),
  pathMode: enumOf(["spline", "polygon"]),
  colorPrecision: INT,
  filterSpeckle: INT,
  layerDifference: INT,
  bwThreshold: INT,
  ignoreWhite: BOOL,
  cornerThresholdDeg: DEG,
  segmentLength: NUM,
  spliceThresholdDeg: DEG,
  maxIterations: INT,
  maxRegions: INT,
  maxTracePixels: INT,
  stacked: BOOL,
  maxColors: INT,
  grayscale: BOOL,
};
/** The trace's preset and live flag (WP6.6) beside its options. */
const TRACE_EXTRA: Record<string, ValueType> = {
  preset: enumOf(TRACE_PRESET_IDS),
  live: BOOL,
};
const CAP = or(enumOf(["butt", "round", "square"]), "butt");
const JOIN = or(enumOf(["miter", "round", "bevel"]), "miter");
const MITER = or(NUM, 4);

/** A selection-driven twin with no parameters. */
const sel = (name: string): TwinSpec => ({
  id: `${C}.${name}`,
  title: titleOf(`${C}.${name}`),
  fields: T,
});
const twin = (
  name: string,
  fields: Fields,
  extra: Partial<TwinSpec> = {},
): TwinSpec => ({
  id: `${C}.${name}`,
  title: titleOf(`${C}.${name}`),
  fields,
  ...extra,
});

/** Recipe verbs: `{ <field>: id }` → `{ <payloadKey>: id }`. */
const STYLES: ValueType = { kind: "list", of: TEXT };
/** A payload whose styles are bare ids, named as an address or as one. */
const ofStyles = (args: Record<string, unknown>) => ({
  ...args,
  styles: (args.styles as string[]).map((s) => bareIdOf(s, "graphicStyle")),
});
const recipeVerb = (
  name: string,
  field: string,
  kind: string,
  key: string,
  more: Fields = {},
  extra: Partial<TwinSpec> = {},
) =>
  twin(
    name,
    { [field]: ANY, ...more },
    {
      ids: { [field]: kind },
      rename: { [field]: key },
      ...(kind === "symbol" ? { needs: field } : {}),
      ...extra,
    },
  );

export const TWINS: readonly TwinSpec[] = [
  // Gradient fills — presets on the selection (stroke dashes and corners are
  // the host's).
  ...["fillGradientLinear", "fillGradientRadial"].map(sel),
  // Path ops (the v30 kernels) — full parameters.
  twin("outlineStroke", {
    ...T,
    width: LEN,
    cap: CAP,
    join: JOIN,
    miterLimit: MITER,
  }),
  twin("offsetPath", { ...T, delta: LEN, join: JOIN, miterLimit: MITER }),
  twin("simplifyPath", { ...T, tolerance: LEN, cornerAngle: DEG }),
  // Endpoints / direction / outlines / transform.
  ...[
    "joinEndpoints",
    "closePath",
    "averageEndpoints",
    "reversePathDirection",
    "createOutlines",
  ].map(sel),
  // Compound paths (Pathfinder is the host's).
  ...["makeCompoundPath", "releaseCompoundPath"].map(sel),
  // Graphic styles.
  twin("saveGraphicStyle", { ...T, name: ANY }),
  recipeVerb("applyGraphicStyle", "style", "graphicStyle", "styleId", T),
  recipeVerb("redefineGraphicStyle", "style", "graphicStyle", "styleId", T),
  sel("breakGraphicStyleLink"),
  recipeVerb("renameGraphicStyle", "style", "graphicStyle", "styleId", {
    name: TEXT,
  }),
  recipeVerb("deleteGraphicStyle", "style", "graphicStyle", "styleId"),
  // Draw ADR 367 — the library's import / export / merge.
  twin("importGraphicStyles", { json: TEXT }),
  twin(
    "exportGraphicStyles",
    { styles: or(STYLES, []), save: OFF },
    { payload: ofStyles },
  ),
  twin(
    "mergeGraphicStyles",
    { styles: STYLES, name: ANY },
    { payload: ofStyles },
  ),
  // Symbols.
  twin("defineSymbol", {
    ...T,
    name: ANY,
    registration: or(enumOf(SYMBOL_REGISTRATIONS), "center"),
  }),
  recipeVerb("placeSymbolInstance", "symbol", "symbol", "symbolId", {
    x: LEN,
    y: LEN,
  }),
  recipeVerb("redefineSymbol", "symbol", "symbol", "symbolId", T),
  sel("breakSymbolLink"),
  sel("resetSymbolTransform"),
  // WP6.8 (draw ADR 365) — engine symbols: Replace Symbol on the selected
  // instances, and Symbol Options (name; 9-slice insets, [] removes them).
  recipeVerb("replaceSymbol", "symbol", "symbol", "symbolId", T),
  recipeVerb("symbolOptions", "symbol", "symbol", "symbolId", {
    name: TEXT,
    nineSlice: { kind: "list", of: LEN },
  }),
  recipeVerb("renameSymbol", "symbol", "symbol", "symbolId", { name: TEXT }),
  recipeVerb("deleteSymbol", "symbol", "symbol", "symbolId"),
  // Live paint.
  twin("makeLivePaintGroup", { ...T, name: ANY }),
  recipeVerb("fillLivePaintFace", "group", "livePaint", "groupId", {
    faces: { kind: "list", of: TEXT },
    fill: COLOR,
  }),
  recipeVerb("regenerateLivePaint", "group", "livePaint", "groupId"),
  recipeVerb(
    "selectLivePaintFaces",
    "group",
    "livePaint",
    "groupId",
    {
      faces: { kind: "list", of: TEXT },
      edges: { kind: "list", of: TEXT },
    },
    { result: SELECTION_RESULT },
  ),
  recipeVerb("deleteLivePaintFace", "group", "livePaint", "groupId", {
    faces: { kind: "list", of: TEXT },
  }),
  recipeVerb("releaseLivePaint", "group", "livePaint", "groupId"),
  recipeVerb("paintLivePaintEdge", "group", "livePaint", "groupId", {
    edges: { kind: "list", of: TEXT },
    stroke: COLOR,
    weight: LEN,
  }),
  recipeVerb("setLivePaintGapSize", "group", "livePaint", "groupId", {
    size: LEN,
  }),
  recipeVerb("closeLivePaintGap", "group", "livePaint", "groupId", {
    gap: ANY,
  }),
  // Type on a path (protocol 58).
  twin(
    "attachTextToPath",
    {
      ...T,
      story: TEXT,
      pathTypeAlignment: or(
        enumOf(PATH_TYPE_ALIGNMENTS),
        PATH_TYPE_ALIGNMENTS[0],
      ),
      flipPathEffect: or(enumOf(FLIP_PATH_EFFECTS), FLIP_PATH_EFFECTS[0]),
    },
    { rename: { story: "storyId" }, ids: { story: "" } },
  ),
  sel("detachTextFromPath"),
  // Select same.
  { ...sel("selectSameFill"), result: SELECTION_RESULT },
  { ...sel("selectSameStroke"), result: SELECTION_RESULT },
  twin(
    "selectSameStrokeWeight",
    { ...T, tolerance: LEN },
    { result: SELECTION_RESULT },
  ),
  { ...sel("selectSameOpacity"), result: SELECTION_RESULT },
  { ...sel("selectSameBlendMode"), result: SELECTION_RESULT },
  { ...sel("selectSameAppearance"), result: SELECTION_RESULT },
  { ...sel("selectSameGraphicStyle"), result: SELECTION_RESULT },
  { ...sel("selectSameSymbolInstance"), result: SELECTION_RESULT },
  { ...sel("selectSameShapeKind"), result: SELECTION_RESULT },
  twin(
    "globalEdit",
    { ...T, tolerance: LEN, anySize: OFF },
    { result: SELECTION_RESULT },
  ),
  // Insert shapes — the generators' full parameters.
  twin("insertArc", ARC),
  twin("insertSpiral", SPIRAL),
  twin("insertRectGrid", RECT_GRID),
  twin("insertPolarGrid", POLAR_GRID),
  // Pattern fields.
  twin("makePatternFromSelection", { ...T, name: ANY }),
  recipeVerb("editPatternField", "pattern", "pattern", "patternId"),
  recipeVerb(
    "selectPatternTiles",
    "pattern",
    "pattern",
    "patternId",
    { includeSources: OFF },
    { result: SELECTION_RESULT },
  ),
  recipeVerb("deletePatternTiles", "pattern", "pattern", "patternId"),
  recipeVerb("releasePatternField", "pattern", "pattern", "patternId"),
  // WP6.9 — save the field as an engine pattern swatch; the result is the
  // swatch id (`Pattern/…`).
  recipeVerb(
    "savePatternSwatch",
    "pattern",
    "pattern",
    "patternId",
    { name: ANY, exit: OFF },
    { result: TEXT },
  ),
  // Repeats.
  twin("makeRadialRepeat", { ...T, name: ANY }),
  twin("makeGridRepeat", { ...T, name: ANY }),
  twin("makeMirrorRepeat", { ...T, name: ANY }),
  recipeVerb("updateRepeat", "repeat", "repeat", "repeatId"),
  recipeVerb(
    "selectRepeatInstances",
    "repeat",
    "repeat",
    "repeatId",
    { includeSources: OFF },
    { result: SELECTION_RESULT },
  ),
  recipeVerb("expandRepeat", "repeat", "repeat", "repeatId"),
  recipeVerb("releaseRepeat", "repeat", "repeat", "repeatId"),
  // Blends.
  twin("blendSelected", { ...T, name: ANY }),
  recipeVerb("updateBlend", "blend", "blend", "blendId"),
  recipeVerb("replaceBlendSpine", "blend", "blend", "blendId", T),
  recipeVerb("reverseBlendSpine", "blend", "blend", "blendId"),
  recipeVerb("reverseBlendFrontToBack", "blend", "blend", "blendId"),
  recipeVerb(
    "selectBlendObjects",
    "blend",
    "blend",
    "blendId",
    { which: enumOf(["keys", "steps", "spine", "all"]) },
    { result: SELECTION_RESULT },
  ),
  recipeVerb("expandBlend", "blend", "blend", "blendId"),
  recipeVerb("releaseBlend", "blend", "blend", "blendId"),
  // Objects on a path.
  twin("makeObjectsOnPath", { ...T, name: ANY }),
  recipeVerb("updateObjectsOnPath", "onPath", "objectsOnPath", "onPathId"),
  recipeVerb(
    "selectObjectsOnPath",
    "onPath",
    "objectsOnPath",
    "onPathId",
    { which: enumOf(["objects", "path", "all"]) },
    { result: SELECTION_RESULT },
  ),
  recipeVerb("expandObjectsOnPath", "onPath", "objectsOnPath", "onPathId"),
  recipeVerb("releaseObjectsOnPath", "onPath", "objectsOnPath", "onPathId"),
  // The tool-only cuts, their gesture as data (page pt).
  twin(
    "knife",
    { ...T, page: ANY, cut: { kind: "list", of: POINT } },
    { alone: true },
  ),
  twin("scissorsAt", { ...T, point: POINT, tolerance: LEN }),
  twin("shapeBuild", {
    ...T,
    path: { kind: "list", of: POINT },
    mode: or(enumOf(["keep", "remove"]), "keep"),
  }),
  // WP6.1 part 2 — the Join / Path Eraser / Reshape / Shaper gestures as
  // data (page pt), and the Star / Flare inserts with every parameter.
  twin("joinScrub", {
    ...T,
    page: ANY,
    path: { kind: "list", of: POINT },
    tolerance: LEN,
  }),
  twin("pathErase", {
    ...T,
    page: ANY,
    path: { kind: "list", of: POINT },
    width: LEN,
  }),
  twin("reshapeAt", {
    ...T,
    point: POINT,
    to: POINT,
    radius: LEN,
    tolerance: LEN,
  }),
  twin(
    "shaperStroke",
    { ...T, page: ANY, path: { kind: "list", of: POINT } },
    { alone: true },
  ),
  twin("insertFlare", { ...FLARE, page: ANY }),
  // Their "…" raisers are typed too (no arguments: they raise the Path
  // Options section, or insert the last-used one where no panel can be
  // raised) — the untyped baseline is a ratchet that does not grow.
  twin("insertFlareOptions", {}),
  // Object ▸ Rasterize (extensions ADR 338): the selection as one image
  // frame at `ppi`, and its "…" raiser.
  twin("rasterize", {
    ...T,
    ppi: NUM,
    background: or(enumOf(["transparent", "paper"]), "transparent"),
  }),
  twin("rasterizeOptions", {}),
  // The width profile (the Width tool's bake, its profile as data) and the
  // rebuild of the recipes a changed source feeds.
  twin("widthProfile", { ...T, widths: { kind: "list", of: LEN } }),
  twin(
    "updateLinkedRecipes",
    { ...T, all: OFF },
    { result: { kind: "list", of: TEXT }, alone: true },
  ),
  // Draw settings' "Open in …" (Direct Layout 24.01): select a recipe's
  // sources and raise its options panel; the recipe is its address. Typed
  // like every new raiser: the untyped baseline does not grow.
  twin("openRecipeOptions", { recipe: TEXT }, { result: SELECTION_RESULT }),
  // Image trace — the full option set, a preset and the live flag; the
  // re-trace takes the same (options it does not name keep the record's),
  // and the "…" raiser none.
  twin("imageTrace", { ...T, ...maybe({ ...TRACE, ...TRACE_EXTRA }) }),
  twin("retraceImage", { ...T, ...maybe({ ...TRACE, ...TRACE_EXTRA }) }),
  twin("imageTraceOptions", {}),
  // Recolor Artwork (WP6.5) — the request as data; the colour map as a
  // list of { from: swatch id, to: hex or swatch id }.
  twin("recolorArtwork", {
    ...T,
    mode: enumOf(RECOLOR_WAYS),
    rule: or(enumOf(HARMONY_RULES), HARMONY_RULES[0]),
    base: ANY,
    rotate: or(DEG, 0),
    recolorNeutrals: OFF,
    convertSpots: OFF,
    count: or(INT, 0),
    colorGroup: ANY,
    map: or(
      {
        kind: "list",
        of: { kind: "struct", fields: { from: TEXT, to: TEXT } },
      },
      [],
    ),
  }),
  twin("recolorArtworkOptions", {}),
  // WP8.3 — Text to vector (the agent's SVG, or a generated picture traced)
  // and Generative recolor (the agent's colour map): the prompt as data.
  twin("textToVector", { prompt: TEXT, route: enumOf(GENERATIVE_ROUTES) }),
  twin("generativeRecolor", { ...T, prompt: TEXT }),
  twin("textToVectorOptions", {}),
  twin("generativeRecolorOptions", {}),
  // WP6.4 — brushes and width profiles as live stroke styles (engine ADR
  // 1053): a brush by its id (built-in or the document's), its options,
  // its removal; a width profile by its library id or its points
  // (`profile: ""` takes `points`: [t, width × weight]); a new brush of
  // the selected artwork; the Brushes panel's raiser takes nothing.
  twin("applyBrush", { ...T, brush: TEXT }),
  twin("brushes", {}),
  twin("removeBrush", { ...T }),
  twin("brushOptions", {
    ...T,
    ...maybe({
      scalePct: NUM,
      spacingPct: NUM,
      scatterPct: NUM,
      rotateDeg: DEG,
      rotateVariationDeg: DEG,
      sizeMinPct: NUM,
      flipAlong: BOOL,
      flipAcross: BOOL,
      tileAspect: NUM,
      bristles: INT,
      bristleThicknessPct: NUM,
      seed: INT,
    }),
  }),
  twin("applyWidthProfile", {
    ...T,
    profile: ANY,
    points: or({ kind: "list", of: POINT }, []),
  }),
  twin("newBrush", {
    ...T,
    type: enumOf(["art", "scatter", "pattern"]),
    name: ANY,
  }),
  // WP6.7 — the distortion tools' gestures as data (page pt). A liquify
  // stroke names its kernel and EVERY option of Illustrator's dialog; a
  // puppet warp names the pins that hold, the pin dragged and where to,
  // and how many automatic pins come first.
  twin(
    "liquifyStroke",
    {
      ...T,
      page: ANY,
      kind: enumOf(LIQUIFY_KINDS),
      path: { kind: "list", of: POINT },
      ...maybe({
        width: LEN,
        height: LEN,
        angle: DEG,
        intensity: NUM,
        detail: INT,
        simplify: NUM,
        twirlRate: DEG,
        complexity: INT,
        horizontal: NUM,
        vertical: NUM,
        affectAnchors: BOOL,
        affectIn: BOOL,
        affectOut: BOOL,
        seed: INT,
      }),
    },
    { alone: true },
  ),
  twin("puppetWarp", {
    ...T,
    holds: or({ kind: "list", of: POINT }, []),
    from: POINT,
    to: POINT,
    autoPins: or(INT, 0),
  }),
  twin("puppetWarpTool", {}),
  // WP6.3 (draw ADR 367) — Envelope Distort and Expand Appearance on the
  // selection. Make with Warp takes Illustrator's Warp Options in full.
  twin("envelopeMakeWithWarp", {
    ...T,
    style: enumOf(WARP_STYLES),
    ...maybe({
      horizontal: BOOL,
      bendPct: NUM,
      distortHPct: NUM,
      distortVPct: NUM,
    }),
  }),
  twin("envelopeMakeWithMesh", { ...T, ...maybe({ rows: INT, columns: INT }) }),
  twin("envelopeMakeWithTopObject", { ...T }),
  twin("envelopeEditContents", { ...T }),
  twin("envelopeExpand", { ...T }),
  twin("expandAppearance", { ...T }),
  twin("envelopeMeshTool", {}),
  // The perspective grid (per page; "" = the selection's page, else the
  // page in view) and artwork on its planes.
  twin("perspectiveShowGrid", { page: ANY }),
  twin("perspectiveHideGrid", { page: ANY }),
  twin("perspectiveLockGrid", { page: ANY }),
  twin("perspectiveUnlockGrid", { page: ANY }),
  twin("perspectiveOnePoint", { page: ANY }),
  twin("perspectiveTwoPoint", { page: ANY }),
  twin("perspectiveThreePoint", { page: ANY }),
  twin("perspectiveSetPlane", {
    page: ANY,
    plane: enumOf(["left", "right", "floor", "none"]),
  }),
  twin("attachToPerspective", { ...T }),
  twin("releaseFromPerspective", { ...T }),
  twin("moveOnPerspective", { ...T, from: POINT, to: POINT }),
  twin("drawOnPerspective", {
    page: ANY,
    shape: enumOf(["rectangle", "ellipse"]),
    from: POINT,
    to: POINT,
  }),
];

/** The args schema of a twin. */
export const argsOf = (t: TwinSpec): ValueType => ({
  kind: "struct",
  fields: t.fields,
});

/** The untyped payload a twin's args lower to (pure). */
export function payloadFor(
  t: TwinSpec,
  args: Record<string, unknown>,
): unknown {
  if (t.payload) return t.payload(args);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (k === "targets") continue;
    if (k === "page") {
      out.page = String(v).replace(/^page:/, "");
      continue;
    }
    const kind = t.ids?.[k];
    let value = v;
    if (kind !== undefined) {
      if (v === "") continue; // resolve from the selection
      value = kind ? bareIdOf(String(v), kind) : v;
    }
    out[t.rename?.[k] ?? k] = value;
  }
  // A call without arguments is the menu's; one that left its settings out is
  // still a program's.
  const settings = Object.values(t.fields).some((f) => f.optional);
  return settings || Object.keys(out).length > 0 ? out : undefined;
}

/** The items the addresses name, each of them in the document. */
const itemsAt = (
  host: BundleHost,
  targets: readonly string[],
): Promise<ElementId[]> =>
  Promise.all(
    targets.map(async (a) => {
      const p = parseAddress(a);
      const id = p ? toElementId(p) : null;
      if (!id || id.kind === "storyRange")
        throw new Error(`invalidValue: ${a} is not a page item`);
      if (!(await host.document.elementProperties(id)))
        throw new Error(`unknownAddress: ${a} names no page item`);
      return id;
    }),
  );

/** The typed command contributions, bound to `host`. */
export function typedCommands(host: BundleHost): TypedCommandContribution[] {
  return TWINS.map((t) => ({
    id: t.id,
    title: t.title,
    args: argsOf(t),
    ...(t.result ? { result: t.result } : {}),
    async handler(_ctx, raw) {
      const args = raw as Record<string, unknown>;
      const handler = commandHandler(host, t.id);
      if (!handler)
        throw new Error(
          `unknownCommand: ${t.id} is not registered on this host`,
        );
      const targets = Array.isArray(args.targets)
        ? (args.targets as string[])
        : [];
      const here = hostHere(host);
      if (targets.length > 0) {
        await here.selection.set(await itemsAt(here, targets));
        // The command runs on the document on screen when it starts.
        if (!isOnScreen(here))
          throw new Error(`failed: ${t.id}: another document came on screen`);
      }
      if (t.fields.targets && !t.alone && here.selection.get().length === 0)
        throw new Error(NOTHING_NAMED);
      if (t.needs && !args[t.needs])
        throw new Error(`invalidValue: ${t.needs}: name one`);
      const result = await orRefused(here, async () =>
        handler(undefined, payloadFor(t, args)),
      );
      if (t.result === SELECTION_RESULT)
        return here.selection.get().map(fromElementId);
      return result ?? null;
    },
  }));
}
