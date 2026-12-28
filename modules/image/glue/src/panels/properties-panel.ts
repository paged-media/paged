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

// ADR 323 (object-model design §4 "Panels") — the image frame's layer
// stack as a SCHEMA panel of property rows. The host renders each row with
// its schema-driven `PropertyField` over `host.objects` (type from the
// layer / mask / adjustment / smartObject schema row, one undo step per
// commit, "Bind to data…" on every field). The bundle declares fields,
// never widgets; the existing image panel keeps its tool and preview UI.
//
// A layer list (publishObjectList over `<selected frame> > layer`) picks
// ONE layer; its mask, adjustment and smart-object objects share the
// layer's id, so their addresses are derived from the picked layer and
// published as bindings, with booleans gating the sections that apply.

import type {
  BundleHost,
  Disposable,
  PanelSchema,
  PanelSchemaPropertyRow,
  PanelSchemaRow,
  PropertyFieldAddress,
} from "@paged-media/plugin-api";
import { propertyRows, publishObjectList } from "@paged-media/plugin-sdk";
import { listingHost } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import {
  KIND_PREFIX,
  PLUGIN_ID,
  parseImageAddress,
  layerAddress,
} from "../object-model/image-objects";
import type { LayerInfo } from "../engine";
import { COLOR_LABELS } from "../engine";
import { ADJUST_ROWS, IMAGE_SCHEMA } from "../object-model/adjust";
import { layerBadge } from "../edit-kind";
import { blendModeLabel, hueSatRangeLabel } from "../words";
import { colorLabelWord, knockoutWord } from "./sections/layer-parity";

export const PROPERTIES_PANEL_ID = `${PLUGIN_ID}.panel.properties`;

const LAYER = `${KIND_PREFIX}layer`;
const MASK = `${KIND_PREFIX}mask`;
const ADJUSTMENT = `${KIND_PREFIX}adjustment`;
const SMART = `${KIND_PREFIX}smartObject`;

/** Published bindings the list, the property rows and the gates share. */
export const BIND = {
  layers: "image.properties.layers",
  layer: "image.properties.layer",
  mask: "image.properties.mask",
  adjustment: "image.properties.adjustment",
  smartObject: "image.properties.smartObject",
  hasMask: "image.properties.hasMask",
  isAdjustment: "image.properties.isAdjustment",
  isSmart: "image.properties.isSmart",
  /** Direct Layout 25.02: the identity header (the layer's name, its kind
   *  and mask) and whether a layer is picked at all. */
  headerTitle: "image.properties.header.title",
  headerDetail: "image.properties.header.detail",
  hasLayer: "image.properties.hasLayer",
} as const;

/** Direct Layout 25.02: an adjustment section's published gates — it holds
 *  values off their defaults (`changed`), it is the layer's own adjustment
 *  (`active`), and the line beside its title (the layer's name, on the
 *  active section only). */
export const SECTION_BIND = {
  changed: (id: string) => `image.properties.changed.${id}`,
  active: (id: string) => `image.properties.active.${id}`,
  detail: (id: string) => `image.properties.detail.${id}`,
} as const;

/** One declared field: a schema row of `kind`, shown in section `group`. */
export interface ImagePanelField {
  kind: "layer" | "mask" | "adjustment" | "smartObject";
  path: string;
  group: string;
}

/**
 * The declared panel fields: EVERY writable row of the layer, mask, smart
 * object and adjustment kinds (a spec holds this to the schemas), grouped
 * into sections. Adjustment parameters stay flat scalar rows (the per-range
 * hue/saturation triples, the 3×4 channel mixer, per-channel levels and
 * colour balance are indexed scalar paths of the generated schema); the two
 * curves rows are list values: `curves.composite` one 256-entry table,
 * `curves.channels` three (red, green, blue).
 */
