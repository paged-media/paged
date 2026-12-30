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

// What a placement reads of the document: where things stand, what the page
// is, which ids exist, how wide a text is. Reads only.

import { t } from "@paged-media/strings";
import type {
  BundleHost,
  ElementId,
  Mutation,
  PageId,
  PageSummary,
  SceneTreeNode,
} from "@paged-media/plugin-api";
import { BINDING_KEY, type Bounds } from "../../sheet-host-model/src";

import type { FrameBox, SheetEngine } from "./engine";
import { maxOf, minOf } from "./lists";
import { NOTICES } from "./messages";
import type {
  FrameAt,
  KnownIds,
  Metrics,
  PageBox,
  PageEdit,
  PageNeeds,
  PageOutcome,
  StampedItem,
  TableNow,
  TextToMeasure,
} from "./page-doors";

/** The page the user is on, else the first one. */
export async function activePageId(host: BundleHost): Promise<PageId | null> {
  const active = (await host.document.meta()).activePage;
  return active ?? (await pagesOf(host))[0]?.selfId ?? null;
}

/** The document's pages; empty when they cannot be read. */
export async function pagesOf(
  host: BundleHost,
): Promise<readonly PageSummary[]> {
  try {
    return await host.document.collection<PageSummary>("pages");
  } catch (err) {
    host.log.debug("placement: the pages could not be read", err);
    return [];
  }
}

/** A page's size and margins. */
export const pageBoxOf = (p: PageSummary): PageBox => ({
  width: p.sizePt[0],
  height: p.sizePt[1],
  margins: [
    p.marginTopPt ?? 0,
    p.marginLeftPt ?? 0,
    p.marginBottomPt ?? 0,
    p.marginRightPt ?? 0,
  ],
});

/** A page's top left corner in its spread, where shapes and gradients are
 *  drawn from. */
export const originOf = (
  pages: readonly PageSummary[],
  pageId: PageId,
): [number, number] | undefined =>
  pages.find((p) => p.selfId === pageId)?.pageOrigin ?? undefined;

type Geometry = Awaited<
  ReturnType<BundleHost["document"]["elementGeometry"]>
>[number];

