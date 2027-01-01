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

// `.paged` CONTAINER persistence for the imported workbook (file-format.md §4/§8).
//
// The XLSX workbook bytes are the sheet frame's SOURCE. They rode `host.blob`
// (OPFS, S-08) — per-BROWSER storage that does NOT travel with the document
// (you re-import after opening on another machine). They now ALSO persist as a
// `.paged` container part (`paged/media.paged.sheet/workbook.xlsx`) via
// `host.parts`: uncapped, binary-friendly, and it travels WITH the file. The
// blob stays as a per-browser cache + backward-compat read source; the part is
// the portable home + the read PREFERENCE.
//
// Singleton, mirroring S-08: the LAST imported workbook is the one persisted
// (per-plugin, not per-frame). Backward-safe: a document with no part falls
// back to the blob, so existing documents keep working unchanged.

import { fnv1a32 } from "@paged-media/helpers";
import type { BundleHost } from "@paged-media/plugin-api";

import type { SnapshotBase } from "./engine-snapshot";
import type { WorkbookBase } from "./object-bridge";

type PartsHost = Pick<BundleHost, "parts">;

/** The workbook bytes + its display name, each a part relative to this
 *  plugin's `paged/media.paged.sheet/` namespace (the host prepends it). */
const WORKBOOK_PART = "workbook.xlsx";
const WORKBOOK_NAME_PART = "workbook.name";

/** The name a workbook restores under when its name part is missing. */
const DEFAULT_NAME = "workbook.xlsx";

/** Write the workbook + its display name to the container parts (the portable,
 *  uncapped home). Best-effort: no container writer ⇒ no-op (the blob remains
 *  the source). */
export async function writeWorkbookPart(
  host: PartsHost,
  bytes: Uint8Array,
  name: string,
  /** Plan G4 — the chart slots the bytes no longer carry (the engine's
   *  `chartTombstones`); a later restore re-opens them. Null (a workbook
   *  no chart was deleted from) leaves the part alone. */
  chartSlots: readonly number[] | null = null,
  /** Sheet ADR 535 — where the cells come from (null: an opened file). */
  link: DatasetLink | null = null,
  /** The document label the bytes go on from (null: it has none). */
  base: WorkbookBase | null = null,
  /** Which of the document's workbooks it is, where that changed (null: its
   *  first). */
  number?: number | null,
): Promise<void> {
  if (number || (number === null && (await host.parts.read(NUMBER_PART))))
    await host.parts.write(
      NUMBER_PART,
      new TextEncoder().encode(String(number ?? 1)),
    );
  await host.parts.write(WORKBOOK_PART, bytes);
  await host.parts.write(WORKBOOK_NAME_PART, new TextEncoder().encode(name));
  if (base) {
    await host.parts.write(
      BASE_PART,
      new TextEncoder().encode(
        JSON.stringify({ ...base, of: bytesKey(bytes) }),
      ),
    );
  }
  if (link) {
    // Keyed to the bytes like the chart slots: a workbook written later
    // without a source never reads an earlier one's.
    await host.parts.write(
      DATASET_PART,
      new TextEncoder().encode(
        JSON.stringify({ ...link, of: bytesKey(bytes) }),
      ),
    );
  }
  if (chartSlots) {
    // Keyed to the bytes, so slots never reach another workbook's bytes (an
    // import over a workbook a chart was deleted from writes no slots).
    await host.parts.write(
      CHART_SLOTS_PART,
      new TextEncoder().encode(
        JSON.stringify({ of: bytesKey(bytes), slots: chartSlots }),
      ),
    );
  }
}

/** Which of the document's workbooks it is, for one that took another's
 *  place (sheet ADR 543). Not keyed to the bytes: a program that does not
 *  know it may edit the workbook, which stays the same one. */
const NUMBER_PART = "workbook.number";

/** The number of the document's workbook, null for its first. */
export async function readWorkbookNumber(
  host: PartsHost,
): Promise<number | null> {
  const bytes = await host.parts.read(NUMBER_PART);
  const text = bytes ? new TextDecoder().decode(bytes) : "";
  return /^\d{1,9}$/.test(text) && Number(text) > 1 ? Number(text) : null;
}

/** Plan G4 — the deleted chart slots stored beside the workbook bytes. */
const CHART_SLOTS_PART = "workbook.chart-slots.json";

/** Read the workbook + name from the container parts, or `null` when absent /
 *  no container writer — the caller then falls back to the per-browser blob. */