export const IMAGE_PANEL_FIELDS: ReadonlyArray<ImagePanelField> = [
  ...[
    "name",
    "visible",
    "opacity",
    "blendMode",
    "locked",
    "clipped",
    "order",
    "pixelSource",
  ].map((path) => ({ kind: "layer" as const, path, group: "Layers" })),
  // The blending options and locks Photoshop's Layers panel carries.
  ...[
    "fillOpacity",
    "knockout",
    "colorLabel",
    "lockTransparency",
    "lockPosition",
    "lockAll",
  ].map((path) => ({ kind: "layer" as const, path, group: "Blending" })),
  { kind: "mask", path: "enabled", group: "Mask" },
  { kind: "smartObject", path: "source", group: "Smart object" },
  ...[
    "exposure.ev",
    "brightnessContrast.brightness",
    "brightnessContrast.contrast",
    "saturation.sat",
    "vibrance.vibrance",
    "whiteBalance.temp",
    "whiteBalance.tint",
    "levels.inBlack",
    "levels.inWhite",
    "levels.gamma",
    "levels.outBlack",
    "levels.outWhite",
  ].map((path) => ({ kind: "adjustment" as const, path, group: "Tone" })),
  ...[
    "hueSaturation.master[0]",
    "hueSaturation.master[1]",
    "hueSaturation.master[2]",
    "hueSaturation.colorize[0]",
    "hueSaturation.colorize[1]",
    "hueSaturation.colorize[2]",
    "hueSaturation.colorize[3]",
  ].map((path) => ({
    kind: "adjustment" as const,
    path,
    group: "Hue/saturation",
  })),
  ...[
    "hueSaturation.ranges[0][0]",
    "hueSaturation.ranges[0][1]",
    "hueSaturation.ranges[0][2]",
    "hueSaturation.ranges[1][0]",
    "hueSaturation.ranges[1][1]",
    "hueSaturation.ranges[1][2]",
    "hueSaturation.ranges[2][0]",
    "hueSaturation.ranges[2][1]",
    "hueSaturation.ranges[2][2]",
    "hueSaturation.ranges[3][0]",
    "hueSaturation.ranges[3][1]",
    "hueSaturation.ranges[3][2]",
    "hueSaturation.ranges[4][0]",
    "hueSaturation.ranges[4][1]",
    "hueSaturation.ranges[4][2]",
    "hueSaturation.ranges[5][0]",
    "hueSaturation.ranges[5][1]",
    "hueSaturation.ranges[5][2]",
  ].map((path) => ({
    kind: "adjustment" as const,
    path,
    group: "Hue/saturation ranges",
  })),
  ...[
    "colorBalance.shCr",
    "colorBalance.shMg",
    "colorBalance.shYb",
    "colorBalance.midCr",
    "colorBalance.midMg",
    "colorBalance.midYb",
    "colorBalance.hiCr",
    "colorBalance.hiMg",
    "colorBalance.hiYb",
  ].map((path) => ({
    kind: "adjustment" as const,
    path,
    group: "Color balance",
  })),
  ...[
    "blackWhite.enabled",
    "blackWhite.reds",
    "blackWhite.yellows",
    "blackWhite.greens",
    "blackWhite.cyans",
    "blackWhite.blues",
    "blackWhite.magentas",
  ].map((path) => ({
    kind: "adjustment" as const,
    path,
    group: "Black & white",
  })),
  ...[
    "channelMixer.rr",
    "channelMixer.rg",
    "channelMixer.rb",
    "channelMixer.rc",
    "channelMixer.gr",
    "channelMixer.gg",
    "channelMixer.gb",
    "channelMixer.gc",
    "channelMixer.br",
    "channelMixer.bg",
    "channelMixer.bb",
    "channelMixer.bc",
  ].map((path) => ({
    kind: "adjustment" as const,
    path,
    group: "Channel mixer",
  })),
  ...[
    "levelsRgb.rInBlack",
    "levelsRgb.rInWhite",
    "levelsRgb.rGamma",
    "levelsRgb.gInBlack",
    "levelsRgb.gInWhite",
    "levelsRgb.gGamma",
    "levelsRgb.bInBlack",
    "levelsRgb.bInWhite",
    "levelsRgb.bGamma",
  ].map((path) => ({
    kind: "adjustment" as const,
    path,
    group: "Levels per channel",
  })),
  ...[
    "photoFilter.density",
    "photoFilter.fr",
    "photoFilter.fg",
    "photoFilter.fb",
    "photoFilter.preserve",
  ].map((path) => ({
    kind: "adjustment" as const,
    path,
    group: "Photo filter",
  })),
  ...["curves.composite", "curves.channels"].map((path) => ({
    kind: "adjustment" as const,
    path,
    group: "Curves",
  })),
  ...[
    "gaussianBlur.sigma",
    "unsharp.amount",
    "hueRotate.degrees",
    "posterize.enabled",
    "posterize.levels",
    "threshold.enabled",
    "threshold.threshold",
    "invert.enabled",
  ].map((path) => ({ kind: "adjustment" as const, path, group: "Filters" })),
];