async function geometryOf(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<(Geometry | undefined)[]> {
  try {
    return await host.document.elementGeometry([...ids]);
  } catch (err) {
    host.log.debug("placement: element geometry could not be read", err);
    return [];
  }
}

/** `geometry` with every item on a page: one that is off it more than on
 *  answers in its spread's space and names no page, and stands where it does
 *  from the spread's first page. */
async function onPages(
  host: BundleHost,
  geometry: readonly (Geometry | undefined)[],
): Promise<(Geometry | undefined)[]> {
  if (geometry.every((g) => !g || g.pageId)) return [...geometry];
  const pages = await pagesOf(host);
  return geometry.map((g) => {
    const page =
      g && !g.pageId ? pages.find((p) => p.spreadId === g.spreadId) : undefined;
    if (!g || !page) return g;
    const [x, y] = page.pageOrigin ?? [0, 0];
    const [a, b, c, d, tx, ty] = g.itemTransform ?? [1, 0, 0, 1, 0, 0];
    return {
      ...g,
      pageId: page.selfId,
      pageOrigin: page.pageOrigin,
      itemTransform: [a, b, c, d, tx - x, ty - y],
    };
  });
}

const textFrame = (id: string): ElementId => ({ kind: "textFrame", id });

/** Where `ids` stand: the page of the first one that is on one, and the
 *  outline of them all on it, each carried through its transform. Null when
 *  none is on a page. */
export async function outlineOf(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<{ pageId: PageId; bounds: Bounds } | null> {
  if (ids.length === 0) return null;
  const read = await geometryOf(host, ids);
  const pageId = read.find((g) => g?.pageId)?.pageId;
  if (!pageId) return null;
  const geometry = await onPages(host, read);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const g of geometry) {
    if (!g?.bounds) continue;
    const [top, left, bottom, right] = g.bounds;
    const [a, b, c, d, tx, ty] = g.itemTransform ?? [1, 0, 0, 1, 0, 0];
    for (const x of [left, right])
      for (const y of [top, bottom]) {
        xs.push(a * x + c * y + tx);
        ys.push(b * x + d * y + ty);
      }
  }
  return xs.length > 0
    ? { pageId, bounds: [minOf(ys), minOf(xs), maxOf(ys), maxOf(xs)] }
    : null;
}

/** Where the first selected item stands; null with nothing on a page
 *  selected. */
export function selectionBox(
  host: BundleHost,
): Promise<{ pageId: PageId; bounds: Bounds } | null> {
  let selected: ElementId[] = [];
  try {
    selected = host.selection.get();
  } catch {
    // No selection to read.
  }
  const first = selected.find(
    (id) =>
      id.kind !== "storyRange" &&
      id.kind !== "table" &&
      id.kind !== "tableCell",
  );
  return outlineOf(host, first ? [first] : []);
}

/** Whether a selection on `selectionPage` still places new content, the
 *  user being on `activePage`. New content goes where the user is: a
 *  selection counts while it is on the active page's spread, and not once
 *  the view has moved to another one, as InDesign places onto the spread in
 *  view. With no active page known, or no spread to compare, it counts. */
export function selectionIsInView(
  pages: readonly Pick<PageSummary, "selfId" | "spreadId">[],
  selectionPage: PageId,
  activePage: PageId | null,
): boolean {
  if (!activePage || activePage === selectionPage) return true;
  const spreadOf = (id: PageId) => pages.find((p) => p.selfId === id)?.spreadId;
  const [active, selected] = [spreadOf(activePage), spreadOf(selectionPage)];
  return !active || !selected || active === selected;
}

/** Where a frame stands, as the page modules take it. */
export async function frameAt(
  host: BundleHost,
  frameId: string,
): Promise<FrameAt | undefined> {
  const read = await geometryOf(host, [textFrame(frameId)]);
  const [g] = await onPages(host, read);
  return g?.pageId
    ? { pageId: g.pageId, bounds: g.bounds, itemTransform: g.itemTransform }
    : undefined;
}

/** The story a frame belongs to; null when it cannot be read. */
export async function storyOfFrame(
  host: BundleHost,
  frameId: string,
): Promise<string | null> {
  const [g] = await geometryOf(host, [textFrame(frameId)]);
  return g?.storyId || null;
}

/** A frame of a chain and its content box. */
export interface ChainFrame {
  frameId: string;
  box: FrameBox;
}

/** The frames a story runs through, in order; one whose box cannot be read is
 *  left out. */
export async function resolveChain(
  host: BundleHost,
  storyId: string,
): Promise<ChainFrame[]> {
  const links = await host.document.frameChain(storyId);
  if (links.length === 0) return [];
  const geometry = await host.document.elementGeometry(
    links.map((l) => textFrame(l.frameId)),
  );
  const boxes = new Map(
    geometry.map((g) => [
      typeof g.id.id === "string" ? g.id.id : null,
      g.bounds,
    ]),
  );
  return links.flatMap(({ frameId }) => {
    const b = boxes.get(frameId);
    return b
      ? [{ frameId, box: { widthPt: b[3] - b[1], heightPt: b[2] - b[0] } }]
      : [];
  });
}

/** How many points down a frame {@link tableUnderFrame} tries, 4 pt apart. */
const TABLE_PROBES = 24;

/** The story and table a frame shows, read off the page: a hit test down its
 *  first column until it lands in a cell of a table. For a table whose
 *  binding carries no ids, as one just placed has none. */
export async function tableUnderFrame(
  host: BundleHost,
  frameId: string,
  widths: readonly number[],
): Promise<{ storyId: string; tableId: string } | null> {
  const g = await frameAt(host, frameId);
  if (!g) return null;
  const [top, left, bottom] = g.bounds;
  const [a, b, c, d, tx, ty] = g.itemTransform ?? [1, 0, 0, 1, 0, 0];
  const x = left + Math.min(3, (widths[0] ?? 6) / 2);
  for (let y = top + 2, n = 0; y < bottom && n < TABLE_PROBES; y += 4, n += 1) {
    let hit: Awaited<ReturnType<BundleHost["document"]["hitTest"]>>;
    try {
      hit = await host.document.hitTest(
        g.pageId,
        [a * x + c * y + tx, b * x + d * y + ty],
        "text",
      );
    } catch {
      return null;
    }
    if (hit && hit.frameId === frameId && hit.storyId && hit.tableContext) {
      return { storyId: hit.storyId, tableId: hit.tableContext.tableId };
    }
  }
  return null;
}

/** A table as the document has it; undefined when it cannot be read. */
export async function tableNow(
  host: BundleHost,
  storyId: string,
  tableId: string,
): Promise<TableNow | undefined> {
  try {
    const found = await host.document.lookup({
      kind: "table",
      tableId,
      storyId,
    });
    const table = found.kind === "table" ? found.answer : null;
    if (!table) return undefined;
    const { rows, columns, headerRows, footerRows } = table;
    const cells = table.cells.map(({ row, column, text }) => ({
      row,
      column,
      text: text ?? "",
    }));
    return { rows, columns, headerRows, footerRows, cells };
  } catch (err) {
    host.log.debug("refresh: the table could not be read", err);
    return undefined;
  }
}

/** Say what a refresh did to what someone changed in a placed table: the
 *  texts the workbook's new values replaced, and a table placed anew because
 *  it had been reshaped. What stays is only logged. */
export function tellOutcome(host: BundleHost, outcome: PageOutcome): void {
  const { kept, replaced, reshaped } = outcome;
  const texts = (edits: PageEdit[]) => edits.map((e) => e.text || e.was);
  if (kept.length > 0)
    host.log.info("refresh: kept as changed on the page", texts(kept));
  if (replaced.length === 0 && !reshaped) return;
  host.log.info("refresh: replaced on the page", texts(replaced));
  host.notify({
    action: t(NOTICES.refreshPages),
    outcome: "success",
    prominent: true,
    title: reshaped
      ? t(NOTICES.tableAnew)
      : t(NOTICES.textReplaced, { count: replaced.length }),
    key: "sheet.page-edits",
  });
}

/** The document's items that carry this plugin's metadata, with the group
 *  each stands in. */
export async function stampedItems(
  host: BundleHost,
): Promise<(StampedItem & { parent: SceneTreeNode | null })[]> {
  const out: (StampedItem & { parent: SceneTreeNode | null })[] = [];
  const walk = (
    nodes: readonly SceneTreeNode[],
    parent: SceneTreeNode | null,
  ) => {
    for (const n of nodes) {
      const value = n.pluginMetadata?.find((m) => m.key === BINDING_KEY)?.value;
      if (n.id && value !== undefined)
        out.push({ element: n.id, value, parent });
      if (n.children) walk(n.children, n);
    }
  };
  try {
    walk(await host.document.tree(), null);
  } catch (err) {
    host.log.debug("placement: the scene tree could not be read", err);
  }
  return out;
}

async function idsIn(
  host: BundleHost,
  collection: "swatches" | "gradients" | "cellStyles",
): Promise<string[] | undefined> {
  try {
    const rows = await host.document.collection<{ selfId: string }>(collection);
    return rows.map((r) => r.selfId);
  } catch (err) {
    host.log.warn(`placement: the document's ${collection} not read`, err);
    return undefined;
  }
}

/** The ids `needs` asks for. The engine refuses a second swatch or style of
 *  an id and the whole batch with it, so what could not be read is left out,
 *  and then nothing of its kind is made: a colour is missing, not the table. */
export async function knownIds(
  host: BundleHost,
  needs: readonly Pick<PageNeeds, "colors" | "gradients" | "cellStyles">[],
): Promise<KnownIds> {
  const any = (k: "colors" | "gradients" | "cellStyles") =>
    needs.some((n) => n[k]);
  const [swatches, gradients, cellStyles] = await Promise.all([
    any("colors") ? idsIn(host, "swatches") : undefined,
    any("gradients") ? idsIn(host, "gradients") : [],
    any("cellStyles") ? idsIn(host, "cellStyles") : undefined,
  ]);
  return {
    ...(swatches && gradients ? { colors: [...swatches, ...gradients] } : {}),
    ...(cellStyles ? { cellStyles } : {}),
  };
}

/** Every text measured with the document's fonts, one call per face and size. */
export async function measure(
  host: BundleHost,
  texts: readonly (TextToMeasure | null)[],
): Promise<Metrics> {
  const out: Metrics = texts.map(() => null);
  const faces = new Map<string, number[]>();
  texts.forEach((t, i) => {
    if (!t) return;
    const face = JSON.stringify([t.family, t.style, t.sizePt]);
    const same = faces.get(face);
    if (same) same.push(i);
    else faces.set(face, [i]);
  });
  await Promise.all(
    [...faces.values()].map(async (at) => {
      const { family, style, sizePt } = texts[at[0]!]!;
      try {
        const measured = await host.text.measureStrings(
          family,
          style,
          at.map((i) => texts[i]!.text),
          sizePt,
        );
        at.forEach((i, k) => {
          const m = measured[k];
          if (m && Number.isFinite(m.advance)) out[i] = m;
        });
      } catch (err) {
        host.log.debug("placement: texts not measured, sizes estimated", err);
      }
    }),
  );
  return out;
}

/** Give the document the workbook's theme once, before the first swatch that
 *  follows one of its colours is made (engine ADR 1056). A document that has
 *  a theme keeps it, and so does one that cannot say. */
export async function ensureDocumentTheme(
  host: BundleHost,
  engine: SheetEngine,
): Promise<boolean> {
  try {
    const theme = engine.getTheme?.();
    if (!theme) return false;
    if ((await host.document.collection("theme")).length > 0) return false;
    const op = { op: "setTheme", args: { theme } } as Mutation;
    return (await host.document.mutate(op)).applied;
  } catch (err) {
    host.log.warn("placement: the workbook's theme could not be set", err);
    return false;
  }
}
