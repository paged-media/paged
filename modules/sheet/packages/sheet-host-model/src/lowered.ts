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

// LoweredContent — the TS MIRROR of the Rust lowering IR (sheet-lower,
// spec §8.2). The Rust side serialises camelCase (serde
// rename_all="camelCase"); this file is the host-side CONTRACT for the
// already-computed output the engine hands across the wasm door. It is
// PURE DATA — zero spreadsheet semantics (CLAUDE.md hard rule: all
// Excel-like work happens in the Rust crates; this is the shape the
// translator and the panel consume).
//
// Coordinates are content-space points (pt): widths/heights and rule
// offsets are relative to the lowered region's own top-left origin. The
// page modules (`sheet_file::page`) add the frame's page-local bounds
// origin to place them on the page (spec §8.5 content-space principle:
// the plugin always works in frame-content coordinates).
//
// CONTRACT NOTE (Phase-2 join): the `align` value is the lowercased serde
// rendering of the Rust `Align` enum — `rename_all="camelCase"` on the
// variants yields `"general"` (the Excel default), `"left"`, `"center"`,
// `"right"`. If the Rust side ends up emitting capitalised variants, the
// Phase-2 join fixes ONE side; THIS file is the authority for the wire
// shape and the translator reads it verbatim.

/** Horizontal cell alignment — the serde-camelCased `Align` variants.
 *  `"general"` is Excel's default (numbers right, text left), resolved
 *  in Rust; the lowered text is already the formatted value, so the
 *  translator treats alignment as an opaque tag it forwards. */
import type { LossEntry, PageId, RasterOp } from "@paged-media/plugin-api";

import type { ChartPrimitive, NativeFx } from "./chart";

export type Align = "general" | "left" | "center" | "right";

/** One column's geometry: its sparse model index + lowered width (pt). */
export interface LoweredColumn {
  index: number;
  widthPt: number;
}

/** One lowered cell: the column it sits in, the FORMATTED text (the
 *  number-format output IS the text — spec §8.3), and its alignment.
 *  `styleKey` (IR v2, M1 style-map track) indexes into
 *  `LoweredContent.styles`; `0` is the default style. ADDITIVE — optional
 *  here so hand-written fixtures stay valid; the Rust engine always emits
 *  it (`0` in T0). */
export interface LoweredCell {
  col: number;
  text: string;
  align: Align;
  styleKey?: number;
  /** The number format's repeat-fill character (`*x`). When set, `text`
   *  holds a TAB where the fill stands: the part before sits at the cell's
   *  left edge, the part after at its right edge, the character repeating
   *  between (the page: a right tab stop with this leader at the cell's
   *  inner width). */
  fill?: string;
  /** A rich-text cell's runs (W2.2); their texts spell `text`. */
  runs?: LoweredRun[];
}

/** One visual cell style (IR v2, M1 style-map track) — the mirror of the
 *  Rust `LoweredStyle`. `key` indexes `LoweredContent.styles`; the rest is
 *  a flat, host-ready style description. T0 emits only the default (key 0,
 *  all-false / all-undefined); the style-map track fills real entries in
 *  Phase B. ADDITIVE on the wire. */
/** A theme slot and the DrawingML transforms after it (`["lumMod", 60000]`),
 *  the reference a swatch follows (engine ADR 1056). */
export interface ThemeRefIr {
  slot: string;
  transforms?: [string, number][];
}

export interface LoweredStyle {
  key: number;
  bold: boolean;
  italic: boolean;
  fontSizePt?: number | null;
  fontName?: string | null;
  fillRgb?: string | null;
  textRgb?: string | null;
  borderTop: boolean;
  borderRight: boolean;
  borderBottom: boolean;
  borderLeft: boolean;
  /** Wave 6 (additive; omitted on the wire when default): underlined text. */
  underline?: boolean;
  /** Vertical alignment in the cell: `"top"`, `"center"`, `"justify"` or
   *  `"distributed"` (absent = the sheet default, bottom). */
  vAlign?: string | null;
  /** Wrap text inside the cell. */
  wrap?: boolean;
  /** The per-edge border lines behind the `border*` presence flags: the
   *  xlsx line style, its weight (pt) and colour (`#RRGGBB`, absent = auto). */
  borderLines?: BorderLines;
  /** Excel's indent (`<alignment indent>`), in points (one level is
   *  6.75 pt); absent = none. */
  indentPt?: number | null;
  // ── W2.2 (sheet ADR 518), each absent when default ──
  /** The document swatch the fill names (the page uses it instead of a
   *  minted swatch). */
  fillSwatch?: string | null;
  /** The document swatch the text colour names. */
  textSwatch?: string | null;
  /** Engine ADR 1056 — the theme slot (and DrawingML transforms) the fill
   *  colour follows: the page mints the fill's swatch with this reference,
   *  so applying a theme recolours the cell. `fillRgb` is the colour it
   *  shows today. */
  fillTheme?: ThemeRefIr | null;
  /** The same for the text colour. */
  textTheme?: ThemeRefIr | null;
  /** A pattern fill (not solid); `fillRgb` holds its blend. */
  fillPattern?: FillPattern | null;
  /** A gradient fill; `fillRgb` holds its mean colour. */
  fillGradient?: FillGradient | null;
  /** `textRotation`: 1–90 counter-clockwise degrees, 91–180 clockwise
   *  (`value − 90`), 255 stacked (the text then holds one character per
   *  line). */
  rotation?: number | null;
  shrink?: boolean;
  strike?: boolean;
  /** `superscript` / `subscript`. */
  vertAlign?: string | null;
  /** `double` / `singleAccounting` / `doubleAccounting`. */
  underlineStyle?: string | null;
  /** `fill` / `justify` / `centerContinuous` / `distributed`. */
  hAlign?: string | null;
  /** The Excel named cell style (not Normal). */
  namedStyle?: string | null;
  /** Document character / paragraph / cell styles the cell maps to. */
  docCharStyle?: string | null;
  docParaStyle?: string | null;
  docCellStyle?: string | null;
}

