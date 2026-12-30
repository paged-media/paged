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

// The object model's KINDS (ADR 323): their schema rows, which the
// manifest's object-model/<kind>.json files are generated from, and their
// addresses. `<frame>` is the frame's Self id and `<layerId>` the engine's
// stable layer id: SESSION handles. InDesign renumbers Self ids and drops
// the container parts, so nothing persisted names one; a stored binding
// selects by layer `name` inside a frame it finds by name or label.

import type {
  Address,
  PropertySchema,
  StructField,
} from "@paged-media/plugin-api";

import { adjustSchemaRows, IMAGE_SCHEMA } from "./adjust";

export const PLUGIN_ID = "media.paged.image";
export const KIND_PREFIX = `plugin:${PLUGIN_ID}/`;

/** The quarter turns and flips, by the engine's names. */
export const QUARTER_TURNS = [
  "rotateCw",
  "rotateCcw",
  "rotate180",
  "flipHorizontal",
  "flipVertical",
] as const;

/** The nine-point anchor of Canvas Size: where the old canvas sits. */
export const ANCHORS = [
  "topLeft",
  "top",
  "topRight",
  "left",
  "center",
  "right",
  "bottomLeft",
  "bottom",
  "bottomRight",
] as const;

/** The `filter` row's value type, and `filterRegion`'s fields beside
 *  `layer`: the chain, a rectangle, a mask given as data, the live
 *  selection. */
export const FILTER_FIELDS = {
  params: { kind: "struct", fields: {}, open: true },
  region: { kind: "bounds", optional: true },
  mask: {
    kind: "struct",
    optional: true,
    fields: {
      polygons: {
        kind: "list",
        of: { kind: "list", of: { kind: "point" } },
        optional: true,
      },
      ops: {
        kind: "list",
        of: { kind: "enum", members: ["add", "subtract", "intersect"] },
        optional: true,
      },
      fillRule: {
        kind: "enum",
        members: ["nonzero", "evenodd"],
        optional: true,
      },
      alpha: { kind: "bytes", optional: true },
      feather: { kind: "number", optional: true },
    },
  },
  selection: { kind: "bool", optional: true },
} as const satisfies Record<string, StructField>;

const BLEND_MODES = IMAGE_SCHEMA.blendModes;

const IMAGE_ROWS: PropertySchema[] = [
  {
    path: "width",
    type: { kind: "number", integer: true },
    access: "readOnly",
    summary: "Canvas width in image pixels.",
  },
  {
    path: "height",
    type: { kind: "number", integer: true },
    access: "readOnly",
    summary: "Canvas height in image pixels.",
  },
  {
    path: "layerCount",
    type: { kind: "number", integer: true },
    access: "readOnly",
  },
  {
    path: "revision",
    type: { kind: "number", integer: true },
    access: "readOnly",
    summary:
      "The stored revision the frame's marker points at; 0 = never committed.",
  },
  {
    path: "canvasSize",
    type: {
      kind: "struct",
      fields: {
        width: { kind: "number", integer: true },
        height: { kind: "number", integer: true },
        anchor: { kind: "enum", members: ANCHORS, default: "center" },
      },
    },
    summary:
      "Canvas Size over every layer: the old canvas sits at `anchor`; added area is transparent. Reads the current size.",
  },
  {
    path: "crop",
    type: { kind: "bounds" },
    summary:
      "Crop every layer to [top, left, bottom, right] (image pixels). Reads the whole canvas.",
  },
  {
    path: "transform",
    type: { kind: "enum", members: ["none", ...QUARTER_TURNS] },
    default: "none",
    summary:
      "An action: writing a quarter turn or a flip transforms every layer; reads none.",
  },
  {
    path: "nextLayerId",
    type: { kind: "number", integer: true },
    access: "readOnly",
    summary:
      "The id the next new layer takes (a session handle), so a batch that creates a layer can address it.",
  },
  {
    path: "pending",
    type: { kind: "bool" },
    access: "readOnly",
    summary:
      "The frame still shows an older composite: a revision of an earlier version, which the editor finishes when the frame opens there.",
  },
];

/** The pixels themselves, as a picture file. The registry would add the row
 *  from the kind's `content`; declared, a host without this code has it too. */
