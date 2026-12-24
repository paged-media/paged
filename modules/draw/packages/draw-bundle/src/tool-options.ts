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

// TOOL OPTIONS — the parameters the freehand tools ran on as constants.
//
// WHAT THE CONTRACT GIVES. `ToolContribution.options` is a
// `ToolOptionsSpec` (`{ toolId, fields }`), and the editor renders it:
// double-click a rail slot and a popover edits one value per field, each
// written to the HOST's tool-settings store under `toolId`. So the
// declaration, the UI and the storage are the host's, and this module
// adds none of the three.
//
// WHAT THE CONTRACT DOES NOT GIVE — two things, both measured against
// `@paged-media/plugin-api` 0.2.37-canary.0, and both worked around in
// exactly ONE place each rather than papered over:
//
//   1. NO DECLARED READ DOOR. The store the popover writes is
//      `PagedEditor.toolSettings` on the editor's own handle
//      (`{ get(toolId), getValue(toolId, key), set(toolId, key, value) }`),
//      and every built-in tool reads it there. The contract's
//      `PagedEditor` — the type of the argument `GestureHandler.onActivate`
//      receives — declares no such member, and `BundleHost` has no facade
//      for it (`host.storage` is the bundle's OWN key/value store, a
//      different thing: the popover never writes there). The values are
//      therefore reachable at RUNTIME on the object a handler is handed
//      and unreachable in the TYPES. `toolSettingsDoorOf` is the one
//      structural probe — the same shape `menu.ts` uses for
//      `contribute.menu` — and where it finds nothing (the headless
//      harness, an older editor) every option reads as its default, which
//      is the tool exactly as it shipped.
//
//   2. A FIELD'S DEFAULT. Until extensions ADR 348 amendment 7 a
//      `ToolOptionField` carried no `default`, and the popover showed an
//      UNSET number as its `min` (an unset select as its first option, an
//      unset toggle as off): a 6 pt nib read 0.5 pt until first edited.
//      Every declared field now carries its default, which the host shows
//      while the option is unset. For a host from before that, two things
//      still keep the display honest: `seed` writes each still-unset
//      default into the host's store when the tool activates (the popover
//      is reached by double-clicking the tool's own slot, i.e. after it
//      activated), and every `select` here lists its default FIRST, so
//      that one is right even unseeded. No option is a `toggle` whose
//      default is on, for the same reason.
//
// PERSISTENCE IS THE HOST'S. Values live in the host's store and
// nowhere else — this module keeps no copy, so "what the popover shows"
// and "what the next stroke uses" cannot disagree. The editor's store is
// in-memory today (app state, per session); when it learns to persist,
// these options persist with it and nothing here changes.

import type { ToolOptionField, ToolOptionsSpec } from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

/** The option labels: message keys, read in the editor's locale when the
 *  tool registers (`toolOptionsSpecOf`). */
const M = defineMessages("draw.toolOptions", {
  fidelity: "Fidelity",
  size: "Size",
  angle: "Angle",
  roundness: "Roundness",
  peakLimit: "Peak limit",
  widthPerDrag: "Width per drag",
  falloff: "Falloff",
  anchors: "anchors",
  selectObjects: "Select objects",
  touched: "Touched by the lasso",
  centre: "Center inside the lasso",
  reshapeRadius: "Falloff along the path",
  brushWidth: "Width",
  brushHeight: "Height",
  intensity: "Intensity",
  usePressure: "Use pressure pen",
  detail: "Detail",
  simplify: "Simplify",
  twirlRate: "Twirl rate",
  complexity: "Complexity",
  horizontal: "Horizontal",
  vertical: "Vertical",
  affectAnchors: "Brush affects anchor points",
  affectIn: "Brush affects in tangent handles",
  affectOut: "Brush affects out tangent handles",
  on: "On",
  off: "Off",
  density: "Mesh density",
  normal: "Normal",
  more: "More points",
  fewer: "Fewer points",
  showMesh: "Show mesh",
  dragDraws: "A drag on nothing draws",
  nothing: "Nothing",
  rectangle: "Rectangle",
  ellipse: "Ellipse",
  diameter: "Diameter",
  symbolDensity: "Symbol set density",
  sizeScatter: "Size scatter",
  rotationScatter: "Rotation scatter",
  orientation: "Orientation",
  orientFixed: "Upright",
  orientDrag: "Follow the drag",
  stainRed: "Stain red",
  stainGreen: "Stain green",
  stainBlue: "Stain blue",
  widthMode: "Result",
  widthLive: "Live width points",
  widthOutline: "Outline the stroke",
  brushResult: "Result",
  brushOutline: "Filled outline",
  brushLive: "Live stroke",
});

