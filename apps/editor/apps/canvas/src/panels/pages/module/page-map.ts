/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The Pages module's model (Direct Layout PN-2, the brief's 15.01, 18.12,
// 18.13, 18.15, 18.18 and 18.21): the document's pages as the module's
// views show them, built from four engine collections in one place so the
// thumbnails, the list, the spreads map, the masters and the section rows
// agree on every folio, master and spread.
//
//   · a page: its position (1-based, physical), its folio (the label a
//     page-number marker prints, `PageSummary.name`), the master it shows,
//     its spread, its size and how many master items it overrides;
//   · a spread: its pages in spread order, its folio range ("6–7");
//   · a section: where it starts and how it numbers; the pages before the
//     first section the document names count as the document's own start;
//   · a master: its prefix and name, its pages' sizes, the master it is
//     based on, and the pages that use it.
//
// The model is pure (`buildPageMap`); `usePageMap` reads the collections
// with their failures told apart from an empty document.

import type {
  MasterPageSummary,
  PageSummary,
  SectionSummary,
  SpreadSummary,
} from "@paged-media/client";
import { useCollectionRead } from "@paged-media/shell";

export interface MapPage {
  readonly id: string;
  /** 1-based position in the document (the physical page number). */
  readonly position: number;
  /** The printed label: "iv", "F–1"; the position when the page has none. */
  readonly folio: string;
  /** The master the page shows, its bare id ("uB"); null for none. */
  readonly masterId: string | null;
  /** The master reference as the engine holds it ("MasterSpread/uB"). */
  readonly masterRef: string | null;
  readonly sizePt: readonly [number, number];
  readonly spreadId: string | null;
  /** The master items the page overrides (holds its own copies of). */
  readonly overrides: number;
  /** Index into `PageMap.sections`; -1 when the document names none. */
  readonly section: number;
}

export interface MapSpread {
  readonly id: string;
  /** Its pages, left to right. */
  readonly pages: readonly MapPage[];
  /** The folio range ("6–7", "F–1–F–2"). */
  readonly folios: string;
  /** The physical range ("6–7"). */
  readonly positions: string;
  /** Its section (its first page's). */
  readonly section: number;
  /** Top-level page items on it; null when the engine did not say. */
  readonly items: number | null;
}

export interface MapSection {
  /** The engine's id; null for the document's own start before the first
   *  named section. */
  readonly id: string | null;
  /** 1-based place among the sections. */
  readonly order: number;
  readonly prefix: string;
  /** The engine's number style ("arabic", "lowerRoman", …). */
  readonly labelStyle: string;
  /** 0-based index of its first page. */
  readonly start: number;
  readonly count: number;
}

export interface MapMaster {
  /** The bare id ("uB"). */
  readonly id: string;
  /** Its name as the document has it ("B-Feature", "A"). */
  readonly label: string;
  /** The prefix pages show ("B"); "" when the name carries none. */
  readonly prefix: string;
  /** The name without its prefix ("Feature"). */
  readonly name: string;
  readonly sizesPt: readonly (readonly [number, number])[];
  /** Its own pages' ids (a master page is based on another master the
   *  way a document page shows one). */
  readonly pageIds: readonly string[];
  /** The bare id of the master its first page is based on. */
  readonly basedOn: string | null;
  /** The document pages that show it, in order. */
  readonly usedOn: readonly string[];
  /** The masters based on it. */
  readonly derived: readonly string[];
}

export interface PageMap {
  readonly pages: readonly MapPage[];
  readonly spreads: readonly MapSpread[];
  readonly sections: readonly MapSection[];
  readonly masters: readonly MapMaster[];
  readonly page: ReadonlyMap<string, MapPage>;
  readonly master: ReadonlyMap<string, MapMaster>;
}

/** "MasterSpread/uB" and "uB" name the same master. */
export function bareMasterId(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const id = ref.slice(ref.lastIndexOf("/") + 1);
  return id === "" ? null : id;
}

/** A master's name split into its prefix and the rest: "B-Feature" is
 *  B · Feature, "A" is the prefix A alone, "Feature" a name alone. */