export async function readWorkbookPart(host: PartsHost): Promise<{
  bytes: Uint8Array;
  name: string;
  chartSlots: number[];
  link: DatasetLink | null;
  base: WorkbookBase | null;
  number: number | null;
} | null> {
  const bytes = await host.parts.read(WORKBOOK_PART);
  if (!bytes) return null;
  const nameBytes = await host.parts.read(WORKBOOK_NAME_PART);
  const name = nameBytes ? new TextDecoder().decode(nameBytes) : DEFAULT_NAME;
  return {
    bytes,
    name,
    chartSlots: await readChartSlots(host, bytes),
    link: await readDatasetLink(host, bytes),
    base: await readBase(host, bytes),
    number: await readWorkbookNumber(host),
  };
}

/** The document label the workbook bytes go on from, keyed to them: a grid
 *  edit moves the workbook and not the label, so the version the label names
 *  is older than these bytes (`version-track.ts`). */
const BASE_PART = "workbook.version.json";

/** The stored base, when it belongs to `bytes`. */
async function readBase(
  host: PartsHost,
  bytes: Uint8Array,
): Promise<WorkbookBase | null> {
  try {
    const raw = await host.parts.read(BASE_PART);
    if (!raw) return null;
    const v = JSON.parse(new TextDecoder().decode(raw)) as {
      of?: unknown;
      label?: unknown;
      loaded?: unknown;
    };
    if (v.of !== bytesKey(bytes) || typeof v.label !== "string") return null;
    return {
      label: v.label,
      loaded: typeof v.loaded === "string" ? v.loaded : null,
    };
  } catch {
    return null;
  }
}

/** Sheet ADR 535 — the workbook's source relationship, stored beside it: a
 *  published dataset (live, or a snapshot kept until the author updates
 *  it) or a table of the document's data, the revision the cells hold, and
 *  a snapshot's comparison base (`snapshotBase`, plain data the engine
 *  reads back). */
export interface DatasetLink {
  providerId: string;
  revision: string;
  live: boolean;
  kind?: "table";
  writable?: boolean;
  /** A table's field names, in column order (its edits are written back). */
  fields?: string[];
  /** The extent the source last wrote (a re-pull clears beyond it). */
  extent?: { rows: number; cols: number };
  base?: SnapshotBase;
}

const DATASET_PART = "dataset.json";

/** The stored source relationship, when it belongs to `bytes`. */
async function readDatasetLink(
  host: PartsHost,
  bytes: Uint8Array,
): Promise<DatasetLink | null> {
  try {
    const raw = await host.parts.read(DATASET_PART);
    if (!raw) return null;
    const { of, ...link } = JSON.parse(new TextDecoder().decode(raw)) as {
      of?: unknown;
    } & Partial<DatasetLink>;
    if (of !== bytesKey(bytes)) return null;
    if (typeof link.providerId !== "string") return null;
    if (typeof link.revision !== "string") return null;
    return { ...link, live: link.live === true } as DatasetLink;
  } catch {
    return null;
  }
}

/** The stored chart slots, when they belong to `bytes`. */
async function readChartSlots(
  host: PartsHost,
  bytes: Uint8Array,
): Promise<number[]> {
  try {
    const raw = await host.parts.read(CHART_SLOTS_PART);
    if (!raw) return [];
    const v = JSON.parse(new TextDecoder().decode(raw)) as {
      of?: unknown;
      slots?: unknown;
    };
    if (v.of !== bytesKey(bytes) || !Array.isArray(v.slots)) return [];
    return v.slots.filter(
      (n): n is number => Number.isInteger(n) && (n as number) >= 0,
    );
  } catch {
    return [];
  }
}

/** A short key of a byte string (its length and FNV-1a 32). */
export function bytesKey(bytes: Uint8Array): string {
  return `${bytes.length}:${fnv1a32(bytes).toString(16)}`;
}

/** The named filter views (sheet ADR 517) — criteria saved beside the
 *  workbook, not inside the xlsx (Excel has no named sheet filter views).
 *  The engine lists them (`listFilterViews`) and restores them
 *  (`setFilterViews`); this is their part. */
const FILTER_VIEWS_PART = "filter-views.json";

/** Write the named filter views (no container writer ⇒ no-op). */
export async function writeFilterViewsPart(
  host: PartsHost,
  views: readonly unknown[],
): Promise<void> {
  await host.parts.write(
    FILTER_VIEWS_PART,
    new TextEncoder().encode(JSON.stringify(views)),
  );
}

/** Read the named filter views, `[]` when absent or unreadable. */
export async function readFilterViewsPart(host: PartsHost): Promise<unknown[]> {
  try {
    const bytes = await host.parts.read(FILTER_VIEWS_PART);
    if (!bytes) return [];
    const v: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