const pathsOf = (group: string) =>
  IMAGE_PANEL_FIELDS.filter((f) => f.group === group).map((f) => f.path);

const L = defineMessages("image.properties", {
  title: "Image properties",
  layers: "Layers",
  mask: "Mask",
  smartObject: "Smart object",
  adjustment: "Adjustment",
  hueSaturation: "Hue/saturation",
  hueSaturationRanges: "Hue/saturation ranges",
  colourBalance: "Color balance",
  blackWhite: "Black & white",
  channelMixer: "Channel mixer",
  levelsPerChannel: "Levels per channel",
  photoFilter: "Photo filter",
  curves: "Curves",
  filters: "Filters",
  hue: "Hue",
  saturation: "Saturation",
  lightness: "Lightness",
  hueLower: "hue",
  saturationLower: "saturation",
  lightnessLower: "lightness",
  colorize: "Colorize",
  colorizeOf: "Colorize {component}",
  rangeOf: "{range} {component}",
  shadows: "Shadows",
  midtones: "Midtones",
  highlights: "Highlights",
  cyanRed: "cyan–red",
  magentaGreen: "magenta–green",
  yellowBlue: "yellow–blue",
  toneAxis: "{tone} {axis}",
  red: "Red",
  green: "Green",
  blue: "Blue",
  fromRed: "red",
  fromGreen: "green",
  fromBlue: "blue",
  fromConstant: "constant",
  mixFrom: "{out} from {source}",
  inputBlack: "input black",
  inputWhite: "input white",
  gamma: "gamma",
  channelLevel: "{channel} {level}",
  filterRed: "Filter red",
  filterGreen: "Filter green",
  filterBlue: "Filter blue",
  preserveLuminosity: "Preserve luminosity",
  compositeCurve: "Composite curve (256 levels)",
  channelCurves: "Channel curves (red, green, blue)",
  name: "Name",
  visible: "Visible",
  opacity: "Opacity",
  blendMode: "Blend mode",
  locked: "Locked",
  clipped: "Clipped",
  maskEnabled: "Enabled",
  source: "Source",
  order: "Stack position",
  pixelSource: "Replace pixels",
  fillOpacity: "Fill opacity",
  knockout: "Knockout",
  colorLabel: "Color label",
  lockTransparency: "Lock transparent pixels",
  lockPosition: "Lock position",
  lockAll: "Lock all",
  viewChanged: "Changed",
  viewAll: "All properties",
  findProperty: "Find a layer property",
  pixelLayer: "Pixel layer",
  adjustmentLayer: "Adjustment layer",
  smartObjectLayer: "Smart object",
  fillLayer: "Fill layer",
  maskAttached: "mask attached",
  kindAndMask: "{kind} · {mask}",
});

/** The header's kind line, a message key per layer kind. */
const KIND_LINE: Readonly<Record<string, string>> = {
  pixels: L.pixelLayer,
  adjustment: L.adjustmentLayer,
  smart: L.smartObjectLayer,
  fill: L.fillLayer,
};

