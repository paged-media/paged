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

// A range of the workbook placed as a table on the page, and kept up to date.
//
// The engine says what the table shows (`placedRange`, `placedWindow`) and
// what it is made of (the page doors, sheet ADR 537). This module reads what
// they need of the document (`page-reads.ts`), applies the operations they
// answer with, one batch and one undo step per call, and records what was
// placed.

import type {
  BundleHost,
  ElementId,
  Mutation,
  MutationOutcome,
  PageId,
} from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";
import {
  HEADING_INDEX,
  cellOfA1,
  contentHash,
  rangeTopLeft,
  type FramePrint,
  type BindingData,
  type FrameSizing,
  type FrameView,
  type LoweredContent,
  type Placement,
} from "../../sheet-host-model/src";

import type { SheetEngine } from "./engine";
import { maxOf, minOf } from "./lists";
import { COMMANDS, NOTICES } from "./messages";
import type { BindingArg, PageBatch, PlacedArg, TableNow } from "./page-doors";
import {
  activePageId,
  ensureDocumentTheme,
  frameAt,
  knownIds,
  measure,
  originOf,
  outlineOf,
  pageBoxOf,
  pagesOf,
  selectionBox,
  selectionIsInView,
  stampedItems,
  tellOutcome,
} from "./page-reads";

/** How the handles of a sheet's shapes begin (`sheet_file::page::art`). */
const SHAPE_HANDLE = "sheetShape_";

type Box = { widthPt: number; heightPt: number };

/** A table on the page, as this session knows it. */
export interface LoweredTableInfo {
  frameId: string;
  storyId: string;
  tableId: string;
  sheet: number;
  range: string;
  /** The page the frame was placed on. */
  pageId?: PageId;
  /** What the table shows, which a refresh compares with. Unknown for a table
   *  of an earlier session whose content was not kept: a refresh puts a new
   *  table in its place. */
  content?: LoweredContent;
  /** Whether an earlier session wrote it and none since: the widths it shows
   *  may be those of the earlier rule (sheet ADR 544). */
  reopened?: boolean;
  /** The widths its columns have. */
  columnWidths?: number[];
  /** The workbook's version it shows. */
  contentVersion?: number;
  /** The items drawn with it (bars, icons, sparklines, pictures), which a
   *  refresh draws again. Unknown for a table of an earlier session. */
  art?: string[];
  /** The mark those items carry, which finds them again. */
  drawn?: string;
  /** The rows of a header band the document added above the workbook's. */
  headerRows?: number;
  /** Whether it shows texts the document typed over the workbook's (sheet
   *  ADR 542): the next refresh reads the page again. */
  typedOver?: boolean;
  /** Sheet ADR 510 — where the frame's window starts, what it prints, how
   *  its columns are sized, and the content box it fills. */
  view?: FrameView;
  print?: FramePrint;
  sizing?: FrameSizing;
  boxPt?: Box;
  /** The frames its story goes on in, in order: the window fills them all. */
  chain?: { frames: string[]; boxes: Box[] };
  /** What the window gives up of its box (pt) because the laid-out table did
   *  not fit it. */
  windowTrimPt?: number;
  /** The first sheet row of each frame of the chain, the head's first. */
  chainStarts?: number[];
}

/** How a range is placed. */
export interface LowerLaneOptions {
  /** Called with the table once it stands. */
  onLowered?: (info: LoweredTableInfo) => void;
  /** Where it goes; else where the active page's content starts. */
  placement?: Placement;
  /** Make the frame as tall as its table; else the placement's height is
   *  kept. Default: whether no placement was given. */
  fitHeight?: boolean;
  contentVersion?: number;
  /** What the range shows, when the caller has it. */
  content?: LoweredContent;
  /** Select the frame (default). */
  select?: boolean;
  /** `"window"`: the frame is a window onto the sheet (sheet ADR 510);
   *  `"flow"`: the range goes on over pages (sheet ADR 536); `"fit"` (the
   *  default): the range, its columns as wide as their text. */
  sizing?: FrameSizing;
  view?: Partial<FrameView>;
  print?: Partial<FramePrint>;
  /** A window's box, when it is not the range's own size. */
  boxPt?: Box;
}

/** Room (pt) added to a window as large as its tracks, so that a sum of
 *  floats never drops its last row or column. */
