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

// A range that goes on over a chain of frames (spec §8.2): the engine says
// what each frame shows, one table per frame stands in the chain's story, and
// the first frame carries the record a later session finds them by (sheet ADR
// 522). The tables are written by the page modules (sheet ADR 537).

import type { BundleHost } from "@paged-media/plugin-api";
import type {
  ChainRecord,
  LoweredContent,
  Page,
} from "../../sheet-host-model/src";
import { contentHash } from "../../sheet-host-model/src";

import type { SheetEngine } from "./engine";
import { applyBatch, asRecorded, readFor, sheetNameOf } from "./lower";
import type { ChainArg } from "./page-doors";
import {
  resolveChain,
  tableNow,
  tellOutcome,
  type ChainFrame,
} from "./page-reads";
import { seqTracking } from "./refresh-step";

/** A table of a chain. */
export interface ChainTable {
  tableId: string;
  /** What it shows; not known of one an earlier session placed whose workbook
   *  has moved on: the next pass places the chain's tables anew. */
  shown: { content: LoweredContent; widths: number[] } | null;
  /** The rows of a header band the document added above the workbook's. */
  headerRows?: number;
}

/** A chain as the last pass left it. */
export interface ChainLowerResult {
  storyId: string;
  chain: ChainFrame[];
  /** What each filled frame shows. */
  pages: Page[];
  tables: ChainTable[];
  /** The record on the chain's first frame, as the operation that wrote it. */
  recordKey?: string;
  /** Whether the document may have changed the tables since they were
   *  written, or they show texts typed over the workbook's (sheet ADR 542):
   *  the next pass reads them first. */
  unverified?: boolean;
  /** Whether an earlier session wrote the tables and none since: the widths
   *  they show may be those of the earlier rule (sheet ADR 544). */
  reopened?: boolean;
}

export interface ChainOptions {
  /** The sheet's name; read from the engine when absent. */
  sheetName?: string;
  repeatedHeaderRows?: number;
  continuedMarker?: boolean;
  keepRowsTogether?: [number, number][];
}

type Range = string | readonly string[];

const areasOf = (range: Range): string[] =>
  typeof range === "string" ? [range] : [...range];

/** What `range` shows in each of the chain's frames; several ranges one after
 *  the other. */
function paginated(
  engine: SheetEngine,
  sheet: number,
  range: Range,
  chain: readonly ChainFrame[],
  { repeatedHeaderRows, continuedMarker, keepRowsTogether }: ChainOptions,
): Page[] {
  const boxes = chain.map((c) => c.box);
  const opts = { repeatedHeaderRows, continuedMarker, keepRowsTogether };
  const areas = areasOf(range);
  if (areas.length === 1) return engine.paginate(sheet, areas[0]!, boxes, opts);
  if (!engine.paginateAreas)
    throw new Error("engine wasm predates paginate_areas");
  return engine.paginateAreas(sheet, areas, boxes, opts);
}

const chainArg = (
  storyId: string,
  chain: readonly ChainFrame[],
  range: Range,
  sheet: string,
  repeatHeaderRows = 0,
): ChainArg => {
  const areas = areasOf(range);
  return {
    storyId,
    head: chain[0]!.frameId,
    binding: { sheet, range: areas[0] ?? "" },
    areas,
    repeatHeaderRows,
  };
};

/** Bring a chain up to date, as one undo step. `last`: the tables it has and
 *  the record on its first frame. What someone typed into them stays until
 *  the workbook's own value there changes (sheet ADR 542). What it is now;
 *  null when the engine refused. */
