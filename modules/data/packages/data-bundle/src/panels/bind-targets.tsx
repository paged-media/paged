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
// Editor ADR 1245 — what of the selected item a binding can reach: its
// properties as the object model describes them (`host.objects.schema`,
// ADR 132), those a binding can set offered to bind (the draft "Bind to
// data…" starts, finished by the Bindings part below), the others listed
// with why not: read only, computed from other properties, or not open to
// data.

import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import type { BundleHost, PropertySchema } from "@paged-media/plugin-api";
import { FieldSelect, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { INSPECTOR as M } from "../messages";
import type { DataSourceSession } from "../session";

/** Whether a binding can set the property, and if not, why. */
export function reachOf(row: PropertySchema): "bindable" | string {
  const access = row.access ?? "readWrite";
  if (row.bindable ?? access === "readWrite") return "bindable";
  if (access === "readOnly") return M.readOnly;
  if (access === "derived") return M.derived;
  return M.notBindable;
}

export function BindTargets({
  host,
  session,
  address,
}: {
  host: BundleHost;
  session: DataSourceSession;
  /** The selected page item (`rectangle:u12`). */
  address: string;
}): ReactElement | null {
  const { t } = useStrings();
  const [rows, setRows] = useState<{
    address: string;
    rows: readonly PropertySchema[];
  } | null>(null);
  const [pick, setPick] = useState("");
  useEffect(() => {
    let live = true;
    void host.objects
      .schema(address as never)
      .catch(() => [] as readonly PropertySchema[])
      .then((found) => {
        if (live) setRows({ address, rows: found });
      });
    return () => {
      live = false;
    };
  }, [host, address]);
  if (rows?.address !== address || rows.rows.length === 0) return null;
  const name = (r: PropertySchema) => r.title ?? r.path;
  const bindable = rows.rows.filter((r) => reachOf(r) === "bindable");
  const closed = rows.rows.filter((r) => reachOf(r) !== "bindable");
  const chosen = bindable.find((r) => r.path === pick) ?? bindable[0];
  return (
    <div style={col} data-data-bind-targets>
      {chosen && (
        <label style={row}>
          {t(M.bindProperty)}
          <FieldSelect
            data-data-bind-target
            value={chosen.path}
            onChange={(e) => setPick(e.target.value)}
          >
            {bindable.map((r) => (
              <option key={r.path} value={r.path}>
                {name(r)}
              </option>
            ))}
          </FieldSelect>
          <button
            type="button"
            data-data-bind-target-start
            onClick={() =>
              session.setPropertyDraft({
                selector: address,
                path: chosen.path,
                schema: JSON.stringify(chosen),
              })
            }
          >
            {t(M.bindStart)}
          </button>
        </label>
      )}
      {closed.length > 0 && (
        <details data-data-bind-unreachable>
          <summary style={note}>
            {t(M.unreachable, { count: closed.length })}
          </summary>
          <ul style={list}>
            {closed.map((r) => (
              <li key={r.path} data-data-bind-unreachable-row={r.path}>
                {name(r)} — {t(reachOf(r))}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const col: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[1],
};
const row: CSSProperties = {
  display: "flex",
  gap: space[2],
  alignItems: "center",
  flexWrap: "wrap",
};
const list: CSSProperties = { margin: 0, paddingLeft: 16, fontSize: 12 };
const note: CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: "var(--pg-muted-fg)",
};