type OptionValue = number | boolean | string;

/** The host's tool-settings store, as far as this bundle uses it — the
 *  shape of the editor's `PagedEditor.toolSettings` (see gap 1 above). */
export interface ToolSettingsDoor {
  getValue(toolId: string, key: string): unknown;
  set?(toolId: string, key: string, value: OptionValue): void;
}

/** The ONE probe for the undeclared member: the handle a handler gets in
 *  `onActivate`, read structurally. Null when the host has no store. */
export function toolSettingsDoorOf(paged: unknown): ToolSettingsDoor | null {
  if (!paged || typeof paged !== "object") return null;
  const door = (paged as { toolSettings?: unknown }).toolSettings;
  if (!door || typeof door !== "object") return null;
  if (typeof (door as ToolSettingsDoor).getValue !== "function") return null;
  return door as ToolSettingsDoor;
}

/** The store each editor's draw tools last activated against, per bundle
 *  host (one per editor): what the draw bar writes a preset into while a
 *  tool is in hand (Direct Layout 09.40). Only the probe above names the
 *  undeclared member; this keeps what it found. */
const doors = new WeakMap<object, ToolSettingsDoor>();
const doorListeners = new WeakMap<object, Set<() => void>>();

/** Keep the store a tool of `host` activated against. */
export function rememberToolSettings(host: object, paged: unknown): void {
  const door = toolSettingsDoorOf(paged);
  if (!door || doors.get(host) === door) return;
  doors.set(host, door);
  for (const l of [...(doorListeners.get(host) ?? [])]) l();
}

/** The store `host`'s tools last activated against, or null. */
export function toolSettingsFor(host: object): ToolSettingsDoor | null {
  return doors.get(host) ?? null;
}

/** Hear the store arrive (a tool's first activation). */
export function onToolSettings(host: object, listener: () => void): () => void {
  let set = doorListeners.get(host);
  if (!set) doorListeners.set(host, (set = new Set()));
  set.add(listener);
  return () => void set.delete(listener);
}

export interface NumberOption {
  kind: "number";
  key: string;
  /** A message key (`M` above); `toolOptionsSpecOf` reads it in the locale. */
  label: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  default: number;
}

export interface SelectOption<V extends string = string> {
  kind: "select";
  key: string;
  label: string;
  /** The DEFAULT comes first — an unset select displays its first
   *  option (gap 2 above); `defineToolOptions` refuses anything else. */
  options: readonly { value: V; label: string }[];
  default: V;
}

export type OptionDef = NumberOption | SelectOption;

/** One tool's options: the contract's spec, its labels as message keys
 *  and every field's range and default required. */
export interface ToolOptionsDef {
  toolId: string;
  fields: readonly OptionDef[];
}

/** Validate a definition at module load — a default outside its own
 *  range, or a select whose default is not its first option, is a typo
 *  that would otherwise surface as a popover showing one value while the
 *  tool uses another. */
export function defineToolOptions<D extends ToolOptionsDef>(def: D): D {
  const seen = new Set<string>();
  for (const f of def.fields) {
    if (seen.has(f.key)) {
      throw new Error(`${def.toolId}: duplicate option key "${f.key}"`);
    }
    seen.add(f.key);
    if (f.kind === "number") {
      if (!(f.min <= f.default && f.default <= f.max)) {
        throw new Error(
          `${def.toolId}.${f.key}: default ${f.default} is outside ${f.min}..${f.max}`,
        );
      }
    } else if (f.options[0]?.value !== f.default) {
      throw new Error(
        `${def.toolId}.${f.key}: the default "${f.default}" must be the first option`,
      );
    }
  }
  return def;
}

/** The `ToolContribution.options` value: the definition, its labels read
 *  in the locale, each field with its default (extensions ADR 348,
 *  amendment 7). */
