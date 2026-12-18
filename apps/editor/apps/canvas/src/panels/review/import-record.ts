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

// The import record of a document (the brief's 22.04, "Check → Import"):
// what the import found missing when the file was opened, dated, apart
// from what the links are now.
//
//   · `readImportFacts` reads, right after a load, the links the build
//     could not resolve (grouped by file, each placement with its page) and
//     the fonts it had to substitute. The engine's loss entries say what
//     the format could not carry; these say what the file pointed at that
//     was not there.
//   · The record lives on the document as its label `x-paged:import-report`
//     (PM-0018's carrier: undoable, kept by `.paged` and by an IDML export)
//     once the person acts on it: clearing the report writes when it was
//     cleared, so a reopened publication says the report was cleared and
//     never that its import was clean. Writing it at the load itself would
//     mark a document changed the moment it opened.

import type {
  CanvasClient,
  ElementId,
  FontSummary,
  LinkSummary,
  PageSummary,
  SceneTreeNode,
} from "@paged-media/client";
import { decodeEnvelope, encodeEnvelope } from "@paged-media/helpers";

export const IMPORT_RECORD_LABEL = "x-paged:import-report";
const IMPORT_RECORD_VERSION = 1;

/** One placement of a missing file: the item (its id string, as a loss
 *  entry names items) and its page (0-based; null when off any page). */
export interface MissingPlacement {
  readonly item: string;
  /** The item in the scene, when it was found there. */
  readonly element?: ElementId;
  readonly page: number | null;
}

/** A file the document points at and the build could not find. */
export interface MissingLinkGroup {
  /** The file's name ("paper-fold.tif"). */
  readonly file: string;
  /** The link as the document stores it. */
  readonly uri: string;
  readonly placements: readonly MissingPlacement[];
}

export interface ImportFacts {
  readonly missingLinks: readonly MissingLinkGroup[];
  /** Families drawn in a substitute. */
  readonly missingFonts: readonly string[];
}

/** The file name of a link ("file:///a/b/paper%20fold.tif" → "paper fold.tif"). */
export function linkFileName(uri: string): string {
  const last = uri.split(/[\\/]/).filter(Boolean).pop() ?? uri;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

const idOf = (id: ElementId) =>
  typeof id.id === "string" ? id.id : JSON.stringify(id.id);

/** What the open document points at and does not have. */
export async function readImportFacts(
  client: Pick<CanvasClient, "collection" | "sceneTree" | "elementGeometry">,
): Promise<ImportFacts> {
  const [links, fonts] = await Promise.all([
    client.collection<LinkSummary>("links"),
    client.collection<FontSummary>("fonts"),
  ]);
  const missingFonts = [
    ...new Set(fonts.filter((f) => f.isMissing).map((f) => f.family)),
  ];
  const missing = links.filter((l) => l.status === "missing");
  if (missing.length === 0) return { missingLinks: [], missingFonts };
  // Each placement's page: its item in the scene, then its geometry.
  const wanted = new Set(missing.map((l) => l.hostSelfId));
  const items = new Map<string, ElementId>();
  const walk = (nodes: readonly SceneTreeNode[]) => {
    for (const n of nodes) {
      if (n.id && wanted.has(idOf(n.id))) items.set(idOf(n.id), n.id);
      if (n.children) walk(n.children);
    }
  };
  walk(await client.sceneTree());
  const [geometry, pages] = await Promise.all([
    items.size > 0
      ? client.elementGeometry([...items.values()])
      : Promise.resolve([]),
    client.collection<PageSummary>("pages"),
  ]);
  const pageIndex = new Map(pages.map((p, i) => [String(p.selfId), i]));
  const pageOf = new Map<string, number | null>();
  for (const g of geometry)
    pageOf.set(
      idOf(g.id),
      g.pageId != null ? (pageIndex.get(String(g.pageId)) ?? null) : null,
    );
  const groups = new Map<string, MissingPlacement[]>();
  for (const l of missing) {
    const list = groups.get(l.uri) ?? [];
    const element = items.get(l.hostSelfId);
    list.push({
      item: l.hostSelfId,
      ...(element ? { element } : {}),
      page: pageOf.get(l.hostSelfId) ?? null,
    });
    groups.set(l.uri, list);
  }
  return {
    missingLinks: [...groups.entries()]
      .map(([uri, placements]) => ({
        uri,
        file: linkFileName(uri),
        placements: placements.sort(
          (a, b) => (a.page ?? Infinity) - (b.page ?? Infinity),
        ),
      }))
      .sort(
        (a, b) =>
          b.placements.length - a.placements.length ||
          a.file.localeCompare(b.file),
      ),
    missingFonts,
  };
}

/** The import record a document carries. */
export interface ImportRecord {
  /** The file it was imported from. */
  readonly name: string;
  readonly format: string;
  /** When the import was checked (ms since the epoch). */
  readonly importedAt: number;
  readonly missingLinks: number;
  readonly missingFonts: number;
  /** Loss entries, counted. */
  readonly losses: number;
  /** When the report was cleared; absent while it stands. */
  readonly clearedAt?: number;
}

const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const count = (v: unknown) => (finite(v) && v >= 0 ? Math.round(v) : 0);

/** The record of a label value, field by field; null when there is none. */
export function readImportRecord(
  text: string | null | undefined,
): ImportRecord | null {
  const env = decodeEnvelope<Record<string, unknown>>(text);
  const d = env?.data;
  if (!d || typeof d !== "object") return null;
  if (typeof d.name !== "string" || !finite(d.importedAt)) return null;
  return {
    name: d.name.slice(0, 260),
    format: typeof d.format === "string" ? d.format.slice(0, 16) : "idml",
    importedAt: d.importedAt,
    missingLinks: count(d.missingLinks),
    missingFonts: count(d.missingFonts),
    losses: count(d.losses),
    ...(finite(d.clearedAt) ? { clearedAt: d.clearedAt } : {}),
  };
}

/** The document's import record, from its meta's plugin metadata. */
export function importRecordOfMeta(
  meta: {
    pluginMetadata?: ReadonlyArray<{ key: string; value: string }>;
  } | null,
): ImportRecord | null {
  return readImportRecord(
    meta?.pluginMetadata?.find((e) => e.key === IMPORT_RECORD_LABEL)?.value ??
      null,
  );
}

/** The mutation that writes `record` (null removes it). One undo step. */
export function importRecordMutation(record: ImportRecord | null): {
  op: "setDocumentMetadata";
  args: { key: string; value: string | null };
} {
  return {
    op: "setDocumentMetadata",
    args: {
      key: IMPORT_RECORD_LABEL,
      value: record ? encodeEnvelope(record, IMPORT_RECORD_VERSION) : null,
    },
  };
}
