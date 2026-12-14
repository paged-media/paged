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

// The record flow (campaign Wave 5; PM-0023 D9): the data engine paginates
// the flow over a chain of margin-box frames, one per page
// (`lower_record_flow`), and the engine writes it (`doc.dataCompose({ binding,
// page, flow })`, `paged_merge::record_flow`, the writer `paged data apply`
// uses too): one text frame per paginated frame, the first on the start page
// and the rest on pages added after it, each holding exactly the blocks the
// paginator put there, so its breaks (atomic records, repeated and continued
// headers) are the data engine's. The frames are not threaded: a thread would
// let the text re-break. Each is stamped `{kind: "recordFlow", binding,
// frame, records}` (`createdPage` on the pages it added), so the next run
// replaces the frames and the pages the last one added; one undo step.

import type { BundleHost, ElementId, PageId } from "@paged-media/plugin-api";

import type { Bounds } from "./merge";

export type FlowBlock =
  | { block: "groupHeader"; text: string; level: number; continued: boolean }
  | { block: "record"; cells: string[]; heightPt: number; record?: number }
  | { block: "groupFooter"; cells: string[]; heightPt: number };

export interface PaginatedFlow {
  frames: {
    frame: string;
    page: string;
    blocks: FlowBlock[];
    usedPt: number;
  }[];
  overflow: boolean;
  placed: number;
  total: number;
}

export interface FlowEngine {
  lower_record_flow(binding: string, chain: unknown, opts: unknown): unknown;
}

export interface FlowWriteResult {
  ok: boolean;
  frames: ElementId[];
  pages: PageId[];
  mutateCalls: number;
  overflow: boolean;
  /** Records the paginator placed, of how many (0 of 0 before it ran). */
  placed: number;
  total: number;
  diagnostics: string[];
}

/** A page's margin box, page-local `[top, left, bottom, right]` (a margin
 *  the page does not report counts as none). */
export function marginBox(page: {
  sizePt: [number, number];
  marginTopPt?: number;
  marginLeftPt?: number;
  marginBottomPt?: number;
  marginRightPt?: number;
}): Bounds {
  const [pw, ph] = page.sizePt;
  return [
    page.marginTopPt ?? 0,
    page.marginLeftPt ?? 0,
    ph - (page.marginBottomPt ?? 0),
    pw - (page.marginRightPt ?? 0),
  ];
}

/** Paginate a record flow the way lowering places it: one frame of
 *  `heightPt` per page, as many as the flow needs (a chain long enough for
 *  every block to take a frame of its own). The binding's own options
 *  (repeated and continued headers) apply. */
export function paginateOverPages(
  engine: FlowEngine,
  binding: string,
  heightPt: number,
): PaginatedFlow {
  const probe = engine.lower_record_flow(
    binding,
    [{ frame: "all", page: "all", heightPt: Number.MAX_SAFE_INTEGER }],
    undefined,
  ) as PaginatedFlow;
  const blocks = probe.frames.reduce((n, f) => n + f.blocks.length, 0);
  const chain = Array.from({ length: Math.max(1, blocks) }, (_, i) => ({
    frame: `f${i}`,
    page: `p${i}`,
    heightPt,
  }));
  return engine.lower_record_flow(binding, chain, undefined) as PaginatedFlow;
}

/** What the engine's flow writer answers (`paged_merge::record_flow`). */
interface FlowReport {
  targets: string[];
  pages: string[];
  overset: number[];
}

/**
 * Lower a record-flow binding into frames: paginate over margin-box frames
 * of the page `pageId`, then hand the flow to the engine, which adds the
 * pages it needs after `pageId`, places one labelled text frame per
 * paginated frame and replaces what the last run placed, one undo step.
 */
export async function commitRecordFlow(
  host: BundleHost,
  engine: FlowEngine,
  binding: string,
  pageId: PageId,
): Promise<FlowWriteResult> {
  const result = (
    over: Partial<FlowWriteResult> & { diagnostics: string[] },
  ): FlowWriteResult => ({
    ok: false,
    frames: [],
    pages: [],
    mutateCalls: 0,
    overflow: false,
    placed: 0,
    total: 0,
    ...over,
  });
  const pages = await host.document.collection<{
    selfId: string;
    sizePt: [number, number];
    marginTopPt: number;
    marginLeftPt: number;
    marginBottomPt: number;
    marginRightPt: number;
  }>("pages");
  const page = pages.find((p) => p.selfId === pageId);
  if (!page) return result({ diagnostics: ["flow: no start page"] });
  const box = marginBox(page);
  const flow = paginateOverPages(engine, binding, box[2] - box[0]);
  const counts = {
    overflow: flow.overflow,
    placed: flow.placed,
    total: flow.total,
  };
  const diagnostics: string[] = [];
  if (flow.overflow)
    diagnostics.push(`flow: ${flow.total - flow.placed} record(s) did not fit`);
  const model = (host as { model?: BundleHost["model"] }).model;
  let made: FlowReport;
  try {
    const doc = await model?.activeDocument();
    if (!doc)
      return result({
        ...counts,
        diagnostics: [...diagnostics, "flow: the engine cannot write it"],
      });
    made = (await doc.dataCompose({
      binding,
      page: pageId,
      flow,
    })) as FlowReport;
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    return result({
      ...counts,
      diagnostics: [...diagnostics, `flow: ${reason}`],
    });
  }
  if (made.overset.length > 0)
    diagnostics.push(`flow: ${made.overset.length} frame(s) overset`);
  return {
    ok: true,
    frames: made.targets.map(
      (t) =>
        ({ kind: "textFrame", id: t.slice(t.indexOf(":") + 1) }) as ElementId,
    ),
    pages: made.pages as PageId[],
    mutateCalls: flow.frames.length > 0 ? 1 : 0,
    ...counts,
    diagnostics,
  };
}
