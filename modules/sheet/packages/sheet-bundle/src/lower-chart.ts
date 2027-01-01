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

// A chart of the workbook as vector art on a page (spec §8.4, §2.1): the
// engine draws it, and the page modules make paths, text frames and one group
// of it (sheet ADR 537). This module reads what they need, applies what they
// answer and finds placed charts again.

import type { BundleHost, ElementId, Mutation } from "@paged-media/plugin-api";
import {
  parseBinding,
  type Bounds,
  type ChartGeometry,
  type Placement,
} from "../../sheet-host-model/src";

import type { SheetEngine } from "./engine";
import { sheetNameOf } from "./lower";
import type { PageDoors } from "./page-doors";
import {
  knownIds,
  measure,
  originOf,
  pageBoxOf,
  pagesOf,
  selectionBox,
  selectionIsInView,
  stampedItems,
} from "./page-reads";
import { shownBy, type Stamped, type Takes } from "./former";

/** The size (pt) of a chart placed without one. */
const CHART_SIZE_PT: [number, number] = [360, 240];

/** What removing a placed chart needs. */
export interface ChartElements {
  /** Every element it is made of, its group not among them. */
  elementIds: ElementId[];
  groupId?: string | null;
}

/** A chart on the page, as this session knows it. */
export interface PlacedChart extends ChartElements, Placement {
  chartIndex: number;
  contentVersion: number;
  /** The geometry it was drawn from: it is drawn again when that changes. */
  geometryKey: string;
  /** The element that carries its binding, and where that stood when it was
   *  drawn: a chart moved on the page is drawn again where it is now. */
  anchor?: ElementId;
  art?: Bounds;
}

/** One placed copy of a chart, as the document shows it. */
export interface PlacedChartCopy extends ChartElements {
  chartIndex: number;
  /** The box and the outline of `anchor` its binding recorded. */
  box?: Bounds;
  art?: Bounds;
  /** The element that carries the binding. */
  anchor: ElementId;
}

/** The size a box gives a chart: its extent, or the usual size for a mere
 *  corner. */
export function chartSizeOf(bounds?: Bounds): [number, number] {
  if (!bounds) return CHART_SIZE_PT;
  const [top, left, bottom, right] = bounds;
  return right > left && bottom > top
    ? [right - left, bottom - top]
    : CHART_SIZE_PT;
}

/** What takes a placed chart away: its elements, and its group with the last
 *  of them. */
export const chartRemovalOps = ({ elementIds }: ChartElements): Mutation[] =>
  elementIds.length > 0
    ? [{ op: "deleteItems", args: { items: elementIds } }]
    : [];

/** Every copy of a chart on the pages that is `ours`, an earlier session's
 *  too: each item with this plugin's binding on `chart:<index>`, with the group it stands in
 *  and every member of it. One outside a group is all that is found of its
 *  chart: the rest cannot be told from other art. */
export async function placedChartCopies(
  host: BundleHost,
  ours: Takes,
  /** Read already; else the pages are read. */
  items?: Stamped,
): Promise<PlacedChartCopy[]> {
  const found: PlacedChartCopy[] = [];
  for (const { element, value, parent } of items ??
    (await stampedItems(host))) {
    if (element.kind === "group") continue;
    let data: NonNullable<ReturnType<typeof parseBinding>>["data"] | undefined;
    try {
      data = parseBinding(JSON.parse(value))?.data;
    } catch {
      // Not a binding.
    }
    const index = /^chart:(\d+)$/.exec(data?.range ?? "")?.[1];
    if (!data || index === undefined || !ours(data, String(element.id)))
      continue;
    const group = parent?.id?.kind === "group" ? parent : null;
    const groupId = (group?.id?.id as string | undefined) ?? null;
    if (groupId && found.some((f) => f.groupId === groupId)) continue;
    found.push({
      chartIndex: Number(index),
      groupId,
      elementIds: group
        ? (group.children ?? []).flatMap((c) =>
            c.id && c.id.kind !== "group" ? [c.id] : [],
          )
        : [element],
      anchor: element,
      box: data.box,
      art: data.art,
    });
  }
  return found;
}

/** The placed copies of one chart of the workbook `engine` holds. */
export const placedChartsOnPage = async (
  host: BundleHost,
  engine: SheetEngine,
  chartIndex: number,
): Promise<ChartElements[]> =>
  (await placedChartCopies(host, shownBy(engine))).filter(
    (c) => c.chartIndex === chartIndex,
  );

/** Where a new chart goes, as InDesign places new content: beside what is
 *  selected on the spread in view, else at the start of the active page.
 *  Null with no page to place on. */
export async function chartPlacement(
  host: BundleHost,
  engine: SheetEngine,
): Promise<Placement | null> {
  const selected = await selectionBox(host);
  const pages = await pagesOf(host);
  const active = (await host.document.meta()).activePage ?? null;
  const beside =
    selected && selectionIsInView(pages, selected.pageId, active)
      ? selected
      : null;
  const pageId = beside?.pageId ?? active ?? pages[0]?.selfId;
  const page = pages.find((p) => p.selfId === pageId);
  return page
    ? {
        pageId: page.selfId,
        bounds: engine.page("chartBox", {
          page: pageBoxOf(page),
          selection: beside?.bounds,
        }),
      }
    : null;
}