export function splitMasterLabel(label: string): {
  prefix: string;
  name: string;
} {
  const m = /^([A-Za-z0-9]{1,4})[-–](.+)$/.exec(label.trim());
  if (m) return { prefix: m[1]!, name: m[2]!.trim() };
  if (/^[A-Za-z0-9]{1,4}$/.test(label.trim()))
    return { prefix: label.trim(), name: "" };
  return { prefix: "", name: label.trim() };
}

/** How a master reads in a row: "B · Feature", "A", "Feature". */
export function masterText(m: Pick<MapMaster, "prefix" | "name">): string {
  return m.prefix && m.name ? `${m.prefix} · ${m.name}` : m.prefix || m.name;
}

/** A range of folios or positions: "6", "6–7". */
function rangeOf(first: string, last: string): string {
  return first === last ? first : `${first}–${last}`;
}

export function buildPageMap(
  pages: readonly PageSummary[],
  spreads: readonly SpreadSummary[],
  sections: readonly SectionSummary[],
  masters: readonly MasterPageSummary[],
): PageMap {
  // Sections, in page order; the pages before the first named one are the
  // document's own start (Go to page counts them the same way).
  const placed = sections
    .filter((s) => typeof s.startPageIndex === "number")
    .sort((a, b) => a.startPageIndex! - b.startPageIndex!);
  const starts: {
    id: string | null;
    prefix: string;
    labelStyle: string;
    start: number;
  }[] = [];
  if (
    pages.length > 0 &&
    (placed.length === 0 || placed[0]!.startPageIndex! > 0)
  )
    starts.push({ id: null, prefix: "", labelStyle: "arabic", start: 0 });
  for (const s of placed)
    starts.push({
      id: s.selfId,
      prefix: s.prefix,
      labelStyle: s.labelStyle,
      start: s.startPageIndex!,
    });
  const mapSections: MapSection[] = starts.map((s, i) => ({
    ...s,
    order: i + 1,
    count: (starts[i + 1]?.start ?? pages.length) - s.start,
  }));
  const sectionAt = (index: number) => {
    let found = -1;
    mapSections.forEach((s, i) => {
      if (s.start <= index) found = i;
    });
    return found;
  };

  const mapPages: MapPage[] = pages.map((p, i) => ({
    id: p.selfId,
    position: i + 1,
    folio: p.name && p.name !== "" ? p.name : String(i + 1),
    masterId: bareMasterId(p.appliedMaster),
    masterRef: p.appliedMaster ?? null,
    sizePt: [p.sizePt[0], p.sizePt[1]],
    spreadId: p.spreadId ?? null,
    overrides: p.overrideList?.length ?? 0,
    section: sectionAt(i),
  }));
  const page = new Map(mapPages.map((p) => [p.id, p]));

  // Spreads: their pages by id when the engine names them, else by count
  // in document order (an older worker).
  const mapSpreads: MapSpread[] = [];
  let cursor = 0;
  for (const s of spreads) {
    const own = s.pageIds
      ? s.pageIds.map((id) => page.get(id)).filter((p) => p !== undefined)
      : mapPages.slice(cursor, cursor + Math.max(1, s.pageCount));
    cursor += own.length;
    if (own.length === 0) continue;
    const first = own[0]!;
    const last = own[own.length - 1]!;
    mapSpreads.push({
      id: s.selfId,
      pages: own,
      folios: rangeOf(first.folio, last.folio),
      positions: rangeOf(String(first.position), String(last.position)),
      section: first.section,
      items: s.members ? s.members.length : null,
    });
  }
  // Pages no spread named (an older worker without spreads): one each.
  const spreadOf = new Set(mapSpreads.flatMap((s) => s.pages.map((p) => p.id)));
  for (const p of mapPages)
    if (!spreadOf.has(p.id))
      mapSpreads.push({
        id: p.spreadId ?? p.id,
        pages: [p],
        folios: p.folio,
        positions: String(p.position),
        section: p.section,
        items: null,
      });
  mapSpreads.sort((a, b) => a.pages[0]!.position - b.pages[0]!.position);

  const mapMasters: MapMaster[] = masters.map((m) => {
    const { prefix, name } = splitMasterLabel(m.label);
    return {
      id: m.selfId,
      label: m.label,
      prefix,
      name,
      sizesPt: (m.pages ?? []).map((p) => [p.sizePt[0], p.sizePt[1]] as const),
      pageIds: (m.pages ?? []).map((p) => p.selfId),
      basedOn: bareMasterId(m.pages?.[0]?.appliedMaster),
      usedOn: mapPages
        .filter((p) => p.masterId === bareMasterId(m.selfId))
        .map((p) => p.id),
      derived: masters
        .filter(
          (o) =>
            bareMasterId(o.pages?.[0]?.appliedMaster) ===
            bareMasterId(m.selfId),
        )
        .map((o) => o.selfId),
    };
  });
  const master = new Map(mapMasters.map((m) => [bareMasterId(m.id)!, m]));

  return {
    pages: mapPages,
    spreads: mapSpreads,
    sections: mapSections,
    masters: mapMasters,
    page,
    master,
  };
}