/** The section titles of the field groups (the group names stay the ids). */
const GROUP_TITLES: Readonly<Record<string, string>> = {
  Layers: L.layers,
  Mask: L.mask,
  "Smart object": L.smartObject,
  Tone: L.adjustment,
  "Hue/saturation": L.hueSaturation,
  "Hue/saturation ranges": L.hueSaturationRanges,
  "Color balance": L.colourBalance,
  "Black & white": L.blackWhite,
  "Channel mixer": L.channelMixer,
  "Levels per channel": L.levelsPerChannel,
  "Photo filter": L.photoFilter,
  Curves: L.curves,
  Filters: L.filters,
};

/** The row labels in the editor's language, read when the panel is
 *  contributed (rows the map leaves out take the schema's own label). */
function labels(): Readonly<Record<string, string>> {
  const hsl = [L.hue, L.saturation, L.lightness];
  const hslLower = [L.hueLower, L.saturationLower, L.lightnessLower];
  const ranges = ["Reds", "Yellows", "Greens", "Cyans", "Blues", "Magentas"];
  const rgb: Array<[string, string]> = [
    ["r", L.red],
    ["g", L.green],
    ["b", L.blue],
  ];
  const mixSource: Array<[string, string]> = [
    ["r", L.fromRed],
    ["g", L.fromGreen],
    ["b", L.fromBlue],
    ["c", L.fromConstant],
  ];
  const tones: Array<[string, string]> = [
    ["sh", L.shadows],
    ["mid", L.midtones],
    ["hi", L.highlights],
  ];
  const balance: Array<[string, string]> = [
    ["Cr", L.cyanRed],
    ["Mg", L.magentaGreen],
    ["Yb", L.yellowBlue],
  ];
  const levels: Array<[string, string]> = [
    ["InBlack", L.inputBlack],
    ["InWhite", L.inputWhite],
    ["Gamma", L.gamma],
  ];
  return {
    ...Object.fromEntries(
      hsl.map((l, i) => [`hueSaturation.master[${i}]`, t(l)]),
    ),
    "hueSaturation.colorize[0]": t(L.colorize),
    ...Object.fromEntries(
      hslLower.map((l, i) => [
        `hueSaturation.colorize[${i + 1}]`,
        t(L.colorizeOf, { component: t(l) }),
      ]),
    ),
    ...Object.fromEntries(
      ranges.flatMap((r, i) =>
        hslLower.map((l, j) => [
          `hueSaturation.ranges[${i}][${j}]`,
          t(L.rangeOf, { range: hueSatRangeLabel(r), component: t(l) }),
        ]),
      ),
    ),
    ...Object.fromEntries(
      tones.flatMap(([k, tone]) =>
        balance.map(([b, axis]) => [
          `colorBalance.${k}${b}`,
          t(L.toneAxis, { tone: t(tone), axis: t(axis) }),
        ]),
      ),
    ),
    ...Object.fromEntries(
      rgb.flatMap(([o, out]) =>
        mixSource.map(([s, source]) => [
          `channelMixer.${o}${s}`,
          t(L.mixFrom, { out: t(out), source: t(source) }),
        ]),
      ),
    ),
    ...Object.fromEntries(
      rgb.flatMap(([c, channel]) =>
        levels.map(([k, level]) => [
          `levelsRgb.${c}${k}`,
          t(L.channelLevel, { channel: t(channel), level: t(level) }),
        ]),
      ),
    ),
    "photoFilter.fr": t(L.filterRed),
    "photoFilter.fg": t(L.filterGreen),
    "photoFilter.fb": t(L.filterBlue),
    "photoFilter.preserve": t(L.preserveLuminosity),
    "curves.composite": t(L.compositeCurve),
    "curves.channels": t(L.channelCurves),
    name: t(L.name),
    visible: t(L.visible),
    opacity: t(L.opacity),
    blendMode: t(L.blendMode),
    locked: t(L.locked),
    clipped: t(L.clipped),
    enabled: t(L.maskEnabled),
    source: t(L.source),
    order: t(L.order),
    pixelSource: t(L.pixelSource),
    fillOpacity: t(L.fillOpacity),
    knockout: t(L.knockout),
    colorLabel: t(L.colorLabel),
    lockTransparency: t(L.lockTransparency),
    lockPosition: t(L.lockPosition),
    lockAll: t(L.lockAll),
  };
}

