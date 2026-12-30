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
// Editor ADR 1245 — the binding inspector, at the top of the data
// workspace's Bind fields: the bindings placed in the selected frames (the
// session's `placements`), each with what it reads (its query and
// expression), its value at the record the navigator shows, its sync state
// and, for a property, what happens when the value is missing. Every edit
// goes through the object model (`host.objects`, the path the Data overview
// panel, scripts and the command line take), one undo step each; a refusal
// is shown with its reason.

import {
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
} from "react";
import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import {
  FieldSelect,
  space,
  status as statusColor,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { BINDINGS as B, INSPECTOR as M } from "../messages";
import { PLUGIN_ID } from "../object-model";
import type { BindingSync, LocaleInfo, SyncStatus } from "../review";
import type { DataSourceSession } from "../session";
import { BindForm } from "./bind-form";
import { BindTargets } from "./bind-targets";
import { FormatEditor } from "./format-editor";
import { useSessionSnapshot } from "./use-session";

/** One binding as the inspector shows it. */
interface Inspected {
  id: string;
  kind: string;
  query: string;
  expr: string;
  missing: string | null;
  status: SyncStatus | null;
  /** The value at the record shown (1-based in the words). */
  record: number;
  display: string | null;
  error: string | null;
  /** The query's fields, for the form's field, rules and map. */
  fields: string[];
  /** A variable binding's format and locale, for the format editor. */
  sync: BindingSync | null;
  locales: LocaleInfo[];
}

const MISSING: Record<string, string> = {
  keepLast: M.missingKeepLast,
  clear: M.missingClear,
  default: M.missingDefault,
  error: M.missingError,
};
const SYNC: Record<SyncStatus, string> = {
  linked: B.syncLinked,
  stale: B.syncStale,
  pinned: B.syncPinned,
  overridden: B.syncOverridden,
  error: B.syncError,
};

const bindingAddress = (id: string) => `plugin:${PLUGIN_ID}/binding/${id}`;

/** The selection as a store: a stable snapshot until the host says it moved. */
export function selectionStore(host: BundleHost) {
  let current: readonly ElementId[] = host.selection.get();
  return {
    subscribe(listener: () => void): () => void {
      const sub = host.selection.onDidChange((ids) => {
        current = ids;
        listener();
      });
      current = host.selection.get();
      return () => sub.dispose();
    },
    read: () => current,
  };
}

async function inspect(
  host: BundleHost,
  session: DataSourceSession,
  id: string,
  record: (query: string) => number,
): Promise<Inspected> {
  const read = async (path: string): Promise<unknown> => {
    const v = await host.objects.get(bindingAddress(id) as never, path);
    return v.kind === "value" ? v.value : null;
  };
  const [kind, query, expr, missing, status] = await Promise.all(
    ["kind", "query", "expr", "missing", "status"].map(read),
  );
  const q = typeof query === "string" ? query : "";
  const e = typeof expr === "string" ? expr : "";
  const at = record(q);
  const fields =
    q && kind !== "rule"
      ? (await session.queryMappings(q).catch(() => [])).map((c) => c.column)
      : [];
  const variable = kind === "variable";
  const [sync, locales] = variable
    ? await Promise.all([
        session
          .bindingSync()
          .then((all) => all.find((x) => x.id === id) ?? null)
          .catch(() => null),
        session.locales().catch(() => [] as LocaleInfo[]),
      ])
    : [null, [] as LocaleInfo[]];
  let display: string | null = null;
  let error: string | null = null;
  if (q && e) {
    const v = await session.evaluateAt(q, e, at);
    if (v.error) error = v.error;
    else display = v.display;
  }
  return {
    id,
    kind: typeof kind === "string" ? kind : "",
    query: q,
    expr: e,
    missing:
      kind === "property" && typeof missing === "string" ? missing : null,
    status: (typeof status === "string" ? status : null) as SyncStatus | null,
    record: at + 1,
    display,
    error,
    fields,
    sync,
    locales,
  };
}

export function BindingInspector({
  host,
  session,
}: {
  host: BundleHost;
  session: DataSourceSession;
}): ReactElement {
  const [snapshot] = useSessionSnapshot(session);
  const { t } = useStrings();
  const [store] = useState(() => selectionStore(host));
  const selection = useSyncExternalStore(store.subscribe, store.read);
  const addresses = selection
    .filter((e) => typeof e.id === "string")
    .map((e) => `${e.kind}:${e.id as string}`);
  const key = addresses.join(" ");
  const [found, setFound] = useState<{
    key: string;
    rows: Inspected[];
  } | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => {
    if (key === "") return;
    const wanted = key.split(" ");
    let live = true;
    void (async () => {
      const placed = (await session.placements?.()) ?? [];
      const ids = [
        ...new Set(
          placed
            .filter((p) => wanted.includes(p.address))
            .map((p) => p.binding),
        ),
      ];
      const preview = session.getState().preview ?? {};
      const rows = await Promise.all(
        ids.map((id) => inspect(host, session, id, (q) => preview[q] ?? 0)),
      );
      if (live) setFound({ key, rows });
    })();
    return () => {
      live = false;
    };
    // The snapshot changes when a binding or the record shown does.
  }, [host, session, key, snapshot]);

  async function write(id: string, path: string, value: unknown) {
    const r = await host.objects.set(bindingAddress(id) as never, path, value);
    setRefusal(r.applied ? null : (r.reason ?? t(M.refused)));
  }

  const rows = found?.key === key ? found.rows : null;
  return (
    <section className="pg-fields" data-data-inspector aria-label={t(M.title)}>
      <strong title={t(M.titleHint)}>{t(M.title)}</strong>
      {key === "" ? (
        <p className="pg-panel-note" data-data-inspector-empty>
          {t(M.noSelection)}
        </p>
      ) : rows === null ? (
        <p className="pg-panel-note">{t(M.reading)}</p>
      ) : rows.length === 0 ? (
        <p className="pg-panel-note" data-data-inspector-unbound>
          {t(M.nothingBound)}
        </p>
      ) : (
        rows.map((b) => {
          return (
            <div key={b.id} style={card} data-data-inspected={b.id}>
              <div className="pg-row">
                <code>{b.id}</code>
                <span className="pg-panel-note">
                  {b.kind} · {t(M.from, { query: b.query })}
                </span>
                {b.status && (
                  <span
                    className="pg-panel-note"
                    data-data-inspected-status={b.status}
                  >
                    {t(SYNC[b.status])}
                  </span>
                )}
              </div>
              <BindForm
                key={b.expr}
                expr={b.expr}
                fields={b.fields}
                expressionOnly={b.kind === "rule"}
                onApply={(expr) => void write(b.id, "expr", expr)}
              />
              <span className="pg-panel-note" data-data-inspected-value>
                {b.error !== null
                  ? t(M.valueError, { n: b.record, error: b.error })
                  : b.display !== null
                    ? t(M.value, { n: b.record, value: b.display })
                    : null}
              </span>
              {b.sync && (
                <FormatEditor
                  key={JSON.stringify(b.sync.format) + (b.sync.locale ?? "")}
                  host={host}
                  session={session}
                  sync={b.sync}
                  locales={b.locales}
                  sessionLocale={session.getLocale()}
                />
              )}
              {b.missing !== null && (
                <label className="pg-field">
                  <span className="pg-field-name">{t(M.missing)}</span>
                  <FieldSelect
                    data-data-inspected-missing
                    value={b.missing}
                    onChange={(e) =>
                      void write(b.id, "missing", e.target.value)
                    }
                  >
                    {Object.entries(MISSING).map(([v, label]) => (
                      <option key={v} value={v}>
                        {t(label)}
                      </option>
                    ))}
                  </FieldSelect>
                </label>
              )}
              <div className="pg-row">
                {b.status === "pinned" ? (
                  <button
                    type="button"
                    onClick={() => void session.unpin(b.id)}
                  >
                    {t(B.unpin)}
                  </button>
                ) : b.kind !== "rule" && b.status !== "overridden" ? (
                  <button type="button" onClick={() => void session.pin(b.id)}>
                    {t(B.pin)}
                  </button>
                ) : null}
                {(b.status === "pinned" || b.status === "overridden") && (
                  <button
                    type="button"
                    onClick={() => void session.acceptSource(b.id)}
                  >
                    {t(B.accept)}
                  </button>
                )}
                <button
                  type="button"
                  data-data-inspected-remove
                  onClick={() =>
                    void host.objects
                      .batch([
                        {
                          op: "delete",
                          address: bindingAddress(b.id) as never,
                        },
                      ])
                      .then((r) =>
                        setRefusal(
                          r.applied ? null : (r.reason ?? t(M.refused)),
                        ),
                      )
                  }
                >
                  {t(M.remove)}
                </button>
              </div>
            </div>
          );
        })
      )}
      {addresses.length === 1 && (
        <BindTargets host={host} session={session} address={addresses[0]!} />
      )}
      {refusal && (
        <p
          style={{ ...note, color: statusColor.error }}
          data-data-inspector-refusal
        >
          {refusal}
        </p>
      )}
    </section>
  );
}

const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[1],
  padding: space[2],
  border: "1px solid var(--pg-border, #d0d5dd)",
  borderRadius: 6,
};
const note: CSSProperties = {
  margin: 0,
  fontSize: "var(--dock-text-2, 13px)",
  color: "var(--pg-muted-fg)",
};