export function toolOptionsSpecOf(def: ToolOptionsDef): ToolOptionsSpec {
  return {
    toolId: def.toolId,
    fields: def.fields.map((f): ToolOptionField => {
      if (f.kind === "number") {
        return {
          kind: "number",
          key: f.key,
          label: t(f.label),
          min: f.min,
          max: f.max,
          ...(f.step !== undefined ? { step: f.step } : {}),
          ...(f.unit !== undefined ? { unit: t(f.unit) } : {}),
          default: f.default,
        };
      }
      return {
        kind: "select",
        key: f.key,
        label: t(f.label),
        options: f.options.map((o) => ({ value: o.value, label: t(o.label) })),
        default: f.default,
      };
    }),
  };
}

/** A handler's live view of its tool's options. `attach` in
 *  `onActivate`; read on every gesture start — never cached, because the
 *  popover can change a value between two strokes of the same
 *  activation. */
export interface ToolOptionsReader {
  /** Bind to the handle `onActivate` received and seed the still-unset
   *  defaults into the host's store (gap 2). Safe with `undefined`. */
  attach(paged: unknown): void;
  /** The number under `key`, clamped to the field's range; the default
   *  when the host has no store or holds no finite number there. */
  number(key: string): number;
  /** The select value under `key`; the default when unset or when the
   *  store holds something that is not one of the options. */
  select(key: string): string;
}

export function createToolOptionsReader(
  def: ToolOptionsDef,
): ToolOptionsReader {
  let door: ToolSettingsDoor | null = null;

  const field = (key: string, kind: OptionDef["kind"]): OptionDef => {
    const f = def.fields.find((d) => d.key === key);
    if (!f || f.kind !== kind) {
      throw new Error(`${def.toolId}: no ${kind} option "${key}"`);
    }
    return f;
  };

  const raw = (key: string): unknown => {
    if (!door) return undefined;
    try {
      return door.getValue(def.toolId, key);
    } catch {
      return undefined;
    }
  };

  return {
    attach(paged) {
      door = toolSettingsDoorOf(paged);
      if (!door || typeof door.set !== "function") return;
      for (const f of def.fields) {
        if (raw(f.key) !== undefined) continue;
        try {
          door.set(def.toolId, f.key, f.default);
        } catch {
          /* a store that refuses a write still answers reads */
        }
      }
    },
    number(key) {
      const f = field(key, "number") as NumberOption;
      const v = raw(key);
      const n = typeof v === "number" && Number.isFinite(v) ? v : f.default;
      return Math.min(f.max, Math.max(f.min, n));
    },
    select(key) {
      const f = field(key, "select") as SelectOption;
      const v = raw(key);
      return typeof v === "string" && f.options.some((o) => o.value === v)
        ? v
        : f.default;
    },
  };
}

// ------------------------------------------------------------ the tools
//
// Every default below is the constant the tool shipped with, so a host
// with no store — and a user who never opens the popover — gets the same
// strokes as before. The conformance spec asserts that, option by option.

const FIDELITY: Omit<NumberOption, "default"> = {
  kind: "number",
  key: "fidelity",
  label: M.fidelity,
  min: 0.5,
  max: 20,
  step: 0.5,
  unit: "px",
};

/** The calligraphic nib — shared by the Paintbrush and the Blob Brush,
 *  which have always swept with the same one. */
const nibFields = (): OptionDef[] => [
  {
    kind: "number",
    key: "size",
    label: M.size,
    min: 0.5,
    max: 200,
    step: 0.5,
    unit: "pt",
    default: 6,
  },
  {
    kind: "number",
    key: "angle",
    label: M.angle,
    min: -180,
    max: 180,
    step: 1,
    unit: "°",
    default: 45,
  },
  {
    kind: "number",
    key: "roundness",
    label: M.roundness,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    default: 30,
  },
  { ...FIDELITY, default: 2 },
];

/** WP6.4 — what a Paintbrush or Blob Brush stroke becomes: the filled
 *  outline it always made (the default, first), or a LIVE stroke — the
 *  centreline, stroked, its pressure a width profile (engine ADR 1053),
 *  re-editable with the Width tool and the Brushes panel. */