/** Per-row presentation. The curves rows keep the typed list field (a
 *  number list; the channel tables as their JSON) rather than an items
 *  editor: both are nullable (null = curves off), and an items editor
 *  cannot start a list from null. The enums' words are the panel's own,
 *  in the editor's language. */
const rowOptions = (): Readonly<
  Record<string, Omit<PanelSchemaPropertyRow, "field" | "path" | "address">>
> => ({
  blendMode: {
    style: "select",
    options: IMAGE_SCHEMA.blendModes.map((value) => ({
      value,
      label: blendModeLabel(value),
    })),
  },
  knockout: {
    options: (["none", "shallow", "deep"] as const).map((value) => ({
      value,
      label: knockoutWord(value),
    })),
  },
  colorLabel: {
    options: COLOR_LABELS.map((value) => ({
      value,
      label: colorLabelWord(value),
    })),
  },
});

const layerList: PanelSchemaRow = {
  widget: "paged.list",
  list: {
    items: { kind: "binding", bind: BIND.layers },
    labelField: "name",
    secondaryField: "secondary",
    selectionBinding: BIND.layer,
  },
};

/** The adjustment sections, in panel order: a stable id, the field groups
 *  each shows (the master hue/saturation and its six ranges are one
 *  section, Direct Layout 25.02), and the adjustment kinds whose layer it
 *  is the ACTIVE section of. */
export const ADJUSTMENT_SECTIONS: ReadonlyArray<{
  id: string;
  groups: readonly string[];
  kinds: readonly string[];
}> = [
  {
    id: "tone",
    groups: ["Tone"],
    kinds: ["exposure", "brightnessContrast", "levels", "vibrance"],
  },
  {
    id: "hueSaturation",
    groups: ["Hue/saturation", "Hue/saturation ranges"],
    kinds: ["hueSaturation"],
  },
  { id: "colorBalance", groups: ["Color balance"], kinds: ["colorBalance"] },
  { id: "blackWhite", groups: ["Black & white"], kinds: ["blackWhite"] },
  { id: "channelMixer", groups: ["Channel mixer"], kinds: ["channelMixer"] },
  { id: "levelsPerChannel", groups: ["Levels per channel"], kinds: [] },
  { id: "photoFilter", groups: ["Photo filter"], kinds: ["photoFilter"] },
  { id: "curves", groups: ["Curves"], kinds: ["curves"] },
  {
    id: "filters",
    groups: ["Filters"],
    kinds: ["invert", "posterize", "threshold"],
  },
];

/**
 * The panel's schema, in the editor's language at the time it is called
 * (the bundle contributes it on activation).
 */
export function imagePropertiesPanel(): PanelSchema {
  const rowLabels = labels();
  const options = rowOptions();
  const rowsOf = (kind: string, group: string, address: PropertyFieldAddress) =>
    propertyRows(kind, pathsOf(group), address, {
      labels: rowLabels,
      row: (p) => options[p] ?? {},
    });
  const title = (group: string) => t(GROUP_TITLES[group] ?? group);
  return {
    id: PROPERTIES_PANEL_ID,
    title: t(L.title),
    icon: "panel-properties",
    defaultDock: "right",
    // Direct Layout 25.02: who every row below edits, kept in view.
    header: {
      title: { bind: BIND.headerTitle },
      detail: { bind: BIND.headerDetail },
      visible: { bind: BIND.hasLayer },
    },
    // The layer's own adjustment first, then the changed ones; a Changed
    // view and a searchable All properties view.
    arrange: {
      changedFirst: true,
      views: { changed: t(L.viewChanged), all: t(L.viewAll) },
      search: { placeholder: t(L.findProperty) },
    },
    sections: [
      {
        title: title("Layers"),
        // The blending options and locks sit with the layer's own rows.
        rows: [
          layerList,
          ...rowsOf(LAYER, "Layers", { bind: BIND.layer }),
          ...rowsOf(LAYER, "Blending", { bind: BIND.layer }),
        ],
      },
      {
        title: title("Mask"),
        visible: { bind: BIND.hasMask },
        rows: rowsOf(MASK, "Mask", { bind: BIND.mask }),
      },
      {
        title: title("Smart object"),
        visible: { bind: BIND.isSmart },
        rows: rowsOf(SMART, "Smart object", { bind: BIND.smartObject }),
      },
      ...ADJUSTMENT_SECTIONS.map(({ id, groups }) => ({
        id: `adjustment.${id}`,
        title: title(groups[0]!),
        detail: { bind: SECTION_BIND.detail(id) },
        collapsible: true,
        visible: { bind: BIND.isAdjustment },
        changed: { bind: SECTION_BIND.changed(id) },
        active: { bind: SECTION_BIND.active(id) },
        rows: groups.flatMap((group) =>
          rowsOf(ADJUSTMENT, group, { bind: BIND.adjustment }),
        ),
      })),
    ],
  };
}