export async function paginatePass(
  host: BundleHost,
  engine: SheetEngine,
  sheet: number,
  range: Range,
  storyId: string,
  chain: ChainFrame[],
  last: Pick<
    ChainLowerResult,
    "tables" | "recordKey" | "unverified" | "reopened"
  > | null,
  opts: ChainOptions = {},
): Promise<ChainLowerResult | null> {
  const ask = () => paginated(engine, sheet, range, chain, opts);
  const showsStill = (pages: readonly Page[]) =>
    pages.length === last?.tables.length &&
    pages.every((p, i) => {
      const shown = last.tables[i]!.shown?.content;
      return !!shown && contentHash(shown) === contentHash(p.content);
    });
  const pages = last?.reopened ? asRecorded(engine, ask, showsStill) : ask();
  const reopened = last?.reopened === true && showsStill(pages);
  const { known, metrics } = await readFor(
    host,
    engine,
    pages.map((p) => p.content),
  );
  const arg = chainArg(
    storyId,
    chain,
    range,
    opts.sheetName ?? sheetNameOf(engine, sheet),
    opts.repeatedHeaderRows,
  );
  const owned = last?.tables ?? [];
  const tables = await Promise.all(
    owned.map(async ({ tableId, shown, headerRows }) => {
      const read = shown !== null && last?.unverified === true;
      const now = read ? await tableNow(host, storyId, tableId) : undefined;
      // One that cannot be read is replaced.
      const known = read && !now ? null : shown;
      return { tableId, headerRows, now, ...(known && { shown: known }) };
    }),
  );
  const answer = engine.page("paginate", {
    chain: arg,
    pages: pages.map((p, i) => ({ content: p.content, metrics: metrics[i]! })),
    tables,
    known,
  });
  const { widths, recorded, outcome } = answer;
  const batch = { ops: answer.ops, styles: answer.styles };
  const shown = pages.map((p, i) => ({
    content: p.content,
    widths: widths[i]!,
  }));
  const result = (ids: readonly string[], recordKey: string | undefined) => ({
    storyId,
    chain,
    pages,
    tables: shown.map((s, i) => ({
      tableId: ids[i] ?? "",
      shown: s,
      headerRows: answer.headerRows[i],
    })),
    ...(recordKey ? { recordKey } : {}),
    ...(outcome.kept.length > 0 ? { unverified: true } : {}),
    ...(reopened ? { reopened } : {}),
  });
  const ids = owned.map((t) => t.tableId);
  if (recorded) {
    const record = JSON.stringify(batch.ops.at(-1));
    const same = batch.ops.length + batch.styles.length === 1;
    if (same && record === last?.recordKey) return result(ids, record);
    const done = await applyBatch(host, batch, "chain");
    if (!done) return null;
    tellOutcome(host, outcome);
    return result(ids, record);
  }
  // New tables: the record names their ids, so it follows into the same step.
  const tracked = seqTracking(host);
  const done = await applyBatch(tracked.host, batch, "chain");
  if (!done) return null;
  tellOutcome(host, outcome);
  const minted = done.minted ?? [];
  const made = minted.filter((m) => m.element.kind === "table");
  const stay = !outcome.reshaped && owned.every((t) => t.shown);
  const kept = stay ? ids : [];
  const now = pages.map((_, i) => {
    if (kept[i] !== undefined) return kept[i];
    const table =
      made.find((m) => m.handle === `c${i}`) ?? made[i - kept.length];
    return table?.element.kind === "table" ? table.element.id.table_id : "";
  });
  if (now.includes("")) {
    host.log.warn("chain: the engine did not name every table", done);
    return result(now, undefined);
  }
  const record = engine.page("chainRecord", {
    chain: arg,
    pages: shown,
    tables: now,
  });
  const stamped = await host.document.mutate(record, {
    amend: tracked.last(),
  });
  if (!stamped.applied)
    host.log.debug("chain: the record was not written", stamped);
  return result(now, stamped.applied ? JSON.stringify(record) : undefined);
}

/** Place `range` over the frames of the story `storyId`; null when it runs
 *  through none, or the engine refused. `chain`: its frames, when the caller
 *  has them. */
export async function lowerPaginatedToChain(
  host: BundleHost,
  engine: SheetEngine,
  sheet: number,
  range: Range,
  storyId: string,
  opts: ChainOptions & { chain?: ChainFrame[] } = {},
): Promise<ChainLowerResult | null> {
  const chain = opts.chain ?? (await resolveChain(host, storyId));
  if (chain.length === 0) {
    host.log.warn(`chain: story ${storyId} runs through no frames`);
    return null;
  }
  return paginatePass(host, engine, sheet, range, storyId, chain, null, opts);
}

/** A chain's tables as the record on its first frame has them, with what
 *  they show where `contentOf` finds the content of a hash. */
export function recordedTables(
  engine: SheetEngine,
  storyId: string,
  chain: readonly ChainFrame[],
  range: Range,
  record: ChainRecord,
  sheetName: string,
  contentOf: (hash: string) => LoweredContent | undefined,
): Pick<ChainLowerResult, "tables" | "recordKey" | "unverified"> {
  const tables = record.tables.map(({ tableId, hash, widths }) => {
    const content = contentOf(hash);
    return { tableId, shown: content ? { content, widths } : null };
  });
  const pages = tables.flatMap((t) => t.shown ?? []);
  if (pages.length < tables.length) return { tables, unverified: true };
  const op = engine.page("chainRecord", {
    chain: chainArg(storyId, chain, range, sheetName, record.repeatHeaderRows),
    pages,
    tables: tables.map((t) => t.tableId),
  });
  return { tables, unverified: true, recordKey: JSON.stringify(op) };
}

/** A chain an earlier session placed, by the record on its first frame: its
 *  frames now, and its tables with what they show where the workbook still
 *  says so. Null when the story runs through no frames. Reads only. */
export async function adoptChain(
  host: BundleHost,
  engine: SheetEngine,
  sheet: number,
  range: Range,
  storyId: string,
  record: ChainRecord,
  /** The sheet's name in the record. */
  sheetName: string,
): Promise<ChainLowerResult | null> {
  const chain = await resolveChain(host, storyId);
  if (chain.length === 0) return null;
  const repeatedHeaderRows = record.repeatHeaderRows;
  let pages: Page[] = [];
  const recorded = (pages: readonly Page[]) => {
    const hashes = new Set(pages.map((p) => contentHash(p.content)));
    return record.tables.every((t) => hashes.has(t.hash));
  };
  try {
    pages = asRecorded(
      engine,
      () => paginated(engine, sheet, range, chain, { repeatedHeaderRows }),
      recorded,
    );
  } catch (err) {
    host.log.debug("chain: the range could not be laid out", err);
  }
  const contents = new Map(
    pages.map(({ content }) => [contentHash(content), content] as const),
  );
  const { tables, ...known } = recordedTables(
    engine,
    storyId,
    chain,
    range,
    record,
    sheetName,
    (hash) => contents.get(hash),
  );
  return { storyId, chain, pages, tables, reopened: true, ...known };
}