const BRUSH_RESULT: SelectOption<"outline" | "live"> = {
  kind: "select",
  key: "result",
  label: M.brushResult,
  options: [
    { value: "outline", label: M.brushOutline },
    { value: "live", label: M.brushLive },
  ],
  default: "outline",
};

export const PAINTBRUSH_OPTIONS = defineToolOptions({
  toolId: "media.paged.draw.tool.paintbrush",
  fields: [...nibFields(), BRUSH_RESULT],
});

export const BLOB_BRUSH_OPTIONS = defineToolOptions({
  toolId: "media.paged.draw.tool.blobBrush",
  fields: [...nibFields(), BRUSH_RESULT],
});

/** The eraser: a ROUND, pressure-free nib, so its one shape parameter is
 *  its size — the width of the band it cuts. */
export const ERASER_OPTIONS = defineToolOptions({
  toolId: "media.paged.draw.tool.eraserBrush",
  fields: [
    {
      kind: "number",
      key: "size",
      label: M.size,
      min: 0.5,
      max: 200,
      step: 0.5,
      unit: "pt",
      default: 6,
    },
    { ...FIDELITY, default: 2 },
  ],
});

export const WIDTH_OPTIONS = defineToolOptions({
  toolId: "media.paged.draw.tool.width",
  fields: [
    // WP6.4 — live width points (engine ADR 1053) first: the default.
    {
      kind: "select",
      key: "mode",
      label: M.widthMode,
      options: [
        { value: "live", label: M.widthLive },
        { value: "outline", label: M.widthOutline },
      ],
      default: "live",
    },
    {
      kind: "number",
      key: "maxWidth",
      label: M.peakLimit,
      min: 1,
      max: 500,
      step: 1,
      unit: "pt",
      default: 72,
    },
    {
      kind: "number",
      key: "gain",
      label: M.widthPerDrag,
      min: 0.1,
      max: 10,
      step: 0.1,
      unit: "pt/pt",
      default: 1,
    },
    {
      kind: "number",
      key: "falloff",
      label: M.falloff,
      min: 1,
      max: 20,
      step: 1,
      unit: M.anchors,
      default: 2,
    },
  ],
});

/** The lasso's selection rule. "Touches the outline" comes FIRST — it is
 *  the default, and an unset select displays its first option. */
export const LASSO_OPTIONS = defineToolOptions({
  toolId: "media.paged.draw.tool.lassoSelect",
  fields: [
    {
      kind: "select",
      key: "mode",
      label: M.selectObjects,
      options: [
        { value: "intersect", label: M.touched },
        { value: "centre", label: M.centre },
      ],
      default: "intersect",
    },
  ],
});

/** Reshape — how far along the path the drag reaches (pt; the cosine
 *  falloff of vector-geometry `reshapeTable`). */
export const RESHAPE_OPTIONS = defineToolOptions({
  toolId: "media.paged.draw.tool.reshape",
  fields: [
    {
      kind: "number",
      key: "radius",
      label: M.reshapeRadius,
      min: 1,
      max: 2000,
      step: 1,
      unit: "pt",
      default: 72,
    },
  ],
});

// ------------------------------------------------- the distortion tools
//
// THE LIQUIFY FAMILY carries Illustrator's options dialog per tool: the
// GLOBAL BRUSH (width, height, angle, intensity, use pressure) and the
// tool's own (detail and simplify on all seven; twirl rate on Twirl;
// complexity and the three "brush affects" switches on Scallop and
// Crystallize; Wrinkle adds horizontal and vertical). Defaults are
// Illustrator's (100 × 100, 0°, 50 %, detail 2, simplify 50, twirl 40°,
// complexity 1, wrinkle 0 % / 100 %). A switch is a select whose DEFAULT
// is first (gap 2 above), so "on" leads where the default is on.
//
// THE ORDER is the bar's (Direct Layout 09.45): width, height, angle and
// intensity hold slots 1–4 on all seven tools, the tool's OWN parameters
// follow from slot 5 (the twirl rate, the complexity, the wrinkle's
// horizontal and vertical), and the shared settings the bar keeps behind
// Detail… (pressure, detail, simplify) come last. Switching tools keeps
// every value: each tool's options are its own in the host's store.