/** A pattern fill (W2.2): the xlsx pattern and its colours. */
export interface FillPattern {
  pattern: string;
  fgRgb?: string | null;
  bgRgb?: string | null;
  fgSwatch?: string | null;
  bgSwatch?: string | null;
}

/** A gradient fill (W2.2). */
export interface FillGradient {
  kind: "linear" | "path";
  degree: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  stops: { position: number; rgb: string; swatch?: string | null }[];
}

/** One run of a rich-text cell: its text and style key. */
export interface LoweredRun {
  text: string;
  styleKey: number;
}

/** One border edge's line (Wave 6). */
export interface BorderLine {
  style: string;
  weightPt: number;
  rgb?: string | null;
  /** The document swatch the line colour names (W2.2). */
  swatch?: string | null;
}

/** The four edges' lines (an absent edge has none). */
export interface BorderLines {
  top?: BorderLine;
  right?: BorderLine;
  bottom?: BorderLine;
  left?: BorderLine;
  /** The diagonals (W2.2): bottom-left → top-right, top-left → bottom-right. */
  diagonalUp?: BorderLine;
  diagonalDown?: BorderLine;
}

/** One row's geometry + its populated cells (sparse — empty cells are
 *  simply absent). */
export interface LoweredRow {
  index: number;
  heightPt: number;
  cells: LoweredCell[];
}

/** One grid rule (a drawn line). `at` is the offset along the rule's
 *  cross-axis (y for an h-rule, x for a v-rule); `from`..`to` is the
 *  extent along the rule's own axis. All content-space pt. */
export interface Rule {
  at: number;
  from: number;
  to: number;
}

/** The h/v rule sets (spec §8.2 grid rules, content-space). */
export interface Rules {
  /** Horizontal rules — run along x at a given y (`at`). */
  h: Rule[];
  /** Vertical rules — run along y at a given x (`at`). */
  v: Rule[];
}

