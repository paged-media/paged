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

// The Records table's selected record and output set (Direct Layout 22.06,
// editor ADR 291). Over a query that names its records by a key (data ADR
// 568), the selected record is held by its key: a filter, a sort or a
// refresh of the source in another order finds it again, and when the key
// is gone, from the view or from the data, the table says so. The output
// set is the query's records, whatever the grid's filter shows: a filter
// changes the table only.

import { useEffect, useState, type CSSProperties } from "react";

import type { DataService, DataTableInfo } from "@paged-media/plugin-api";
import { color, font, radius, status } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { countSql, keyCountSql, type RecordKey } from "./data-grid-model";
import { recordStyle, type RecordCue } from "./data-record-status";

const M = defineMessages("app.dataPanel.selected", {
  selected: "Record {key} selected",
  filtered: "Record {key} is selected, but your filter hides it.",
  gone: "Record {key} is no longer in the data: the source has no record with this key now.",
  clear: "Clear",
  outputSet:
    "Output set: all {count, plural, one {# record} other {# records}}",
  filterNote:
    "Your filter changes the table only. All {count, plural, one {# record} other {# records}} will publish.",
  freeze: "Freeze {fields}",
});

const small: CSSProperties = { font: `11px ${font.sans}`, color: color.fg };
const muted: CSSProperties = { ...small, color: color.mutedFg };
const button: CSSProperties = {
  ...small,
  height: 22,
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  background: color.bg,
  padding: "0 8px",
  cursor: "pointer",
};

/** Where the selected record stands in the view now: at an index, hidden
 *  by the grid's filter, or gone from the data. */
export type RecordPlace =
  { kind: "shown"; index: number } | { kind: "filtered" } | { kind: "gone" };

/** Finds the record with `key` (the one `atQuery`, `recordAtSql`, asks
 *  for) in the view, anew whenever the view or the data changes; null
 *  while it is being found, or with no key. */
export function useRecordPlace(
  service: DataService,
  table: string,
  atQuery: string,
  key: RecordKey | null,
  revision: number,
): RecordPlace | null {
  const [place, setPlace] = useState<{
    for: string;
    place: RecordPlace;
  } | null>(null);
  const keyJson = key ? JSON.stringify(key) : null;
  const token = keyJson ? `${atQuery}\n${revision}` : "";
  useEffect(() => {
    if (!keyJson || typeof service.query !== "function") return;
    let live = true;
    const wanted = JSON.parse(keyJson) as RecordKey;
    const find = async (): Promise<RecordPlace> => {
      const at = await service.query!(atQuery);
      if (at.rowCount > 0)
        return { kind: "shown", index: Number(at.columns[0]?.[0] ?? 0) };
      const n = await service.query!(keyCountSql(table, wanted));
      return Number(n.columns[0]?.[0] ?? 0) > 0
        ? { kind: "filtered" }
        : { kind: "gone" };
    };
    const asked = `${atQuery}\n${revision}`;
    find().then(
      (p) => live && setPlace({ for: asked, place: p }),
      // A view that cannot be read says so in the grid; the record is
      // not claimed gone.
      () => live && setPlace(null),
    );
    return () => {
      live = false;
    };
  }, [service, table, atQuery, keyJson, revision]);
  return place && place.for === token ? place.place : null;
}

/** A key as the table shows it: its values, in its fields' order. */
export function keyText(key: RecordKey): string {
  return Object.values(key).map(String).join(" · ");
}

/** The selected record's line: which one, or why the view does not show
 *  it, with a way to let it go. */
export function SelectedRecordLine({
  recordKey,
  place,
  onClear,
}: {
  recordKey: RecordKey;
  place: RecordPlace | null;
  onClear: () => void;
}) {
  const { t } = useStrings();
  const key = keyText(recordKey);
  const text =
    place?.kind === "gone"
      ? t(M.gone, { key })
      : place?.kind === "filtered"
        ? t(M.filtered, { key })
        : t(M.selected, { key });
  const away = place?.kind === "gone" || place?.kind === "filtered";
  return (
    <div
      data-data-selected={key}
      data-data-selected-place={place?.kind ?? "pending"}
      role={away ? "status" : undefined}
      style={{
        display: "flex",
        gap: 6,
        alignItems: "center",
        padding: `0 8px 4px`,
      }}
    >
      <span
        style={
          place?.kind === "gone"
            ? { ...small, color: status.warn }
            : away
              ? small
              : muted
        }
      >
        {text}
      </span>
      {away ? (
        <button
          type="button"
          style={button}
          data-data-selected-clear=""
          onClick={onClear}
        >
          {t(M.clear)}
        </button>
      ) : null}
    </div>
  );
}

/** The records a query publishes, counted without the grid's filter, and
 *  what the filter does to them: nothing. */
export function OutputSet({
  service,
  table,
  filtered,
  revision,
}: {
  service: DataService;
  table: DataTableInfo;
  /** Whether the grid filters the table now. */
  filtered: boolean;
  revision: number;
}) {
  const { t } = useStrings();
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (typeof service.query !== "function") return;
    let live = true;
    service.query(countSql(table.name, [], "all", null)).then(
      (n) => live && setCount(Number(n.columns[0]?.[0] ?? 0)),
      () => live && setCount(null),
    );
    return () => {
      live = false;
    };
  }, [service, table.name, revision]);
  if (count === null) return null;
  return (
    <div
      data-data-output-set={count}
      style={{ display: "grid", gap: 2, padding: `0 8px 4px` }}
    >
      <span style={small}>{t(M.outputSet, { count })}</span>
      {filtered ? (
        <span data-data-output-note="" style={muted}>
          {t(M.filterNote, { count })}
        </span>
      ) : null}
    </div>
  );
}

/** A frozen cell's background: opaque, so the columns that scroll under
 *  it do not show through, with its row's tint over it. */
export function frozenBackground(cue: RecordCue): string {
  const tint = recordStyle(cue).background;
  return typeof tint === "string"
    ? `linear-gradient(${tint}, ${tint}), ${color.bg}`
    : color.bg;
}

/** The toggle that keeps the key columns in view as the table scrolls. */
export function FreezeToggle({
  fields,
  on,
  onToggle,
}: {
  fields: readonly string[];
  on: boolean;
  onToggle: () => void;
}) {
  const { t } = useStrings();
  return (
    <label style={{ ...muted, display: "flex", gap: 4, alignItems: "center" }}>
      <input
        type="checkbox"
        data-data-freeze=""
        checked={on}
        onChange={onToggle}
      />
      {t(M.freeze, { fields: fields.join(", ") })}
    </label>
  );
}