export const WINDOW_SLACK_PT = 0.5;

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** The box that shows all of `content`. */
export const boxOfContent = (content: LoweredContent): Box => ({
  widthPt: sum(content.cols.map((c) => c.widthPt)) + WINDOW_SLACK_PT,
  heightPt: sum(content.rows.map((r) => r.heightPt)) + WINDOW_SLACK_PT,
});

/** How a new placement is shown: nothing for a range of its own width. */
function viewOf(
  range: string,
  opts: LowerLaneOptions,
): Pick<LoweredTableInfo, "view" | "print" | "sizing"> {
  if (opts.sizing !== "window" && opts.sizing !== "flow") return {};
  return {
    view: {
      topLeft: opts.view?.topLeft ?? rangeTopLeft(range),
      lock: opts.view?.lock ?? false,
    },
    print: {
      headings: opts.print?.headings ?? false,
      gridlines: opts.print?.gridlines ?? false,
    },
    sizing: opts.sizing,
  };
}

const bindingOf = (
  info: Pick<LoweredTableInfo, "range" | "view" | "print" | "sizing">,
  sheet: string,
  contentVersion: number,
): BindingArg => ({
  sheet,
  range: info.range,
  contentVersion,
  view: info.view,
  print: info.print,
  sizing: info.sizing,
});

type ShownInfo = Omit<LoweredTableInfo, "frameId" | "storyId" | "tableId">;

/** What a placed table shows now: the window its frame is, or its range. */
export function placementContent(
  engine: SheetEngine,
  info: ShownInfo,
): LoweredContent {
  return (
    placementWindow(engine, info)?.content ??
    engine.placedRange(info.sheet, info)
  );
}

/** What a window shows (sheet ADR 510), the cells it covers and the first row
 *  of each of its frames; null for a table that shows its range, and for a
 *  window whose box is not known yet. */
export function placementWindow(
  engine: SheetEngine,
  info: ShownInfo,
): {
  content: LoweredContent;
  range: string | null;
  chainStarts?: number[];
} | null {
  const { view, boxPt } = info;
  if (info.sizing !== "window" || !view || !boxPt) return null;
  const first = cellOfA1(view.topLeft);
  if (!first || boxPt.widthPt <= 0 || boxPt.heightPt <= 0) return null;
  const { content, range, starts } = engine.placedWindow(info.sheet, {
    ...first,
    boxes: [boxPt, ...(info.chain?.boxes ?? [])],
    trimPt: info.windowTrimPt,
    print: info.print,
  });
  return {
    content,
    range,
    ...(starts.length > 0 ? { chainStarts: starts } : {}),
  };
}

/** What `ask` answers; or what it answers with the earlier column widths,
 *  when that is what the document recorded and the present answer is not
 *  (sheet ADR 544). Nothing but the width rule has changed then: a placed
 *  table keeps its widths until the workbook changes. */
export function asRecorded<T>(
  engine: SheetEngine,
  ask: () => T,
  recorded: (answer: T) => boolean,
): T {
  const now = ask();
  if (recorded(now) || !engine.withEarlierWidths) return now;
  const earlier = engine.withEarlierWidths(ask);
  return recorded(earlier) ? earlier : now;
}

/** What a refresh puts into the placed table `info`, and the window of a
 *  frame that has one. */
export function refreshedContent(
  engine: SheetEngine,
  info: ShownInfo & Pick<LoweredTableInfo, "content" | "reopened">,
): { win: ReturnType<typeof placementWindow>; next: LoweredContent } {
  const ask = () => {
    const win = placementWindow(engine, info);
    return { win, next: win?.content ?? engine.placedRange(info.sheet, info) };
  };
  if (!info.reopened || !info.content) return ask();
  const shown = JSON.stringify(info.content);
  return asRecorded(engine, ask, ({ next }) => JSON.stringify(next) === shown);
}

/** What the table of an earlier session shows now, `hash` being the content
 *  it was written with. */
export function contentAsRecorded<T extends ShownInfo>(
  engine: SheetEngine,
  info: T,
  hash: string,
): { info: T; content: LoweredContent } {
  return asRecorded(
    engine,
    () => untrimmed(engine, info, hash),
    ({ content }) => contentHash(content) === hash,
  );
}

/** A window that shows as many rows as were recorded, and not all that its
 *  frames would hold, had given some up (`windowTrimPt`): the binding says
 *  which rows it has, not that. */