const onOff = (key: string, label: string, on: boolean): SelectOption => ({
  kind: "select",
  key,
  label,
  options: on
    ? [
        { value: "on", label: M.on },
        { value: "off", label: M.off },
      ]
    : [
        { value: "off", label: M.off },
        { value: "on", label: M.on },
      ],
  default: on ? "on" : "off",
});

/** The four slots every distortion tool holds in the same place. */
const brushFields = (): OptionDef[] => [
  {
    kind: "number",
    key: "width",
    label: M.brushWidth,
    min: 1,
    max: 2000,
    step: 1,
    unit: "pt",
    default: 100,
  },
  {
    kind: "number",
    key: "height",
    label: M.brushHeight,
    min: 1,
    max: 2000,
    step: 1,
    unit: "pt",
    default: 100,
  },
  {
    kind: "number",
    key: "angle",
    label: M.angle,
    min: -180,
    max: 180,
    step: 1,
    unit: "°",
    default: 0,
  },
  {
    kind: "number",
    key: "intensity",
    label: M.intensity,
    min: 1,
    max: 100,
    step: 1,
    unit: "%",
    default: 50,
  },
];

/** The settings every distortion tool shares after its own parameters
 *  (the bar's Detail…). */
const brushSettings = (): OptionDef[] => [
  onOff("usePressure", M.usePressure, false),
  {
    kind: "number",
    key: "detail",
    label: M.detail,
    min: 1,
    max: 10,
    step: 1,
    default: 2,
  },
  {
    kind: "number",
    key: "simplify",
    label: M.simplify,
    min: 0.2,
    max: 100,
    step: 0.2,
    default: 50,
  },
];

const complexityField: OptionDef = {
  kind: "number",
  key: "complexity",
  label: M.complexity,
  min: 0,
  max: 15,
  step: 1,
  default: 1,
};

const affectFields = (): OptionDef[] => [
  onOff("affectAnchors", M.affectAnchors, true),
  onOff("affectIn", M.affectIn, true),
  onOff("affectOut", M.affectOut, true),
];

const liquifyTool = (kind: string, extra: OptionDef[] = []) =>
  defineToolOptions({
    toolId: `media.paged.draw.tool.${kind}`,
    fields: [...brushFields(), ...extra, ...brushSettings()],
  });

/** The slot (1-based) a distortion tool's own first parameter holds. */
export const DISTORTION_OWN_SLOT = 5;

export const WARP_OPTIONS = liquifyTool("warp");
export const TWIRL_OPTIONS = liquifyTool("twirl", [
  {
    kind: "number",
    key: "twirlRate",
    label: M.twirlRate,
    min: -180,
    max: 180,
    step: 1,
    unit: "°",
    default: 40,
  },
]);
export const PUCKER_OPTIONS = liquifyTool("pucker");
export const BLOAT_OPTIONS = liquifyTool("bloat");
export const SCALLOP_OPTIONS = liquifyTool("scallop", [
  complexityField,
  ...affectFields(),
]);
export const CRYSTALLIZE_OPTIONS = liquifyTool("crystallize", [
  complexityField,
  ...affectFields(),
]);
export const WRINKLE_OPTIONS = liquifyTool("wrinkle", [
  {
    kind: "number",
    key: "horizontal",
    label: M.horizontal,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    default: 0,
  },
  {
    kind: "number",
    key: "vertical",
    label: M.vertical,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    default: 100,
  },
  complexityField,
  ...affectFields(),
]);

/** The seven liquify tools' options, by kind. */
export const LIQUIFY_OPTIONS = {
  warp: WARP_OPTIONS,
  twirl: TWIRL_OPTIONS,
  pucker: PUCKER_OPTIONS,
  bloat: BLOAT_OPTIONS,
  scallop: SCALLOP_OPTIONS,
  crystallize: CRYSTALLIZE_OPTIONS,
  wrinkle: WRINKLE_OPTIONS,
} as const;

/** Puppet Warp — Illustrator's control-bar options: the mesh density
 *  (normal, more or fewer points) and whether the mesh is drawn. */
export const PUPPET_WARP_OPTIONS = defineToolOptions({
  toolId: "media.paged.draw.tool.puppetWarp",
  fields: [
    {
      kind: "select",
      key: "density",
      label: M.density,
      options: [
        { value: "normal", label: M.normal },
        { value: "more", label: M.more },
        { value: "fewer", label: M.fewer },
      ],
      default: "normal",
    },
    onOff("showMesh", M.showMesh, true),
  ],
});

