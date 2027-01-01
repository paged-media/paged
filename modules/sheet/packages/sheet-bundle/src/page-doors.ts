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

// The page modules' requests and answers (sheet ADR 537;
// `sheet_file::page::doors` is their Rust side). What a placed table or chart
// is made of is decided there. A caller here reads what a door asks for, and
// applies the operations it answers with.

import type {
  ElementId,
  Mutation,
  PageId,
  PropertyPath,
  SwatchSpec,
  Value,
} from "@paged-media/plugin-api";
import type {
  Bounds,
  ChartGeometry,
  FramePrint,
  FrameSizing,
  FrameView,
  LoweredContent,
  LoweredStyle,
} from "../../sheet-host-model/src";

/** A text to measure, in the face and size it is set in. */
export interface TextToMeasure {
  family: string;
  style: string | null;
  text: string;
  sizePt: number;
}

export interface TextMetrics {
  advance: number;
  ascender: number;
  descender: number;
}

/** One per text asked for; null for what could not be measured. */
export type Metrics = (TextMetrics | null)[];

/** The ids the document holds; one that could not be read is left out, and
 *  nothing of its kind is made. */
export interface KnownIds {
  colors?: string[];
  cellStyles?: string[];
}

/** What to read before a table or a chart is written. */
export interface PageNeeds {
  texts: (TextToMeasure | null)[];
  colors: boolean;
  gradients: boolean;
  cellStyles: boolean;
  /** Where the frame stands. */
  place: boolean;
  /** The page's place in its spread. */
  origin: boolean;
  /** What the page cannot hold. */
  losses: string[];
}

/** What a placed frame shows, as its binding records it. */
export interface BindingArg {
  sheet: string;
  range: string;
  contentVersion?: number;
  view?: FrameView;
  print?: FramePrint;
  sizing?: FrameSizing;
}

/** What a table shows, and the widths of its columns. */
export interface ShownContent {
  content: LoweredContent;
  widths: number[];
}

/** Operations to apply together. `styles` is the cells' text formatting,
 *  which can name something the document has lost: a batch refused with it
 *  may be applied without. */
export interface PageBatch {
  ops: Mutation[];
  styles: Mutation[];
}

/** An item that carries this plugin's metadata. */
export interface StampedItem {
  element: ElementId;
  value: string;
}

export interface NewTableArg {
  content: LoweredContent;
  binding: BindingArg;
  sheet: number;
  pageId: PageId;
  pageOrigin?: [number, number];
  bounds: Bounds;
  fitHeight?: boolean;
  metrics: Metrics;
}

/** A chain of frames a range goes on over. */
export interface ChainArg {
  storyId: string;
  /** Its first frame. */
  head: string;
  binding: BindingArg;
  areas: string[];
  repeatHeaderRows: number;
}

/** A page's size and its margins `[top, left, bottom, right]`, pt. */
export interface PageBox {
  width: number;
  height: number;
  margins: Bounds;
}

/** Which part of the workbook a colour is from. */
export type PaletteFacet =
  "chart" | "dataBar" | "cellFill" | "cellText" | "cellStroke";

/** A swatch a placement of the workbook makes in the document. */
export interface PaletteEntry {
  spec: SwatchSpec & { selfId: string; name: string };
  facet: PaletteFacet;
  /** Canonical, without `#`. */
  hex: string;
}

/** A shape's preset as the workbook takes it. */
export interface PresetWrite {
  id: string;
  name: string;
  adjusts: [string, string][];
}

/** A table as the document has it. */
export interface TableNow {
  rows: number;
  columns: number;
  headerRows: number;
  footerRows: number;
  cells: { row: number; column: number; text: string }[];
}

/** What a table shows, and what the document made of it. */
export interface StandingArg {
  /** What the workbook last wrote; left out when it is not known. */
  shown?: ShownContent;
  /** The table read off the page: its bands and the texts typed into it are
   *  told from this. */
  now?: TableNow;
  /** The rows of the document's own header band, where nothing changed since
   *  they were counted. */
  headerRows?: number;
}

/** A cell whose text the document changed. */
export interface PageEdit {
  /** What the workbook wrote, empty for an empty cell. */
  was: string;
  text: string;
}

/** What became of the texts typed into the tables (sheet ADR 542). */
export interface PageOutcome {
  /** Still there: the workbook's value is what it was. */
  kept: PageEdit[];
  /** Gone: the workbook's value changed, or its row went. */
  replaced: PageEdit[];
  /** A new table took the place of one the document had reshaped. */
  reshaped: boolean;
}