const contentRow = (summary: string): PropertySchema => ({
  path: "content",
  type: { kind: "bytes" },
  heavy: true,
  summary,
});

const LAYER_ROWS: PropertySchema[] = [
  {
    path: "name",
    type: { kind: "text" },
    summary: "The layer's name (what a stored binding selects by).",
  },
  { path: "visible", type: { kind: "bool" }, default: true },
  {
    path: "opacity",
    type: { kind: "number", unit: "percent" },
    range: { min: 0, max: 100 },
    default: 100,
  },
  {
    path: "blendMode",
    type: { kind: "enum", members: BLEND_MODES },
    default: "normal",
    summary:
      "A registered compose.* kernel (generated from the kernel registry).",
  },
  {
    path: "order",
    type: { kind: "number", integer: true },
    range: { min: 0 },
    summary: "Stack position, 0 = bottom.",
  },
  {
    path: "locked",
    type: { kind: "bool" },
    default: false,
    summary: "Locks the layer's PIXELS; its properties stay editable.",
  },
  {
    path: "clipped",
    type: { kind: "bool" },
    default: false,
    summary: "Clipped to the layer beneath.",
  },
  {
    path: "kind",
    type: {
      kind: "enum",
      members: ["pixels", "adjustment", "smart", "fill"],
    },
    access: "readOnly",
  },
  {
    path: "fillOpacity",
    type: { kind: "number", unit: "percent" },
    range: { min: 0, max: 100 },
    default: 100,
    summary:
      "Fill opacity: the layer's own pixels, apart from its opacity (on the eight special " +
      "blend modes it acts inside the blend).",
  },
  {
    path: "knockout",
    type: { kind: "enum", members: ["none", "shallow", "deep"] },
    default: "none",
    summary:
      "Knockout: the layer cuts through the layers beneath it to its group's start (shallow) " +
      "or to the Background (deep).",
  },
  {
    path: "colorLabel",
    type: {
      kind: "enum",
      members: [
        "none",
        "red",
        "orange",
        "yellow",
        "green",
        "blue",
        "violet",
        "gray",
      ],
    },
    default: "none",
  },
  {
    path: "lockTransparency",
    type: { kind: "bool" },
    default: false,
    summary: "Paint, fills and filters keep every pixel's alpha.",
  },
  {
    path: "lockPosition",
    type: { kind: "bool" },
    default: false,
  },
  {
    path: "lockAll",
    type: { kind: "bool" },
    default: false,
    summary: "Pixels, transparency, position and the blending properties.",
  },
  {
    path: "adjustmentKind",
    type: { kind: "text" },
    access: "readOnly",
    summary:
      "An adjustment layer's kind (levels, curves, … ; chain for a stored chain), else absent.",
  },
  {
    path: "fillKind",
    type: { kind: "text" },
    access: "readOnly",
    summary: "A fill layer's kind (solid, gradient, pattern), else absent.",
  },
  {
    path: "id",
    type: { kind: "number", integer: true },
    access: "readOnly",
    summary: "The engine's stable layer id (a session handle).",
  },
  { path: "hasMask", type: { kind: "bool" }, access: "readOnly" },
  {
    path: "bounds",
    type: { kind: "bounds" },
    access: "readOnly",
    summary: "[top, left, bottom, right] in image pixels.",
  },
  {
    path: "filter",
    type: { kind: "struct", fields: FILTER_FIELDS },
    summary:
      "An action: writing runs a filter on the layer's pixels — `params` are adjustment-layer paths " +
      "(blur, sharpen, hue, invert, exposure, levels, …) — inside `region` ([top, left, bottom, right] " +
      "in image pixels; the whole canvas when absent), narrowed by `mask` (a selection as data: " +
      "`polygons` of [x, y] image pixels, each filled alone and unioned, or with `fillRule` " +
      "(`evenodd`, `nonzero`) filled together, so an inner polygon cuts a hole; `ops`, one of " +
      "`add`, `subtract`, `intersect` per polygon, folds the subtract and intersect polygons into " +
      "the add polygons' shape in order; `alpha`, one coverage byte per canvas pixel or an encoded " +
      "image of the canvas size, its luminance times its alpha; `feather`, σ px) and, with " +
      "`selection: true`, by the editor's selection of that frame (the open image's live selection, " +
      "or the one it kept when the frame closed, resampled when the canvas is the same image at " +
      "another size; refused where there is none). Partial coverage blends filtered and original " +
      "pixels. On the GPU where one exists, otherwise on the CPU twins of the same kernels " +
      "(ADR 465). Reads nothing.",
  },
  {
    path: "pixelSource",
    type: { kind: "asset" },
    // Up to 2 KiB of data: URL per layer: `getAll` skips it unless asked.
    heavy: true,
    summary:
      "Pixel replacement (Photoshop's pixel-replacement variable): an encoded image as bytes, base64 or a " +
      "data: URL. Placed as is, centred. Reads the last source applied.",
  },
  contentRow(
    "The layer's pixels on the whole canvas. Reads a PNG; takes a PNG, a JPEG or a PSD.",
  ),
];