/** The operations that draw a chart at a corner of a page, and what they were
 *  made of. */
async function drawing(
  host: BundleHost,
  engine: SheetEngine,
  geometry: ChartGeometry,
  { pageId, bounds: [top, left] }: Placement,
  binding: PageDoors["chart"]["ask"]["binding"],
): Promise<PageDoors["chart"]["answer"]> {
  const needs = engine.page("readChart", { geometry });
  const [metrics, known, pages] = await Promise.all([
    measure(host, needs.texts),
    knownIds(host, [needs]),
    needs.origin ? pagesOf(host) : [],
  ]);
  return engine.page("chart", {
    geometry,
    pageId,
    pageOrigin: originOf(pages, pageId),
    corner: [top, left],
    binding,
    metrics,
    known,
  });
}

/** Where the element that carries a chart's binding stood when the chart was
 *  drawn at `box`, for a binding that did not record it: the chart drawn
 *  there once more, nothing written. Null when it cannot be drawn. */
export async function chartArtAt(
  host: BundleHost,
  engine: SheetEngine,
  chartIndex: number,
  { pageId, bounds }: Placement,
): Promise<Bounds | null> {
  try {
    const geometry = engine.getChartGeometry(
      chartIndex,
      ...chartSizeOf(bounds),
    );
    const binding = { sheet: "", range: `chart:${chartIndex}` };
    const at = { pageId, bounds };
    return (await drawing(host, engine, geometry, at, binding)).art;
  } catch {
    return null;
  }
}

export interface ChartLowerOptions {
  /** Where the chart goes, at the size of the bounds; else where a new one
   *  does ({@link chartPlacement}). */
  placement?: Placement;
  contentVersion?: number;
  /** Called with the chart once it stands. */
  onLowered?: (placed: PlacedChart) => void;
  /** A chart this one takes the place of, in the same undo step. */
  replaces?: ChartElements;
}

/** Draw a chart on a page, as one undo step; false when it was not drawn. */
export async function lowerChartToFrame(
  host: BundleHost,
  engine: SheetEngine,
  chartIndex: number,
  opts: ChartLowerOptions = {},
): Promise<boolean> {
  const at = opts.placement ?? (await chartPlacement(host, engine));
  if (!at) {
    host.log.warn("chart: no page to place on");
    return false;
  }
  let geometry: ChartGeometry;
  try {
    geometry = engine.getChartGeometry(chartIndex, ...chartSizeOf(at.bounds));
  } catch (err) {
    host.log.warn("chart: it could not be drawn", err);
    return false;
  }
  if (geometry.prims.length === 0) {
    host.log.warn("chart: nothing to draw");
    return false;
  }
  if (geometry.losses?.length)
    host.log.warn(
      `chart ${chartIndex}: drawn without: ${geometry.losses.map((l) => l.message || l.code).join("; ")}`,
    );
  const hostSheet = engine
    .listCharts()
    .find((c) => c.index === chartIndex)?.hostSheet;
  const contentVersion = opts.contentVersion ?? 0;
  const { ops, anchor, art, box } = await drawing(host, engine, geometry, at, {
    sheet: sheetNameOf(engine, hostSheet ?? chartIndex),
    range: `chart:${chartIndex}`,
    contentVersion,
  });
  const place = (clear: Mutation[]) =>
    host.document.mutate({ op: "batch", args: { ops: [...clear, ...ops] } });
  let done = await place(opts.replaces ? chartRemovalOps(opts.replaces) : []);
  if (!done.applied && opts.replaces) {
    // Parts of the old chart may be gone: take away what is left of it.
    const left = new Set<unknown>();
    const walk = (nodes: Awaited<ReturnType<typeof host.document.tree>>) => {
      for (const n of nodes) {
        if (n.id) left.add(n.id.id);
        if (n.children) walk(n.children);
      }
    };
    walk(await host.document.tree().catch(() => []));
    const elementIds = opts.replaces.elementIds.filter((e) => left.has(e.id));
    done = await place(chartRemovalOps({ elementIds }));
  }
  if (!done.applied) {
    host.log.warn("chart: the engine refused it", done);
    return false;
  }
  const minted = done.minted ?? [];
  const group = minted.find((m) => m.element.kind === "group")?.element;
  const elementIds = minted
    .map((m) => m.element)
    .filter((id) => id.kind !== "group");
  const carrier =
    minted.find((m) => anchor !== null && m.handle === anchor)?.element ??
    elementIds[0];
  opts.onLowered?.({
    chartIndex,
    pageId: at.pageId,
    bounds: box,
    elementIds,
    groupId: group?.kind === "group" ? group.id : null,
    contentVersion,
    geometryKey: JSON.stringify(geometry),
    ...(carrier ? { anchor: carrier } : {}),
    ...(carrier && art ? { art } : {}),
  });
  if (done.createdId) await host.selection.set([done.createdId]);
  return true;
}