function untrimmed<T extends ShownInfo>(
  engine: SheetEngine,
  info: T,
  hash: string,
): { info: T; content: LoweredContent } {
  const content = placementContent(engine, info);
  const last = cellOfA1(info.range.split(":").pop()!)?.row;
  if (info.sizing !== "window" || !info.boxPt || last === undefined)
    return { info, content };
  let at = { info, content };
  while (contentHash(at.content) !== hash) {
    const row = at.content.rows[at.content.rows.length - 1];
    if (!row || row.index <= last || row.heightPt <= 0)
      return { info, content };
    const windowTrimPt = (at.info.windowTrimPt ?? 0) + row.heightPt;
    const less = { ...info, windowTrimPt };
    at = { info: less, content: placementContent(engine, less) };
  }
  return at;
}

/** The view a window frame keeps when the user leaves its grid (sheet ADR
 *  510): what the grid showed must be on the page, and the page window
 *  moves only as far as that needs — the grid's headings take room, so a
 *  step that scrolled the grid by a row need not move the page. `page` is
 *  the page window's body tracks (sheet indices), `grid` the grid's. */
export function viewToContain(
  view: { row: number; col: number },
  page: { rows: readonly number[]; cols: readonly number[] },
  grid: { rows: readonly number[]; cols: readonly number[] },
): { row: number; col: number } {
  const axis = (first: number, p: readonly number[], g: readonly number[]) => {
    if (p.length === 0 || g.length === 0)
      return g.length > 0 ? minOf(g) : first;
    const gFirst = minOf(g);
    const gLast = maxOf(g);
    const pLast = maxOf(p);
    if (gFirst >= first && gLast <= pLast) return first;
    if (gFirst < first) return gFirst;
    return Math.min(gFirst, first + (gLast - pLast));
  };
  return {
    row: axis(view.row, page.rows, grid.rows),
    col: axis(view.col, page.cols, grid.cols),
  };
}

/** A frame page's body tracks (sheet indices): the printed heading and
 *  the frozen header rows / columns left out. */
export function pageBodyTracks(content: LoweredContent): {
  rows: number[];
  cols: number[];
} {
  const sheetTracks = (tracks: readonly { index: number }[]) =>
    tracks.map((x) => x.index).filter((i) => i !== HEADING_INDEX);
  return {
    rows: sheetTracks(content.rows.slice(content.headerRows ?? 0)),
    cols: sheetTracks(content.cols),
  };
}

/** Where `content` goes: at the selection, or at the start of the active page
 *  when nothing on the spread in view is selected. */
export async function placementForContent(
  host: BundleHost,
  engine: SheetEngine,
  content: LoweredContent,
): Promise<Placement | null> {
  const at = await selectionBox(host);
  const active = (await host.document.meta()).activePage ?? null;
  const counts =
    at &&
    (!active ||
      active === at.pageId ||
      selectionIsInView(await pagesOf(host), at.pageId, active));
  if (counts) {
    const corner: [number, number] = [at.bounds[0], at.bounds[1]];
    return {
      pageId: at.pageId,
      bounds: engine.page("tableBox", { content, corner }),
    };
  }
  const pageId = active ?? (await pagesOf(host))[0]?.selfId;
  return pageId
    ? { pageId, bounds: engine.page("tableBox", { content }) }
    : null;
}

/** Where the table of `content` goes when it reaches past the bottom edge of
 *  its page (sheet ADR 536): down to the bottom margin, and on over pages.
 *  Null when it ends on the page. */
export async function flowPlacement(
  host: BundleHost,
  engine: SheetEngine,
  { pageId, bounds }: Placement,
  content: LoweredContent,
): Promise<Placement | null> {
  const page = (await pagesOf(host)).find((p) => p.selfId === pageId);
  const box =
    page && engine.page("flowBox", { page: pageBoxOf(page), bounds, content });
  return box ? { pageId, bounds: box } : null;
}

/** Say, once a range is placed, that only its first rows are on the pages. */
export function tellFirstRows(
  host: BundleHost,
  cut: { shown: number; total: number },
): void {
  host.notify({
    action: t(NOTICES.placeRange),
    outcome: "success",
    prominent: true,
    title: t(NOTICES.firstRows, { shown: cut.shown, total: cut.total }),
    remedy: {
      label: t(COMMANDS.openGrid),
      command: "media.paged.sheet.command.openGrid",
    },
    key: "sheet.first-rows",
  });
}

