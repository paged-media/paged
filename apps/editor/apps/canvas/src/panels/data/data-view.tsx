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

// Data ADR 568: the grid's filter and sort saved as a view, a query of its
// own that the engine compiles from them (the data door's `saveView`). A
// table, a flow or a production run over the view reads the records the grid
// showed, in its order; on a view's tab the grid says what it is a view of.

import { useState, type CSSProperties } from "react";

import type { DataService, DataTableInfo } from "@paged-media/plugin-api";
import { color, font, radius, status } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import type { FilterRow, SortKey } from "./data-grid-model";

const M = defineMessages("app.dataPanel.view", {
  save: "Save as view…",
  saveHint:
    "Keep this filter and sort as a query of its own: a table or a flow over it shows these records in this order",
  name: "View name",
  confirm: "Save view",
  cancel: "Cancel",
  failed: "Not saved: {reason}",
  of: "a view of {base}",
  openBase: "Open {base}",
});

const small: CSSProperties = { font: `11px ${font.sans}`, color: color.fg };
const control: CSSProperties = {
  ...small,
  height: 22,
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  background: color.bg,
  padding: "0 4px",
};
const button: CSSProperties = {
  ...small,
  height: 22,
  border: `1px solid ${color.border}`,
  borderRadius: radius.sm,
  background: color.bg,
  padding: "0 8px",
  cursor: "pointer",
};

/** Whether the service saves views. */
function savesViews(
  service: DataService,
): service is DataService & Required<Pick<DataService, "saveView">> {
  return typeof service.saveView === "function";
}

/** "Save as view…": shown while the grid filters or sorts a table. */
export function SaveView({
  service,
  table,
  filters,
  match,
  sort,
  picked = [],
  onSaved,
}: {
  service: DataService;
  table: DataTableInfo;
  filters: readonly FilterRow[];
  match: "all" | "any";
  sort: readonly SortKey[];
  /** The records selected in the grid, by key: the view keeps only them. */
  picked?: readonly Record<string, string | number | boolean>[];
  onSaved: (name: string) => void;
}) {
  const { t } = useStrings();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const filter = filters.filter((f) => f.field !== "");
  if (
    !savesViews(service) ||
    (filter.length === 0 && sort.length === 0 && picked.length === 0)
  )
    return null;
  if (name === null)
    return (
      <button
        type="button"
        style={button}
        data-data-view-save=""
        title={t(M.saveHint)}
        onClick={() => {
          setError(null);
          setName(`${table.name} view`);
        }}
      >
        {t(M.save)}
      </button>
    );
  const save = () => {
    void service
      .saveView(name.trim(), {
        base: table.name,
        ...(filter.length > 0 ? { filter, match } : {}),
        ...(sort.length > 0 ? { sort } : {}),
        ...(picked.length > 0 ? { keys: picked } : {}),
      })
      .then(
        () => {
          setName(null);
          onSaved(name.trim());
        },
        (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
      );
  };
  return (
    <span
      data-data-view-name=""
      style={{ display: "inline-flex", gap: 4, alignItems: "center" }}
    >
      <input
        aria-label={t(M.name)}
        style={control}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") setName(null);
        }}
      />
      <button
        type="button"
        style={button}
        data-data-view-confirm=""
        disabled={name.trim() === ""}
        onClick={save}
      >
        {t(M.confirm)}
      </button>
      <button type="button" style={button} onClick={() => setName(null)}>
        {t(M.cancel)}
      </button>
      {error && (
        <span role="alert" style={{ ...small, color: status.error }}>
          {t(M.failed, { reason: error })}
        </span>
      )}
    </span>
  );
}

/** On a view's tab: what it is a view of, a click away. */
export function ViewOf({
  table,
  onOpen,
}: {
  table: DataTableInfo;
  onOpen: (name: string) => void;
}) {
  const { t } = useStrings();
  const base = table.view?.base;
  if (!base) return null;
  return (
    <button
      type="button"
      data-data-view-of={base}
      title={t(M.openBase, { base })}
      style={{
        ...small,
        border: "none",
        background: "none",
        padding: 0,
        color: color.mutedFg,
        textDecoration: "underline",
        cursor: "pointer",
      }}
      onClick={() => onOpen(base)}
    >
      {t(M.of, { base })}
    </button>
  );
}