/** Perspective Selection — what a drag on empty canvas draws on the
 *  active plane (Illustrator draws with its shape tools while the grid is
 *  on; here the selection tool carries that choice). */
export const PERSPECTIVE_SELECT_OPTIONS = defineToolOptions({
  toolId: "media.paged.draw.tool.perspectiveSelect",
  fields: [
    {
      kind: "select",
      key: "shape",
      label: M.dragDraws,
      options: [
        { value: "none", label: M.nothing },
        { value: "rectangle", label: M.rectangle },
        { value: "ellipse", label: M.ellipse },
      ],
      default: "none",
    },
  ],
});

// ------------------------------------------------- the Symbolism tools
//
// WP6.8 (draw ADR 365) — Illustrator's Symbolism Tools Options: the
// brush DIAMETER and INTENSITY every tool shares (Illustrator's defaults:
// 200 px ≈ 100 pt here, intensity 8), the Sprayer's SYMBOL SET DENSITY
// (1–10, default 5) and its size / rotation scatter and orientation, and
// the Stainer's colour (Illustrator stains with the current fill, which
// the contract does not hand a tool; the colour is the tool's own option).

const symbolismBrush = (): OptionDef[] => [
  {
    kind: "number",
    key: "diameter",
    label: M.diameter,
    min: 1,
    max: 1000,
    step: 1,
    unit: "pt",
    default: 100,
  },
  {
    kind: "number",
    key: "intensity",
    label: M.intensity,
    min: 1,
    max: 10,
    step: 1,
    default: 8,
  },
];

const symbolismTool = (kind: string, extra: OptionDef[] = []) =>
  defineToolOptions({
    toolId: `media.paged.draw.tool.${kind}`,
    fields: [...symbolismBrush(), ...extra],
  });

const channel = (key: string, label: string, d: number): OptionDef => ({
  kind: "number",
  key,
  label,
  min: 0,
  max: 255,
  step: 1,
  default: d,
});

export const SYMBOL_SPRAYER_OPTIONS = symbolismTool("symbolSprayer", [
  {
    kind: "number",
    key: "density",
    label: M.symbolDensity,
    min: 1,
    max: 10,
    step: 1,
    default: 5,
  },
  {
    kind: "number",
    key: "sizeScatter",
    label: M.sizeScatter,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    default: 0,
  },
  {
    kind: "number",
    key: "rotationScatter",
    label: M.rotationScatter,
    min: 0,
    max: 180,
    step: 1,
    unit: "°",
    default: 0,
  },
  {
    kind: "select",
    key: "orientation",
    label: M.orientation,
    options: [
      { value: "fixed", label: M.orientFixed },
      { value: "drag", label: M.orientDrag },
    ],
    default: "fixed",
  },
]);

/** The Symbolism tools' options, by kind. */
export const SYMBOLISM_OPTIONS = {
  sprayer: SYMBOL_SPRAYER_OPTIONS,
  shifter: symbolismTool("symbolShifter"),
  scruncher: symbolismTool("symbolScruncher"),
  sizer: symbolismTool("symbolSizer"),
  spinner: symbolismTool("symbolSpinner"),
  stainer: symbolismTool("symbolStainer", [
    channel("red", M.stainRed, 255),
    channel("green", M.stainGreen, 0),
    channel("blue", M.stainBlue, 0),
  ]),
  screener: symbolismTool("symbolScreener"),
} as const;

/** Every tool that declares options, by tool id — what `tools.ts`
 *  attaches to the contribution and what the spec walks. */
export const TOOL_OPTIONS: readonly ToolOptionsDef[] = [
  PAINTBRUSH_OPTIONS,
  BLOB_BRUSH_OPTIONS,
  ERASER_OPTIONS,
  WIDTH_OPTIONS,
  LASSO_OPTIONS,
  RESHAPE_OPTIONS,
  ...Object.values(LIQUIFY_OPTIONS),
  PUPPET_WARP_OPTIONS,
  PERSPECTIVE_SELECT_OPTIONS,
  ...Object.values(SYMBOLISM_OPTIONS),
];