/** A merged span anchored at its top-left cell (spec §8.2 merges). */
export interface Merge {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

/** One conditional-formatting DATA BAR as a drawn rect (spec §8.2/§10.4 — the
 *  page-draw geometry lane). The rect is in content-space pt (origin = the
 *  region's top-left, the same system as `Rule`); `fillFraction` is the bar's
 *  value share of the cell width (`w` already encodes it), `fill` is the bar
 *  colour as `#RRGGBB`. The translator lowers each to a `paged.draw`
 *  `insertPath` (the native-vector lane, NOT a style fill). Mirror of the Rust
 *  `sheet_lower::DataBarRect`. */
export interface DataBarRect {
  row: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fillFraction: number;
  fill: string;
  /** W2.4: a negative bar. */
  negative?: boolean;
  /** Drawn as a gradient fading to white (the 2006 look). */
  gradient?: boolean;
  /** The bar's border colour. */
  border?: string | null;
  /** The axis x (content pt) when the bar range holds negatives. */
  axisX?: number | null;
  axisColor?: string | null;
  /** The document swatch the bar colour names. */
  swatch?: string | null;
}

/** One conditional-format icon (W2.4, icon sets): filled polygons in
 *  content space, drawn the same on the page and in the grid. */
export interface IconRect {
  row: number;
  col: number;
  x: number;
  y: number;
  size: number;
  set: string;
  index: number;
  shapes: { points: [number, number][]; fill: string }[];
}

/** The complete lowered region for one frame: column + row geometry,
 *  rules, and merges. The translator turns this into host mutations;
 *  it never computes any of it. `styles` (IR v2, M1 style-map track) is
 *  the style table `LoweredCell.styleKey` indexes; key 0 is the default.
 *  ADDITIVE — optional so existing fixtures stay valid; the Rust engine
 *  always emits it (a single default entry in T0). */
export interface LoweredContent {
  cols: LoweredColumn[];
  rows: LoweredRow[];
  rules: Rules;
  merges: Merge[];
  styles?: LoweredStyle[];
  /** Conditional-formatting data bars as drawn rects (spec §8.2 page-draw
   *  lane). ADDITIVE — optional so existing fixtures stay valid; the engine
   *  emits it (empty unless a data-bar cf rule covers numeric cells). */
  databars?: DataBarRect[];
  /** W2.4 — conditional-format icons. */
  icons?: IconRect[];
  /** How many leading rows are table HEADER rows (repeat on continuation
   *  frames): a frame page's frozen rows plus its printed heading row.
   *  ADDITIVE — absent means 0 (range lowerings, paginated pages). */
  headerRows?: number;
  /** Set on a frame page printed without
   *  gridlines (ADR 510): the table writes every cell edge as no line
   *  instead of leaving it to the document's default stroke. Absent on
   *  every other lowering, whose missing rules mean "unspecified". */
  noGridlines?: true;
  /** Set on a frame page: the left and
   *  right text inset of every cell with text, pt — the grid's own text
   *  padding, so the page sets the text where the grid drew it (ADR 510). */
  textInsetPt?: number;
  /** The sparklines in this content's
   *  cells (sheet indices), each with its chart primitives in its cell box
   *  (W4 `sparklineGeometry`). The page draws them over the table like
   *  data bars. */
  sparklines?: {
    row: number;
    col: number;
    wPt: number;
    hPt: number;
    prims: ChartPrimitive[];
  }[];
  /** W2.3 — the pictures anchored in this content's cells (tracks and
   *  frame pages), each at its anchor cell plus an offset, with the image as
   *  a `data:` URI. The page places them over the table like data bars (an
   *  image frame each, refreshed with the table). */
  pictures?: LoweredPicture[];
  /** Sheet ADR 530 — the drawing shapes and connectors anchored in this
   *  content's cells, their outlines evaluated in the engine (the shared
   *  DrawingML geometry), drawn over the table like the pictures. */
  shapes?: LoweredShape[];
}

/** One anchor of a shape contour with its control points (pt, relative to
 *  the shape's anchor box). */
export interface LoweredShapeAnchor {
  anchor: [number, number];
  left: [number, number];
  right: [number, number];
}

/** One path of a shape: its contours (`subpathStarts` lists where each
 *  begins when there are several) and what the geometry paints of them. */
export interface LoweredShapeItem {
  anchors: LoweredShapeAnchor[];
  subpathStarts?: number[];
  closed: boolean;
  filled: boolean;
  stroked: boolean;
  /** Engine ADR 1096 — the engine preset the anchors are drawn from, its
   *  box (`frame`, `[x, y, w, h]`) relative to the anchor box like the
   *  anchors: offset with them and set as `frameShapePreset`. Absent for a
   *  custom geometry and a preset drawn turned in its anchors. */
  preset?: LoweredPreset;
  /** Engine ADR 1093 (amendment 2) — Office's line ends of an open item
   *  (`frameStrokeStart/EndOfficeHead`), and the nearest InDesign arrowhead
   *  (an `ArrowheadType` token) set beside them for IDML. */
  startHead?: OfficeLineEnd;
  endHead?: OfficeLineEnd;
  startArrowhead?: string;
  endArrowhead?: string;
}

/** Engine ADR 1096 — `paged_model::live_shape::PresetShape` on the wire
 *  (the `frameShapePreset` value's JSON). */
export interface LoweredPreset {
  name: string;
  adjusts?: [string, string][];
  frame: [number, number, number, number];
  flipH?: boolean;
  flipV?: boolean;
  part?: "all" | "fill" | "detail";
  key?: string;
}

/** Engine ADR 1093 (amendment 2) — `paged_model::OfficeLineEnd`. */
export interface OfficeLineEnd {
  kind: "triangle" | "stealth" | "diamond" | "oval" | "arrow";
  w?: "sm" | "med" | "lg";
  len?: "sm" | "med" | "lg";
}

/** Sheet ADR 530 — one shape placed over a page table (see
 *  {@link LoweredContent.shapes}). */
export interface LoweredShape {
  id: string;
  name: string;
  row: number;
  col: number;
  /** The anchor box's top-left inside the anchor cell, and its size (pt). */
  dx: number;
  dy: number;
  wPt: number;
  hPt: number;
  items: LoweredShapeItem[];
  /** Engine ADR 1096 — the items' transform `[a, b, c, d, tx, ty]` in the
   *  anchor box's coordinates (a live preset's rotation about the box's
   *  centre); absent when its anchors are drawn as placed. */
  transform?: [number, number, number, number, number, number];
  /** The URL its click action opens (`a:hlinkClick`; sheet ADR 531): an
   *  item hyperlink on the shape's first path. */
  link?: string;
  /** Fill, outline, opacity and effects as the shared DrawingML mapper
   *  lowered them. */
  fx?: NativeFx;
  /** What the page cannot hold of the shape, one entry per kind. */
  losses?: LossEntry[];
}

/** W2.3 — one picture placed over a page table (see
 *  {@link LoweredContent.pictures}). */
export interface LoweredPicture {
  id: string;
  row: number;
  col: number;
  /** The top-left inside the anchor cell (pt). */
  dx: number;
  dy: number;
  wPt: number;
  hPt: number;
  inCell: boolean;
  /** The image (`data:<type>;base64,…`). */
  uri: string;
  /** A drawing picture's opacity and effects, as the shared DrawingML
   *  mapper lowered them (sheet ADR 527). */
  fx?: NativeFx;
  /** The picture corrections the engine's filter stack holds (`a:lum`,
   *  `a:duotone`, `a:grayscl`, `a:biLevel`, `a:hsl`, `a:blur`, …; sheet ADR
   *  529): set on the frame as `frameImageAdjustments`, so they apply in
   *  every output and stay editable in the picture panel. */
  adjustments?: RasterOp[];
  /** A cropped picture's (`a:srcRect`) placement in its frame: the engine's
   *  inner image transform `[a, b, c, d, e, f]` in the frame's own box,
   *  set as `imageContentTransform` (sheet ADR 529). */
  placement?: [number, number, number, number, number, number];
  /** The URL its click action opens (`a:hlinkClick`; sheet ADR 531): an
   *  item hyperlink on the frame, the engine's own link model. */
  link?: string;
  /** What the page cannot hold of its look, one entry per kind. */
  losses?: LossEntry[];
}

/** The `index` of a frame page's printed heading row and heading column
 *  (Rust `sheet_lower::HEADING_INDEX`, `u32::MAX`): no sheet track has it.
 *  A frame page's other rows/cols carry SHEET indices (a refresh after a
 *  scroll aligns tracks by them). */
export const HEADING_INDEX = 0xffffffff;

/** One paginated frame (the TS MIRROR of the Rust `sheet_lower::Page`,
 *  Wave 2D / S-05). The engine threads a tall range across the host frame
 *  chain's content boxes and returns one `Page` per filled frame — each a
 *  self-contained `LoweredContent` (header band + that frame's body rows,
 *  re-based to 0) plus the chain index it targets and continuation flags.
 *  PURE DATA — the host translator compiles `content` exactly like a
 *  single-frame lowering. serde camelCase on the Rust side. */
export interface Page {
  /** Index into the caller's frame list (the chain order) this page fills. */
  frameIndex: number;
  /** The lowered content for this frame (header band + body rows, re-based). */
  content: LoweredContent;
  /** `true` when more body rows follow on a later frame (drives the
   *  continued-marker chrome; only ever set when the option is on). */
  continued: boolean;
  /** `true` when this frame holds a single block/row taller than the whole
   *  frame — the spec's pathological case, placed alone and flagged. */
  oversize: boolean;
  /** Which range of a sequence this page shows (`paginate_areas`, a print
   *  area of several ranges); 0 for a single range. Absent from an older
   *  engine. */
  area?: number;
}

/** The row and column a sheet cell has in the table of `content`, or null
 *  for a cell that is not in it. */
export function tableCellPositionOf(
  content: LoweredContent,
  sheetRow: number,
  sheetCol: number,
): { row: number; col: number } | null {
  const row = content.rows.findIndex((r) => r.index === sheetRow);
  const col = content.cols.findIndex((c) => c.index === sheetCol);
  return row < 0 || col < 0 ? null : { row, col };
}

/** A box on a page, `[top, left, bottom, right]` in pt. */
export type Bounds = [number, number, number, number];

/** A page and a box on it. */
export interface Placement {
  pageId: PageId;
  bounds: Bounds;
}

/** The id of the document swatch that follows theme reference `ref` for a
 *  cell's fill or text (engine ADR 1056); the page modules mint it. */
export function themeSwatchId(
  facet: "cellFill" | "cellText",
  ref: ThemeRefIr,
): string {
  const steps = (ref.transforms ?? []).map(([op, v]) => `${op}${v}`).join("");
  const prefix = facet === "cellFill" ? "CellFill" : "CellText";
  return `Color/uPagedSheet${prefix}Theme${ref.slot}${steps}`;
}