/** Each adjustment path's default, from the generated wire schema. */
const ADJUST_DEFAULTS: ReadonlyMap<string, number | boolean | null> = new Map(
  ADJUST_ROWS.map((r) => [r.path, r.default]),
);

/** The value differs from its default (a float slot within rounding). */
function offDefault(path: string, v: { kind: string; value?: unknown }) {
  if (v.kind !== "value" || !ADJUST_DEFAULTS.has(path)) return false;
  const d = ADJUST_DEFAULTS.get(path);
  if (d === null) return v.value !== null && v.value !== undefined;
  if (typeof d === "number")
    return typeof v.value === "number" && Math.abs(v.value - d) > 1e-6;
  return v.value !== d;
}

/** Direct Layout 25.02: which adjustment sections hold values off their
 *  defaults, and which is the layer's own: its kind's section; for a
 *  stored chain, which names no kind, the one active before while it is
 *  still changed (an edit elsewhere does not move it), else the first
 *  changed one. */
export function adjustmentSections(
  values: Readonly<Record<string, { kind: string; value?: unknown }>>,
  adjustmentKind: string | null,
  before: string | null = null,
): { changed: ReadonlySet<string>; active: string | null } {
  const changed = new Set<string>();
  for (const { id, groups } of ADJUSTMENT_SECTIONS)
    if (
      groups.some((g) =>
        pathsOf(g).some((p) => values[p] && offDefault(p, values[p])),
      )
    )
      changed.add(id);
  const own = ADJUSTMENT_SECTIONS.find((s) =>
    s.kinds.includes(adjustmentKind ?? ""),
  );
  const kept = before !== null && changed.has(before) ? before : null;
  const active =
    own?.id ??
    kept ??
    ADJUSTMENT_SECTIONS.find((s) => changed.has(s.id))?.id ??
    null;
  return { changed, active };
}

/** Keep the layer list and the picked layer's derived addresses live.
 *
 *  Direct Layout 25.02: a layer change ENDS what the panel edits on the
 *  layer before. The moment the pick moves, the previous layer's mask,
 *  adjustment and smart-object addresses are withdrawn (their rows have
 *  no target, so nothing typed for one layer lands on another), and the
 *  new layer's are published once they are read. */