/** Read what the document has to say about writing `contents`. */
export async function readFor(
  host: BundleHost,
  engine: SheetEngine,
  contents: readonly LoweredContent[],
) {
  const needs = contents.map((content) => engine.page("read", { content }));
  for (const { losses } of needs)
    if (losses.length > 0)
      host.log.warn(`placement: drawn without: ${losses.join("; ")}`);
  const [known, ...metrics] = await Promise.all([
    knownIds(host, needs),
    ...needs.map((n) => measure(host, n.texts)),
  ]);
  return { needs, known, metrics };
}

type Applied = Extract<MutationOutcome, { applied: true }>;

/** Apply a batch of the page modules, as one undo step. One refused with the
 *  cells' text formatting is tried without it: that can name a style the
 *  document has lost. Null when it is refused all the same, or no longer
 *  `holds`: the page it was made for has changed. */
export async function applyBatch(
  host: BundleHost,
  { ops, styles }: PageBatch,
  what: string,
  holds: () => boolean = () => true,
): Promise<Applied | null> {
  const lists = [[...ops, ...styles], ...(styles.length > 0 ? [ops] : [])];
  for (const list of lists) {
    const r = await host.document.mutate({ op: "batch", args: { ops: list } });
    if (r.applied) return r;
    host.log.warn(
      `${what}: the engine refused ${list.length} operations: ${JSON.stringify(r.error)}`,
    );
    if (!holds()) break;
  }
  return null;
}

/** The items a batch drew with the table whose frame has `handle`, or with
 *  the only one: every path and picture frame but the shapes of the sheet,
 *  which a refresh keeps (sheet ADR 530). The list is in the order they were
 *  made, each table's after its frame. */
function artOf(minted: Applied["minted"], handle?: string): string[] {
  const out: string[] = [];
  let ours = handle === undefined;
  for (const { element, handle: name } of minted ?? []) {
    if (handle !== undefined && element.kind === "textFrame" && name)
      ours = name === handle;
    if (
      ours &&
      (element.kind === "polygon" || element.kind === "rectangle") &&
      !name?.startsWith(SHAPE_HANDLE)
    )
      out.push(element.id);
  }
  return out;
}

/** The name of a sheet, as a binding has it. */
export const sheetNameOf = (engine: SheetEngine, sheet: number): string =>
  engine.listSheets().find((s) => s.id === sheet)?.name ?? String(sheet);

/** A range to place, and how. */
export interface AreaPlacement {
  range: string;
  opts: LowerLaneOptions;
}

/** Place ranges of a sheet, each as a table in a frame of its own, all in one
 *  undo step: the first where its placement says, each further one `gapPt`
 *  under the one before. The frames' ids in order, one that the engine did
 *  not name as null; null when nothing was placed. `clear` goes first. */
export async function lowerAreasToFrames(
  host: BundleHost,
  engine: SheetEngine,
  sheet: number,
  areas: readonly AreaPlacement[],
  gapPt?: number,
  clear: readonly Mutation[] = [],
): Promise<(string | null)[] | null> {
  const page = areas[0]?.opts.placement?.pageId ?? (await activePageId(host));
  if (!page) {
    host.log.warn("placement: no page to place on");
    return null;
  }
  await ensureDocumentTheme(host, engine);
  const placed = areas.map(({ range, opts }) => {
    const shown = { range, ...viewOf(range, opts) };
    const content = opts.content ?? engine.placedRange(sheet, shown);
    return { ...shown, opts, content };
  });
  const { needs, known, metrics } = await readFor(
    host,
    engine,
    placed.map((p) => p.content),
  );
  const pages = needs.some((n) => n.origin) ? await pagesOf(host) : [];
  const name = sheetNameOf(engine, sheet);
  const answer = engine.page("place", {
    tables: placed.map((p, i) => {
      const at = p.opts.placement ?? {
        pageId: page,
        bounds: engine.page("tableBox", { content: p.content }),
      };
      return {
        ...at,
        content: p.content,
        binding: bindingOf(p, name, p.opts.contentVersion ?? 0),
        sheet,
        pageOrigin: originOf(pages, at.pageId),
        fitHeight: p.opts.fitHeight ?? !p.opts.placement,
        metrics: metrics[i]!,
      };
    }),
    gapPt,
    known,
  });
  const done = await applyBatch(
    host,
    { ...answer, ops: [...clear, ...answer.ops] },
    "placement",
  );
  if (!done) return null;
  const minted = done.minted ?? [];
  const only = placed.length === 1;
  const made = (handle: string, kind: ElementId["kind"]) =>
    (
      minted.find((m) => m.handle === handle) ??
      (only ? minted.find((m) => m.element.kind === kind) : undefined)
    )?.element;
  const frames = placed.map((p, i): string | null => {
    const frame = made(`f${i}`, "textFrame");
    const table = made(`t${i}`, "table");
    const frameId = frame?.kind === "textFrame" ? frame.id : null;
    if (!frameId || table?.kind !== "table") {
      host.log.warn("placement: the engine did not name every table", done);
      return frameId;
    }
    p.opts.onLowered?.({
      frameId,
      storyId: table.id.story_id,
      tableId: table.id.table_id,
      sheet,
      range: p.range,
      pageId: i === 0 ? (p.opts.placement?.pageId ?? page) : page,
      content: p.content,
      columnWidths: answer.tables[i]!.widths,
      contentVersion: p.opts.contentVersion ?? 0,
      art: artOf(minted, only ? undefined : `f${i}`),
      drawn: answer.tables[i]!.drawn ?? undefined,
      view: p.view,
      print: p.print,
      sizing: p.sizing,
      ...(p.sizing === "window"
        ? { boxPt: p.opts.boxPt ?? boxOfContent(p.content) }
        : {}),
    });
    return frameId;
  });
  const selected = frames.flatMap((id, i) =>
    id && placed[i]!.opts.select !== false
      ? [{ kind: "textFrame" as const, id }]
      : [],
  );
  if (selected.length > 0) await host.selection.set(selected);
  return frames;
}