const MASK_ROWS: PropertySchema[] = [
  {
    path: "enabled",
    type: { kind: "bool" },
    default: true,
    summary: "Whether the mask applies (disabling keeps the coverage).",
  },
  { path: "bounds", type: { kind: "bounds" }, access: "readOnly" },
  contentRow(
    "The mask's coverage on the whole canvas as grays, white shown. Reads a PNG; takes a PNG or a JPEG.",
  ),
];

const SMART_ROWS: PropertySchema[] = [
  {
    path: "source",
    type: { kind: "asset" },
    heavy: true,
    summary:
      "Replace contents: an encoded image (bytes, base64 or a data: URL) that becomes the preserved source.",
  },
  {
    path: "sourceWidth",
    type: { kind: "number", integer: true },
    access: "readOnly",
  },
  {
    path: "sourceHeight",
    type: { kind: "number", integer: true },
    access: "readOnly",
  },
  {
    path: "scale",
    type: { kind: "number" },
    access: "readOnly",
    summary:
      "Re-rendering at a new scale is a GPU resample: the editor's panel.",
  },
  {
    path: "renderPending",
    type: { kind: "bool" },
    access: "readOnly",
    summary:
      "Its smart filters still have to run, which happens in the editor.",
  },
];

export const KIND_ROWS = {
  image: IMAGE_ROWS,
  layer: LAYER_ROWS,
  mask: MASK_ROWS,
  adjustment: adjustSchemaRows(),
  smartObject: SMART_ROWS,
} as const;

export type ImageKind = keyof typeof KIND_ROWS;

export const KIND_TITLES: Record<ImageKind, string> = {
  image: "Image (layer stack)",
  layer: "Image layer",
  mask: "Layer mask",
  adjustment: "Adjustment layer",
  smartObject: "Smart object",
};

export const KIND_CONTENT: Partial<
  Record<ImageKind, { kind: "pixels"; mime: string[] }>
> = {
  layer: {
    kind: "pixels",
    mime: ["image/png", "image/jpeg", "image/vnd.adobe.photoshop"],
  },
  mask: { kind: "pixels", mime: ["image/png", "image/jpeg"] },
};

// ------------------------------------------------------------ addresses

export function imageAddress(frameId: string): Address {
  return `${KIND_PREFIX}image/${encodeURIComponent(frameId)}`;
}
export function layerAddress(
  kind: Exclude<ImageKind, "image">,
  frameId: string,
  layerId: number,
): Address {
  return `${KIND_PREFIX}${kind}/${encodeURIComponent(frameId)}/${layerId}`;
}

/** `{ kind, frameId, layerId }` of one of this plugin's addresses. */
export function parseImageAddress(
  address: Address,
): { kind: ImageKind; frameId: string; layerId: number | null } | null {
  if (!address.startsWith(KIND_PREFIX)) return null;
  const [kind, frame, layer, ...extra] = address
    .slice(KIND_PREFIX.length)
    .split("/");
  if (!kind || !(kind in KIND_ROWS) || !frame || extra.length > 0) return null;
  let frameId: string;
  try {
    frameId = decodeURIComponent(frame);
  } catch {
    return null;
  }
  if (kind === "image")
    return layer === undefined ? { kind, frameId, layerId: null } : null;
  if (layer === undefined || !/^\d+$/.test(layer)) return null;
  return { kind: kind as ImageKind, frameId, layerId: Number(layer) };
}
