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

// The schema renderer v2's pure half (plugin-api schema v1.3): reading a
// `SchemaText` / `SchemaNumber` off the published bindings, the order a
// panel's sections draw in (changed-first), and the words a section is
// found by. Lookups only, like a gate: a name is read, never evaluated.

import { pathWords, matchesQuery } from "./property-search";
import { resolveGate } from "./schema-gate";
import type {
  PanelSchemaArrange,
  PanelSchemaPropertyRow,
  PanelSchemaRow,
  PanelSchemaSection,
  SchemaNumber,
  SchemaText,
} from "./schema-panel-types";
import { isPropertyRow } from "./schema-panel-types";

type Lookup = (name: string) => unknown;

/** The text as written, or the published string (empty when the binding
 *  holds none). */
export function resolveText(t: SchemaText | undefined, get: Lookup): string {
  if (t === undefined) return "";
  if (typeof t === "string") return t;
  const v = get(t.bind);
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
}

/** The number as written, or the published number (null when the binding
 *  holds none). */
export function resolveNumber(
  n: SchemaNumber | undefined,
  get: Lookup,
): number | null {
  if (n === undefined) return null;
  if (typeof n === "number") return Number.isFinite(n) ? n : null;
  const v = get(n.bind);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** A section's stable key: its id, its title, else its place. */
export function sectionKey(s: PanelSchemaSection, index: number): string {
  return s.id ?? (s.title !== undefined ? `title:${s.title}` : `at:${index}`);
}

/** The sections in drawing order. Under `changedFirst`: the sections that
 *  declare neither gate keep their place at the top, then the active ones,
 *  the changed ones and the rest, each group in declared order. */
export function arrangeSections(
  sections: readonly PanelSchemaSection[],
  arrange: PanelSchemaArrange | undefined,
  get: Lookup,
): Array<{ section: PanelSchemaSection; index: number }> {
  const all = sections.map((section, index) => ({ section, index }));
  if (!arrange?.changedFirst) return all;
  const declares = (s: PanelSchemaSection) =>
    s.changed !== undefined || s.active !== undefined;
  const rank = (s: PanelSchemaSection) => {
    if (!declares(s)) return 0;
    if (s.active !== undefined && resolveGate(s.active, get)) return 1;
    if (s.changed !== undefined && resolveGate(s.changed, get)) return 2;
    return 3;
  };
  return all
    .map((e) => ({ ...e, rank: rank(e.section) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ section, index }) => ({ section, index }));
}

/** Whether the `changed` view shows a section: it declares neither gate,
 *  one of them holds, or it holds a value bound to data (a binding is a
 *  change the plugin's defaults cannot see). */
export function shownInChangedView(
  s: PanelSchemaSection,
  get: Lookup,
  bound: number,
): boolean {
  if (s.changed === undefined && s.active === undefined) return true;
  return (
    resolveGate(s.active ?? false, get) ||
    resolveGate(s.changed ?? false, get) ||
    bound > 0
  );
}

/** The words one row is found by: its label, its path as words, its
 *  declared terms and the text it shows. */
export function rowTerms(row: PanelSchemaRow, get: Lookup): string[] {
  const out: string[] = [...(row.terms ?? [])];
  if (isPropertyRow(row)) {
    if (row.label) out.push(row.label);
    out.push(pathWords(row.path), row.path);
    return out;
  }
  const label = (row.props as { label?: unknown } | undefined)?.label;
  if (typeof label === "string") out.push(label);
  if (row.text !== undefined) out.push(resolveText(row.text, get));
  if (row.command) out.push(row.command.label);
  return out;
}

/** Whether a section holds `query`: its title, detail or any row. */
export function sectionMatches(
  s: PanelSchemaSection,
  query: string,
  get: Lookup,
): boolean {
  const terms = [
    s.title ?? "",
    resolveText(s.detail, get),
    ...s.rows.flatMap((r) => rowTerms(r, get)),
  ];
  return matchesQuery(query, terms);
}

/** Whether a property row needs the v1.3 presentation (read-only, a
 *  duration, "never", thumbnails), not PropertyField's. */
export function isV2PropertyRow(row: PanelSchemaPropertyRow): boolean {
  return (
    row.readOnly === true ||
    row.time !== undefined ||
    row.never !== undefined ||
    row.style === "thumbnails"
  );
}
