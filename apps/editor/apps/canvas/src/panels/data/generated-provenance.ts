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

// The provenance of generated pages (Direct Layout 23.02): what the data
// merge wrote on each frame it made, read back. The merge labels every
// frame under paged.data's key (engine ADR 1350; data ADRs 567 and 572):
//
//   {"v":1,"data":{"kind":"merge","merge":"<id>","query":"<query>",
//    "record":<row>,"key":"<record key>","revision":<n>,"frame":<i>}}
//
// `key` names the record; `record` is only where it stood among the rows
// when the merge ran, and the rows move. A record is found by its key and
// never by its position: a label without a key names no record.

import type { ElementId, Mutation, SceneTreeNode } from "@paged-media/client";
import type { DataTableInfo } from "@paged-media/plugin-api";
import { decodeEnvelope, labelKey } from "@paged-media/helpers";

import type { RecordKey } from "./data-grid-model";

/** The key a merged frame's label is written under: paged.data's. */
export const MERGE_LABEL_KEY = labelKey("media.paged.data");

/** What a merged frame's label says about where it came from. */
export interface MergeProvenance {
  /** The merge that wrote it. */
  merge: string;
  /** The data query its record came from. */
  query: string | null;
  /** The record's key, as text (one key field: its value; several: a JSON
   *  array of the values' texts); null when the label names none. */
  key: string | null;
  /** The revision of the query's result the merge read. */
  revision: number | null;
  /** Where the record stood among the rows: a position, never a name. */
  record: number | null;
}

const count = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;

/** A label value's merge provenance; null when it is not a merge label. */
export function readMergeLabel(
  text: string | null | undefined,
): MergeProvenance | null {
  const d = decodeEnvelope<Record<string, unknown>>(text)?.data;
  if (!d || typeof d !== "object") return null;
  if (d.kind !== "merge" || typeof d.merge !== "string") return null;
  return {
    merge: d.merge,
    query: typeof d.query === "string" ? d.query : null,
    key: typeof d.key === "string" && d.key !== "" ? d.key : null,
    revision: count(d.revision),
    record: count(d.record),
  };
}

/** A page item the merge wrote, and its label. */
export interface GeneratedItem {
  id: ElementId;
  label: MergeProvenance;
}

/** Every page item of the scene tree that carries a merge label. */
export function generatedItems(
  tree: readonly SceneTreeNode[],
): GeneratedItem[] {
  const out: GeneratedItem[] = [];
  const walk = (nodes: readonly SceneTreeNode[]) => {
    for (const n of nodes) {
      const entry = n.id
        ? n.pluginMetadata?.find((m) => m.key === MERGE_LABEL_KEY)
        : undefined;
      const label = readMergeLabel(entry?.value);
      if (n.id && label) out.push({ id: n.id, label });
      if (n.children) walk(n.children);
    }
  };
  walk(tree);
  return out;
}

/** One record a page shows, named by its key. */
export interface PageRecord {
  query: string | null;
  key: string;
  revision: number | null;
  /** Every page (index) an object of this record is on, in order. */
  pages: number[];
}

/** What a page's generated objects say about where they came from. */
export interface PageProvenance {
  /** The page's objects that carry a merge label, with a key or not. */
  items: ElementId[];
  /** The query the first of them came from. */
  query: string | null;
  /** The records they name by key, in the order the page's objects do. */
  records: PageRecord[];
}

/** The provenance of page `page`, from the generated items and the page
 *  (index; -1 for none) each is on. */
export function pageProvenance(
  placed: readonly { item: GeneratedItem; page: number }[],
  page: number,
): PageProvenance {
  const here = placed.filter((p) => p.page === page && page >= 0);
  const records: PageRecord[] = [];
  for (const { item } of here) {
    const { query, key, revision } = item.label;
    if (key === null) continue;
    if (records.some((r) => r.query === query && r.key === key)) continue;
    const pages = [
      ...new Set(
        placed
          .filter(
            (p) =>
              p.page >= 0 &&
              p.item.label.query === query &&
              p.item.label.key === key,
          )
          .map((p) => p.page),
      ),
    ].sort((a, b) => a - b);
    records.push({ query, key, revision, pages });
  }
  return {
    items: here.map((p) => p.item.id),
    query: here[0]?.item.label.query ?? null,
    records,
  };
}

/** `pages` (indexes) as the reader names them: a run as its first and last
 *  ("6–7"), else each ("2, 5"). */
export function pageRun(
  pages: readonly number[],
  name: (index: number) => string,
): string {
  if (pages.length === 0) return "";
  const run = pages.every((p, i) => i === 0 || p === pages[i - 1]! + 1);
  if (run && pages.length > 1)
    return `${name(pages[0]!)}–${name(pages[pages.length - 1]!)}`;
  return pages.map(name).join(", ");
}

/** The mutation that removes the merge labels of `items`: one batch, one
 *  undo step. */
export function clearProvenanceMutation(items: readonly ElementId[]): Mutation {
  return {
    op: "batch",
    args: {
      ops: items.map((elementId) => ({
        op: "setPluginMetadata",
        args: { elementId, key: MERGE_LABEL_KEY, value: null },
      })),
    },
  } as Mutation;
}

function typed(
  text: string,
  ty: string | undefined,
): string | number | boolean {
  if (ty === "int" || ty === "float") {
    const n = Number(text);
    return text.trim() !== "" && Number.isFinite(n) ? n : text;
  }
  if (ty === "bool" && (text === "true" || text === "false"))
    return text === "true";
  return text;
}

/** The key a label's text names, as `table` keys its records (each key
 *  field's value, typed as the field is); null when the table names no key
 *  fields or the text does not fit them. */
export function recordKeyOf(
  text: string,
  table: Pick<DataTableInfo, "key" | "schema">,
): RecordKey | null {
  const fields = table.key ?? [];
  if (fields.length === 0) return null;
  let texts: unknown = [text];
  if (fields.length > 1) {
    try {
      texts = JSON.parse(text);
    } catch {
      return null;
    }
  }
  if (
    !Array.isArray(texts) ||
    texts.length !== fields.length ||
    !texts.every((t) => typeof t === "string")
  )
    return null;
  const key: RecordKey = {};
  fields.forEach((f, i) => {
    const ty = table.schema.fields.find((x) => x.name === f)?.ty;
    key[f] = typed(texts[i] as string, ty);
  });
  return key;
}