export function publishPropertyLists(host: BundleHost): Disposable {
  // The kind reads in words ("Smart object"), as the layer badges say it.
  const listed = listingHost(host, (path, value) =>
    path === "kind"
      ? t(layerBadge({ kind: value as LayerInfo["kind"] }).label)
      : value,
  );
  const list = publishObjectList(listed, {
    rows: BIND.layers,
    select: BIND.layer,
    selector: (sel) => (sel.length === 1 ? `${sel[0]} > ${LAYER}` : null),
    secondaryPath: "kind",
  });
  let generation = 0;
  /** The layer the derived bindings belong to, and its active section. */
  let shown: string | null = null;
  let activeBefore: string | null = null;
  const read = async (address: string, path: string): Promise<unknown> => {
    const v = await host.objects.get(address, path).catch(() => null);
    return v?.kind === "value" ? v.value : null;
  };
  const publishSections = (
    sections: { changed: ReadonlySet<string>; active: string | null },
    name: string,
  ) => {
    for (const { id } of ADJUSTMENT_SECTIONS) {
      host.bindings.publish(SECTION_BIND.changed(id), sections.changed.has(id));
      host.bindings.publish(SECTION_BIND.active(id), sections.active === id);
      if (sections.active === id)
        host.bindings.publish(SECTION_BIND.detail(id), name);
      else host.bindings.delete(SECTION_BIND.detail(id));
    }
  };
  const NONE = { changed: new Set<string>(), active: null };
  const withdraw = () => {
    for (const b of [BIND.mask, BIND.adjustment, BIND.smartObject])
      host.bindings.delete(b);
    host.bindings.publish(BIND.hasMask, false);
    host.bindings.publish(BIND.isAdjustment, false);
    host.bindings.publish(BIND.isSmart, false);
    host.bindings.publish(BIND.hasLayer, false);
    host.bindings.delete(BIND.headerTitle);
    host.bindings.delete(BIND.headerDetail);
    publishSections(NONE, "");
  };
  const derive = async () => {
    const mine = ++generation;
    const chosen = host.bindings.get(BIND.layer);
    const a = typeof chosen === "string" ? parseImageAddress(chosen) : null;
    const layer =
      a && a.kind === "layer" && a.layerId !== null ? (chosen as string) : null;
    if (layer !== shown) {
      shown = layer;
      activeBefore = null;
      withdraw();
    }
    if (!layer || !a || a.layerId === null) return;
    const [kind, hasMask, name, adjustmentKind] = await Promise.all([
      read(layer, "kind"),
      read(layer, "hasMask"),
      read(layer, "name"),
      read(layer, "adjustmentKind"),
    ]);
    const adjustment = layerAddress("adjustment", a.frameId, a.layerId);
    const values =
      kind === "adjustment"
        ? await host.objects.getAll(adjustment).catch(() => ({}))
        : {};
    if (mine !== generation) return;
    const at = (
      k: "mask" | "adjustment" | "smartObject",
      on: boolean,
      bind: string,
    ) => {
      if (on)
        host.bindings.publish(bind, layerAddress(k, a.frameId, a.layerId!));
      else host.bindings.delete(bind);
    };
    at("mask", hasMask === true, BIND.mask);
    at("adjustment", kind === "adjustment", BIND.adjustment);
    at("smartObject", kind === "smart", BIND.smartObject);
    host.bindings.publish(BIND.hasMask, hasMask === true);
    host.bindings.publish(BIND.isAdjustment, kind === "adjustment");
    host.bindings.publish(BIND.isSmart, kind === "smart");
    const label = typeof name === "string" ? name : "";
    const kindLine =
      typeof kind === "string" && KIND_LINE[kind] ? t(KIND_LINE[kind]) : "";
    host.bindings.publish(BIND.headerTitle, label);
    host.bindings.publish(
      BIND.headerDetail,
      hasMask === true && kindLine
        ? t(L.kindAndMask, { kind: kindLine, mask: t(L.maskAttached) })
        : kindLine,
    );
    host.bindings.publish(BIND.hasLayer, true);
    const sections =
      kind === "adjustment"
        ? adjustmentSections(
            values,
            typeof adjustmentKind === "string" ? adjustmentKind : null,
            activeBefore,
          )
        : NONE;
    activeBefore = sections.active;
    publishSections(sections, label);
  };
  const subs = [
    host.bindings.onDidChange((name) => {
      if (name === BIND.layer) void derive();
    }),
    host.objects.onDidChange(() => void derive()),
    // The layer picked may carry the same address in the next document:
    // what is shown of it is read again there.
    host.document.onDidOpen(() => {
      shown = null;
      void derive();
    }),
  ];
  void derive();
  return {
    dispose() {
      generation++;
      list.dispose();
      for (const s of subs) s.dispose();
    },
  };
}