/** A placed table as the document has it. */
export interface PlacedArg extends StandingArg {
  frameId: string;
  storyId: string;
  tableId: string;
  sheet: number;
  at?: FrameAt;
  /** The items drawn with it, where this session drew them. */
  art?: string[];
  /** Else the mark in its record that they carry. */
  drawn?: string;
  stamped?: StampedItem[];
}

export interface PageDoors {
  read: { ask: { content: LoweredContent }; answer: PageNeeds };
  /** New tables, each in its frame (handles `f0`, `t0`, `f1`, …); with
   *  `gapPt`, each under the one before. */
  place: {
    ask: { tables: NewTableArg[]; gapPt?: number; known: KnownIds };
    answer: PageBatch & {
      tables: { bounds: Bounds; widths: number[]; drawn: string | null }[];
    };
  };
  /** A placed table as `next`: on the same table, or on a new one (`t0`,
   *  `anew`) when `shown` is left out or the document reshaped it. */
  refresh: {
    ask: {
      placed: PlacedArg;
      next: LoweredContent;
      metrics: Metrics;
      binding: BindingArg;
      known: KnownIds;
    };
    answer: PageBatch & {
      widths: number[];
      drawn: string | null;
      headerRows: number;
      anew: boolean;
      outcome: PageOutcome;
    };
  };
  /** A placed table off the page, with all that was drawn over it. */
  remove: { ask: { placed: PlacedArg }; answer: Mutation };
  stamp: {
    ask: {
      frameId: string;
      storyId: string;
      tableId: string;
      drawn?: string;
      shown: ShownContent;
      binding: BindingArg;
    };
    answer: Mutation;
  };
  /** A range over a chain; new tables are `c<page>`. `recorded`: the batch
   *  carries the chain's record. */
  paginate: {
    ask: {
      chain: ChainArg;
      pages: { content: LoweredContent; metrics: Metrics }[];
      tables: ({ tableId: string } & StandingArg)[];
      known: KnownIds;
    };
    answer: PageBatch & {
      widths: number[][];
      headerRows: number[];
      recorded: boolean;
      outcome: PageOutcome;
    };
  };
  chainRecord: {
    ask: { chain: ChainArg; pages: ShownContent[]; tables: string[] };
    answer: Mutation;
  };
  readChart: { ask: { geometry: ChartGeometry }; answer: PageNeeds };
  chart: {
    ask: {
      geometry: ChartGeometry;
      pageId: PageId;
      pageOrigin?: [number, number];
      corner: [number, number];
      binding: BindingArg;
      metrics: Metrics;
      known: KnownIds;
    };
    answer: {
      ops: Mutation[];
      /** The handle of the element that carries the binding. */
      anchor: string | null;
      /** Where that element stands. */
      art: Bounds | null;
      box: Bounds;
    };
  };
  tableBox: {
    ask: { content: LoweredContent; corner?: [number, number] };
    answer: Bounds;
  };
  /** Where a table goes that reaches past its page; null when it does not. */
  flowBox: {
    ask: { page: PageBox; bounds: Bounds; content: LoweredContent };
    answer: Bounds | null;
  };
  chartBox: { ask: { page: PageBox; selection?: Bounds }; answer: Bounds };
  /** A chart's box carried along with its art; null when it has not moved. */
  follow: {
    ask: { chart: Bounds; art: Bounds; now: Bounds; scale: boolean };
    answer: Bounds | null;
  };
  presetWrites: {
    ask: { items: { value: string; preset: string }[] };
    answer: PresetWrite[];
  };
  /** The number of a workbook that takes the place of those with the numbers
   *  `held`, the items with the metadata `values` on the pages (sheet
   *  ADR 543); null for a document's first. */
  nextWorkbook: {
    ask: { held: (number | null)[]; values: string[] };
    answer: number | null;
  };
  palette: {
    ask: { charts: ChartGeometry["prims"][]; regions: LoweredContent[] };
    answer: PaletteEntry[];
  };
  swatches: {
    ask: { facet: PaletteFacet; colors: string[]; known: KnownIds };
    answer: { ops: Mutation[]; ids: (string | null)[] };
  };
  textProps: {
    ask: { styles: LoweredStyle[] };
    answer: { path: PropertyPath; value: Value }[][];
  };
}

/** Ask the page modules. */
export type PageDoor = <D extends keyof PageDoors>(
  door: D,
  ask: PageDoors[D]["ask"],
) => PageDoors[D]["answer"];

/** Where a frame stands on its page. */
export interface FrameAt {
  pageId: PageId;
  pageOrigin?: [number, number];
  bounds: Bounds;
  itemTransform?: [number, number, number, number, number, number] | null;
}