/** The page map of the open document, or why it could not be read. */
export function usePageMap(): {
  map: PageMap | null;
  error: string | null;
  retry: () => void;
} {
  const pages = useCollectionRead<PageSummary>("pages");
  const spreads = useCollectionRead<SpreadSummary>("spreads");
  const sections = useCollectionRead<SectionSummary>("sections");
  const masters = useCollectionRead<MasterPageSummary>("masterPages");
  const error =
    pages.error ?? spreads.error ?? sections.error ?? masters.error ?? null;
  const retry = () => {
    pages.retry();
    spreads.retry();
    sections.retry();
    masters.retry();
  };
  if (
    pages.items === null ||
    spreads.items === null ||
    sections.items === null ||
    masters.items === null
  )
    return { map: null, error, retry };
  return {
    map: buildPageMap(
      pages.items,
      spreads.items,
      sections.items,
      masters.items,
    ),
    error,
    retry,
  };
}

/** The pages `text` names: positions and folios, single or as runs, comma
 *  separated ("1, 6–9", "F–1", "+6" for the sixth page whatever its
 *  label). A folio is read first, as Go to page reads it; a number no page
 *  is labelled with is the page at that position. Null when a part names
 *  no page. */
export function pagesNamed(text: string, map: PageMap): string[] | null {
  const ids: string[] = [];
  const one = (token: string): number | null => {
    const t = token.trim();
    if (t === "") return null;
    if (/^\+\d+$/.test(t)) {
      const n = Number(t.slice(1));
      return n >= 1 && n <= map.pages.length ? n - 1 : null;
    }
    const exact = map.pages.findIndex((p) => p.folio === t);
    if (exact >= 0) return exact;
    const loose = map.pages.findIndex(
      (p) => p.folio.toLowerCase() === t.toLowerCase(),
    );
    if (loose >= 0) return loose;
    const n = Number(t);
    return Number.isInteger(n) && n >= 1 && n <= map.pages.length
      ? n - 1
      : null;
  };
  for (const part of text.split(",")) {
    const t = part.trim();
    if (t === "") continue;
    const at = one(t);
    if (at !== null) {
      ids.push(map.pages[at]!.id);
      continue;
    }
    // A run: "6–9", "6-9", "F–1–F–3" split at the dash that leaves two
    // pages on either side.
    let run: [number, number] | null = null;
    for (let i = 1; i < t.length - 1 && !run; i++) {
      if (t[i] !== "-" && t[i] !== "–") continue;
      const a = one(t.slice(0, i));
      const b = one(t.slice(i + 1));
      if (a !== null && b !== null) run = [Math.min(a, b), Math.max(a, b)];
    }
    if (!run) return null;
    for (let i = run[0]; i <= run[1]; i++) ids.push(map.pages[i]!.id);
  }
  const unique = [...new Set(ids)];
  return unique.length > 0 ? unique : null;
}

/** `ids` as runs of folios in page order ("ii, 6–9, F–1–F–2"): what a
 *  page set is called in words and what `pagesNamed` reads back. */
export function folioRange(ids: readonly string[], map: PageMap): string {
  const pages = ids
    .map((id) => map.page.get(id))
    .filter((p): p is MapPage => p !== undefined)
    .sort((a, b) => a.position - b.position);
  const runs: string[] = [];
  for (let i = 0; i < pages.length;) {
    let j = i;
    while (
      j + 1 < pages.length &&
      pages[j + 1]!.position === pages[j]!.position + 1
    )
      j++;
    runs.push(
      j === i ? pages[i]!.folio : rangeOf(pages[i]!.folio, pages[j]!.folio),
    );
    i = j + 1;
  }
  return runs.join(", ");
}
