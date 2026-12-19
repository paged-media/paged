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
// Editor ADR 1245 — the data workspace's output scope, at the top of Choose
// records: which query the output reads (a query, or a view of one, data
// ADR 568), and two counts, the records of what it is drawn from and the
// records in the output. The choice is the session's (`setOutput`): the
// Bindings panel's "Records from", the Dataset panel's query, Data Merge,
// Repeat with data and the batch plan all read it.
//
// Data ADR 572: "Use N records" takes the reference to the chosen query's
// records (its revision and the records' keys); preview, the merge, the
// batch plan and the check read those records until they change, and the
// scope says so when they did.

import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { FieldSelect, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { RECORDS as R, SCOPE as M } from "../messages";
import type { RefStatus } from "../result-ref";
import type { DataSourceSession } from "../session";
import { useSessionSnapshot } from "./use-session";

interface Counts {
  /** The query counted. */
  query: string;
  /** The records in the output, and in what the view is drawn from. */
  count: number | null;
  total: number | null;
  error: string | null;
}

export function OutputScope({
  session,
}: {
  session: DataSourceSession;
}): ReactElement {
  const [snapshot] = useSessionSnapshot(session);
  const { t } = useStrings();
  const defs = session.listQueries?.() ?? [];
  const queries = snapshot.queries;
  const chosen =
    snapshot.output && queries.includes(snapshot.output)
      ? snapshot.output
      : (queries[0] ?? null);
  const def = chosen ? defs.find((d) => d.id === chosen) : undefined;
  const sql = def?.sql ?? null;
  const base = def?.view?.base ?? null;
  // A view's base is a query, or a table read whole.
  const baseSql =
    base === null
      ? null
      : (defs.find((d) => d.id === base)?.sql ?? `SELECT * FROM ${base}`);
  const [counts, setCounts] = useState<Counts | null>(null);
  useEffect(() => {
    if (chosen === null || sql === null) return;
    let live = true;
    void (async () => {
      const out = await session.previewQuery(sql, 1);
      const from =
        baseSql === null ? out : await session.previewQuery(baseSql, 1);
      if (!live) return;
      setCounts({
        query: chosen,
        count: out.total,
        total: from.total,
        error: out.diagnostic?.message ?? null,
      });
    })();
    return () => {
      live = false;
    };
    // The snapshot changes when the data does: count again.
  }, [session, chosen, sql, baseSql, snapshot]);

  // The records in use, and whether they still are.
  const used = snapshot.used?.query === chosen ? snapshot.used : null;
  const [status, setStatus] = useState<{
    of: typeof used;
    now: RefStatus;
  } | null>(null);
  useEffect(() => {
    if (!used || !session.refStatus) return;
    let live = true;
    void session.refStatus(used).then((now) => {
      if (live) setStatus({ of: used, now });
    });
    return () => {
      live = false;
    };
  }, [session, used, snapshot]);
  const now = status?.of === used ? (status?.now ?? null) : null;
  async function takeRecords(): Promise<void> {
    await session.refreshData();
    await session.chooseRecords?.(chosen ?? undefined);
  }

  if (chosen === null) {
    return (
      <p style={note} data-data-scope-none>
        {t(M.none)}
      </p>
    );
  }
  const shown = counts?.query === chosen ? counts : null;
  const line =
    shown === null
      ? t(M.counting)
      : shown.error !== null
        ? t(M.uncounted, { error: shown.error })
        : base === null
          ? t(M.all, { count: shown.count ?? 0 })
          : t(M.ofBase, {
              total: shown.total ?? 0,
              base,
              count: shown.count ?? 0,
            });
  return (
    <div style={wrap} data-data-scope>
      <label style={row}>
        <strong title={t(M.titleHint)}>{t(M.title)}</strong>
        <FieldSelect
          data-data-scope-pick
          aria-label={t(M.pick)}
          value={chosen}
          onChange={(e) => session.setOutput?.(e.target.value || null)}
          style={{ maxWidth: "100%" }}
        >
          {queries.map((q) => {
            const of = defs.find((d) => d.id === q)?.view?.base;
            return (
              <option key={q} value={q}>
                {of ? t(M.viewOf, { view: q, base: of }) : q}
              </option>
            );
          })}
        </FieldSelect>
      </label>
      <span
        style={note}
        data-data-scope-counts={
          shown && shown.error === null
            ? `${shown.count ?? ""}/${shown.total ?? ""}`
            : undefined
        }
      >
        {line}
      </span>
      {session.chooseRecords ? (
        <div style={row}>
          <button
            type="button"
            data-data-records-use
            title={t(R.chooseHint)}
            disabled={shown === null || shown.error !== null}
            onClick={() => void takeRecords()}
          >
            {t(R.choose, { count: shown?.count ?? 0 })}
          </button>
        </div>
      ) : null}
      {used ? (
        <p
          style={note}
          data-data-records-in-use={used.revision}
          data-data-records-keys={JSON.stringify(used.keys)}
        >
          {t(R.inUse, {
            count: used.keys.length,
            query: used.query,
            revision: used.revision,
          })}{" "}
          {used.keyFields.length > 0
            ? t(R.keys, {
                fields: used.keyFields.join(", "),
                keys:
                  used.keys.slice(0, 6).join(", ") +
                  (used.keys.length > 6 ? " …" : ""),
              })
            : t(R.positions)}
        </p>
      ) : null}
      {used && now && now.status !== "current" ? (
        <p style={warn} role="alert" data-data-records-stale>
          {now.status === "stale"
            ? t(R.changed, {
                query: used.query,
                was: used.revision,
                now: now.revision,
              })
            : t(R.gone, { query: used.query })}
        </p>
      ) : null}
    </div>
  );
}

const wrap: CSSProperties = {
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
const note: CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: "var(--pg-muted-fg)",
};
const warn: CSSProperties = {
  ...note,
  color: "var(--status-warn, var(--pg-warning, #b45309))",
};