/** Place one range ({@link lowerAreasToFrames}); its frame's id, or null. */
export async function lowerSelectionToFrame(
  host: BundleHost,
  engine: SheetEngine,
  sheet: number,
  range: string,
  opts: LowerLaneOptions = {},
): Promise<string | null> {
  const ids = await lowerAreasToFrames(host, engine, sheet, [{ range, opts }]);
  return ids?.[0] ?? null;
}

/** Write a placed table's binding alone: its view changed, its cells did
 *  not. */
export async function stampPlacedView(
  host: BundleHost,
  engine: SheetEngine,
  info: LoweredTableInfo,
  sheetName: string,
): Promise<boolean> {
  if (!info.content) return false;
  const r = await host.document.mutate(
    engine.page("stamp", {
      frameId: info.frameId,
      storyId: info.storyId,
      tableId: info.tableId,
      drawn: info.drawn,
      shown: { content: info.content, widths: info.columnWidths ?? [] },
      binding: bindingOf(info, sheetName, info.contentVersion ?? 0),
    }),
  );
  return r.applied;
}

/** A table as the binding on the page says it is, after the document's
 *  history put an earlier one back. */
export function tableOfBinding(
  info: LoweredTableInfo,
  contentVersion: number,
  table: BindingData["table"],
  content: LoweredContent | null | undefined,
): LoweredTableInfo {
  if (!table) return { ...info, contentVersion };
  const { storyId, tableId, widths, drawn } = table;
  return {
    ...info,
    ...(storyId && tableId ? { storyId, tableId } : {}),
    contentVersion,
    content: content ?? undefined,
    columnWidths: [...widths],
    art: undefined,
    drawn,
  };
}

const hasShapes = (content: LoweredContent | undefined) =>
  (content?.shapes?.length ?? 0) > 0;

/** A placed table as the document has it, for a refresh of it. */
export interface TableOnPage {
  /** How often someone else changed the document. */
  changes(): number;
  /** Whether that may have changed this table since it was written. */
  changed(): boolean;
  read(): Promise<TableNow | undefined>;
}

/** Show `next` in a placed table's frame, as one undo step. A table whose
 *  content is known is changed cell by cell, below any header band of the
 *  document's, and keeps its id and what the document gave it; else a new
 *  one takes its place in the frame. What was drawn with it is drawn again
 *  where the frame stands now, and its shapes stay as they are (sheet ADR
 *  530). `page`: the table as the document has it; what someone typed into
 *  it stays until the workbook's own value there changes (sheet ADR 542). A
 *  refused change is made anew when the document changed meanwhile, else with
 *  a new table, and a refused table with a new frame where the old one stood.
 *  The table as it is now; null when nothing could be placed. */
export async function refreshLoweredTable(
  host: BundleHost,
  engine: SheetEngine,
  info: LoweredTableInfo,
  next: LoweredContent,
  contentVersion: number,
  sheetName: string,
  page?: TableOnPage,
): Promise<LoweredTableInfo | null> {
  const refresh = (from: LoweredTableInfo, table?: TableOnPage) =>
    refreshLoweredTable(
      host,
      engine,
      from,
      next,
      contentVersion,
      sheetName,
      table,
    );
  const { needs, known, metrics } = await readFor(host, engine, [next]);
  const read = needs[0]!;
  const shapes = hasShapes(next) || hasShapes(info.content) || !info.content;
  const at =
    read.place || shapes ? await frameAt(host, info.frameId) : undefined;
  const pageOrigin =
    at && read.origin ? originOf(await pagesOf(host), at.pageId) : undefined;
  const stamped =
    shapes || (info.drawn && !info.art) ? await stampedItems(host) : [];
  // Read last: the document may change the table while the texts are
  // measured. One that cannot be read is replaced.
  const seen = page?.changes();
  const now = info.content && page?.changed() ? await page.read() : null;
  if (now === undefined) return refresh({ ...info, content: undefined });
  const placed: PlacedArg = {
    frameId: info.frameId,
    storyId: info.storyId,
    tableId: info.tableId,
    sheet: info.sheet,
    headerRows: info.headerRows,
    now: now ?? undefined,
    at: at && { ...at, pageOrigin },
    shown: info.content && {
      content: info.content,
      widths: info.columnWidths ?? [],
    },
    art: info.art,
    drawn: info.drawn,
    stamped: stamped.map(({ element, value }) => ({ element, value })),
  };
  const answer = engine.page("refresh", {
    placed,
    next,
    metrics: metrics[0]!,
    binding: bindingOf(info, sheetName, contentVersion),
    known,
  });
  const { ops, styles, anew, outcome } = answer;
  const holds = () => page?.changes() === seen;
  const done = await applyBatch(host, { ops, styles }, "refresh", holds);
  if (done) {
    const table = done.minted?.find((m) => m.element.kind === "table")?.element;
    tellOutcome(host, outcome);
    return {
      ...info,
      headerRows: answer.headerRows || undefined,
      ...(anew && table?.kind === "table"
        ? { tableId: table.id.table_id }
        : {}),
      typedOver: outcome.kept.length > 0,
      reopened: undefined,
      content: next,
      columnWidths: answer.widths,
      contentVersion,
      art: artOf(done.minted),
      drawn: answer.drawn ?? undefined,
    };
  }
  if (!holds()) return refresh(info, page);
  if (info.content) {
    const placedAnew = await refresh({ ...info, content: undefined });
    if (placedAnew) {
      const replaced = [...outcome.replaced, ...outcome.kept];
      tellOutcome(host, { ...outcome, kept: [], replaced });
    }
    return placedAnew;
  }
  const stands = await outlineOf(host, [
    { kind: "textFrame", id: info.frameId },
  ]);
  if (!stands) return null;
  let again: LoweredTableInfo | null = null;
  const opts: LowerLaneOptions = {
    content: next,
    contentVersion,
    placement: stands,
    select: false,
    sizing: info.sizing,
    view: info.view,
    print: info.print,
    boxPt: info.boxPt,
    onLowered: (p) => {
      again = p;
    },
  };
  await lowerAreasToFrames(
    host,
    engine,
    info.sheet,
    [{ range: info.range, opts }],
    undefined,
    [engine.page("remove", { placed })],
  );
  return again;
}

/** Engine ADR 1096 — write the live presets of the shapes on the page into
 *  the workbook's drawings, so an adjust handle moved on the page reaches the
 *  saved file. How many shapes changed. Call before `saveXlsx`. */
export async function writeShapePresets(
  host: BundleHost,
  engine: SheetEngine,
): Promise<number> {
  if (!engine.setShapePreset) return 0;
  const items = await Promise.all(
    (await stampedItems(host))
      // A shape's first item carries its preset.
      .filter(({ value }) => /"shape":.*"item":0\b/.test(value))
      .map(async ({ element, value }) => {
        const props = await host.document
          .elementProperties(element)
          .catch(() => null);
        const preset = props?.entries.find(
          (e) => e.path === "frameShapePreset",
        )?.value;
        return {
          value,
          preset: preset?.type === "text" ? (preset.value ?? "") : "",
        };
      }),
  );
  let changed = 0;
  const done = new Set<string>();
  for (const w of engine.page("presetWrites", { items })) {
    if (done.has(w.id)) continue;
    done.add(w.id);
    try {
      if (engine.setShapePreset(w.id, w.name, w.adjusts)) changed += 1;
    } catch (err) {
      host.log.warn(`shape presets: ${w.id} not written`, err);
    }
  }
  return changed;
}
