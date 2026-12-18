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

// The datasets panel (S-15) — the CONSUMER side of the data-provider
// contract. Lists the governed datasets the platform offers in the
// "dataset" category (host.dataProviders.discover) and lets the author
// SOURCE a sheet from one (session.sourceFromDataset → a fresh workbook
// seeded from the provider's resolved snapshot). The sheet never fetches:
// it receives an already-resolved RecordSet the platform hands it (§1.1 —
// paged.data owns the network + the §11 consent; the consumer reads
// cached data). ISOLATION (§2.1): this consumes ONLY host.dataProviders;
// it never learns which plugin backs a dataset, never imports paged.data.
//
// A React expert-leaf factory closing over BundleHost + the session,
// built from host surfaces + React ONLY (no @paged-media/shell). Honest
// empty state when no datasets are discovered (paged.data absent / no
// registry wired). Rows read by a display name derived from the provider id
// (the contract carries no label), never the raw id. Token-layer styling (--pg-*, --space-*, --font-mono,
// --radius-*) mirrors the workbook panel so it reads native in both themes.

import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { onDidChangeOf, useLive } from "@paged-media/react-live";
import { color, font, radius, space, useConfirm } from "@paged-media/panel-kit";
import { useStrings, type Strings } from "@paged-media/strings";

import type { BundleHost, DataTableInfo } from "@paged-media/plugin-api";

import { DATASETS, SNAPSHOT } from "../messages";
import type { WorkbookSession } from "../session";
import { SnapshotCard } from "./snapshot-card";

// ---------------------------------------------------------------- styles

const kicker: CSSProperties = {
  font: `700 10px ${font.sans}`,
  letterSpacing: font.trackingWide,
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
  margin: `${space[3]} 0 ${space[1]}`,
};

const note: CSSProperties = {
  margin: `${space[3]} 0 0`,
  font: `10px/1.5 ${font.sans}`,
  color: "var(--pg-muted-fg)",
};

const row: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: space[2],
  padding: "6px 8px",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  background: "var(--pg-bg)",
};

const nameStyle: CSSProperties = {
  font: `500 12px ${font.sans}`,
  color: "var(--pg-fg)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const metaStyle: CSSProperties = {
  font: `10px ${font.sans}`,
  color: "var(--pg-muted-fg)",
};

const sourceButton: CSSProperties = {
  font: `500 12px ${font.sans}`,
  color: color.primaryFg,
  background: "var(--pg-primary)",
  border: "none",
  borderRadius: radius.md,
  padding: "4px 10px",
  cursor: "pointer",
  flex: "0 0 auto",
};

const snapshotButton: CSSProperties = {
  ...sourceButton,
  color: "var(--pg-fg)",
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
};

const search: CSSProperties = {
  font: `12px ${font.sans}`,
  color: "var(--pg-fg)",
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  padding: "4px 8px",
  marginBottom: space[1],
};

/** A dataset's display name from its provider id: the id is the only name
 *  the data-provider contract carries, so "pricing-dataset" reads
 *  "Pricing" and "q_all" reads "Q all". The id stays in the tooltip. */
export function datasetLabel(id: string): string {
  const words = id
    .replace(/^.*[/:]/, "") // a namespaced id: keep its last segment
    .replace(/[-_.]dataset$/i, "")
    .replace(/[-_.]+/g, " ")
    .trim();
  if (!words) return id;
  return words[0].toUpperCase() + words.slice(1);
}

/** "3 fields: name, price, qty" (the first few field names). */
function fieldSummary(
  { t }: Strings,
  fields: readonly { name: string }[],
): string {
  const n = fields.length;
  if (n === 0) return t(DATASETS.fields, { count: n });
  const names = fields
    .slice(0, 3)
    .map((f) => f.name)
    .join(", ");
  return t(DATASETS.fieldsNamed, {
    count: n,
    names: `${names}${n > 3 ? ", …" : ""}`,
  });
}

// ----------------------------------------------------------------- panel

export function makeDatasetsPanel(
  host: BundleHost,
  session: WorkbookSession,
): () => ReactElement {
  // A declaration, so the React Compiler sees the component (it cannot
  // see `return function DatasetsPanel()`, editor ADR 229).
  function DatasetsPanel(): ReactElement {
    // Re-render on session changes (a sourced sheet, a stale signal) AND
    // when the panel mounts (discover is a synchronous registry read).
    // The session as a render value (react-live, editor ADR 229): a new
    // view after every change, so what is read from it is read again.
    const live = useLive(session, onDidChangeOf);
    const strings = useStrings();
    const { t } = strings;

    // The governed datasets in the "dataset" category — schema + revision,
    // NO rows. [] when no registry is wired (paged.data absent / headless).
    const datasets = session.discoverDatasets();
    const st = live.state();

    const onSource = (id: string, live = true) => {
      host.log.info(`sourcing sheet from dataset "${id}"`);
      void (live
        ? session.sourceFromDataset(id)
        : session.sourceFromDataset(id, { live: false }));
    };
    // Direct Layout 31.03 — one search over the tables and the datasets.
    const [query, setQuery] = useState("");
    const needle = query.trim().toLowerCase();
    const matches = (name: string) =>
      !needle || name.toLowerCase().includes(needle);
    // Using a dataset starts a fresh workbook: with another workbook open
    // that replaces it, so the button asks first (a confirmation beside it).
    const { armed, confirm, dialogFor } = useConfirm();
    const workbookOpen = live.sheets().length > 0;

    // PM-0015 step 7: the document's data tables (`data@1`), to edit here.
    const [tables, setTables] = useState<readonly DataTableInfo[]>([]);
    useEffect(() => {
      let live = true;
      const load = () =>
        void session.dataTables().then((t) => {
          if (live) setTables(t);
        });
      load();
      const sub = host.supports("data@1")
        ? host.data.onDidChange(() => load())
        : null;
      return () => {
        live = false;
        sub?.dispose();
      };
    }, []);
    const editing =
      st.dataSource?.kind === "table" ? st.dataSource.providerId : null;
    const shownTables = tables.filter((tb) => matches(tb.name));
    const shownDatasets = datasets.filter(
      (d) => matches(d.id) || matches(datasetLabel(d.id)),
    );

    return (
      <div
        data-sheet-panel="datasets"
        style={{
          padding: space[3],
          display: "flex",
          flexDirection: "column",
        }}
      >
        <input
          data-datasets-search
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t(DATASETS.search)}
          aria-label={t(DATASETS.search)}
          style={search}
        />
        <div style={kicker}>{t(DATASETS.tablesKicker)}</div>
        {tables.length === 0 ? (
          <p data-data-tables-empty style={{ ...note, marginTop: 0 }}>
            {t(DATASETS.tablesEmpty)}
          </p>
        ) : (
          <div
            style={{ display: "flex", flexDirection: "column", gap: space[2] }}
          >
            {shownTables.map((tb) => (
              <div key={tb.name} data-data-table={tb.name} style={row}>
                <div style={{ minWidth: 0 }}>
                  <div style={nameStyle} title={tb.name}>
                    {tb.name}
                  </div>
                  <div
                    data-data-table-writes={tb.writable ? "source" : "query"}
                    style={metaStyle}
                  >
                    {tb.writable
                      ? t(SNAPSHOT.sourceTable)
                      : t(SNAPSHOT.queryResult, { count: tb.rowCount })}
                    {editing === tb.name && t(DATASETS.editing)}
                  </div>
                </div>
                <button
                  type="button"
                  data-data-table-edit
                  data-armed={armed === `table:${tb.name}` ? "" : undefined}
                  onClick={() => {
                    const go = () => void session.sourceFromDataTable(tb.name);
                    if (workbookOpen && editing !== tb.name)
                      confirm(`table:${tb.name}`, go, {
                        question: t(DATASETS.replaceTitle),
                        action: t(DATASETS.confirmReplace),
                      });
                    else go();
                  }}
                  title={
                    tb.writable ? t(DATASETS.editTitle) : t(DATASETS.viewTitle)
                  }
                  style={sourceButton}
                >
                  {tb.writable ? t(DATASETS.edit) : t(DATASETS.view)}
                </button>
                {dialogFor(`table:${tb.name}`)}
              </div>
            ))}
          </div>
        )}
        {tables.length > 0 && (
          <p data-data-tables-honesty style={note}>
            {t(DATASETS.tablesHonesty)}
          </p>
        )}

        <div style={kicker}>{t(SNAPSHOT.workbookSnapshots)}</div>
        {st.dataSource &&
        st.dataSource.live === false &&
        !st.dataSource.kind ? (
          <SnapshotCard host={host} session={session} state={st} />
        ) : (
          <p data-snapshot-none style={{ ...note, marginTop: 0 }}>
            {t(SNAPSHOT.none)}
          </p>
        )}

        <div style={kicker}>{t(DATASETS.kicker)}</div>

        {datasets.length === 0 ? (
          // Honest empty state — §2.1 graceful absence: paged.data not
          // installed / no shared registry wired ⇒ no governed sources.
          <p data-datasets-empty style={{ ...note, marginTop: 0 }}>
            {t(DATASETS.empty)}
          </p>
        ) : (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: space[2],
            }}
          >
            {shownDatasets.map((d) => {
              const sourced = st.dataSource?.providerId === d.id;
              const stale = sourced && st.dataSource?.stale === true;
              const snapshot = sourced && st.dataSource?.live === false;
              return (
                <div
                  data-dataset-row
                  data-dataset-id={d.id}
                  key={d.id}
                  style={row}
                >
                  <div style={{ minWidth: 0 }}>
                    <div data-dataset-name style={nameStyle} title={d.id}>
                      {datasetLabel(d.id)}
                    </div>
                    <div
                      data-dataset-fields={d.schema.fields.length}
                      style={metaStyle}
                    >
                      {fieldSummary(strings, d.schema.fields)}
                      {sourced &&
                        (stale
                          ? t(DATASETS.updateAvailable)
                          : t(DATASETS.inUse))}
                    </div>
                  </div>
                  {/* A snapshot takes its update through the review
                      above, never by re-sourcing over its local edits. */}
                  {!snapshot && (
                    <button
                      type="button"
                      data-dataset-source
                      data-armed={armed === d.id ? "" : undefined}
                      onClick={() => {
                        if (workbookOpen && !sourced)
                          confirm(d.id, () => onSource(d.id), {
                            question: t(DATASETS.replaceTitle),
                            action: t(DATASETS.confirmReplace),
                          });
                        else onSource(d.id);
                      }}
                      title={
                        stale
                          ? t(DATASETS.updateTitle)
                          : workbookOpen && !sourced
                            ? t(DATASETS.replaceTitle)
                            : t(DATASETS.startTitle)
                      }
                      style={sourceButton}
                    >
                      {stale ? t(DATASETS.update) : t(DATASETS.use)}
                    </button>
                  )}
                  {!sourced && (
                    <button
                      type="button"
                      data-dataset-snapshot
                      data-armed={armed === `snap:${d.id}` ? "" : undefined}
                      title={t(SNAPSHOT.createTitle)}
                      onClick={() => {
                        if (workbookOpen)
                          confirm(`snap:${d.id}`, () => onSource(d.id, false), {
                            question: t(DATASETS.replaceTitle),
                            action: t(DATASETS.confirmReplace),
                          });
                        else onSource(d.id, false);
                      }}
                      style={snapshotButton}
                    >
                      {t(SNAPSHOT.create)}
                    </button>
                  )}
                  {dialogFor(d.id)}
                  {dialogFor(`snap:${d.id}`)}
                </div>
              );
            })}
          </div>
        )}

        {/* S-15 honesty: a dataset-sourced sheet is a COMMITTED snapshot —
            the cell values travel with the document; the sheet never
            fetches (paged.data owns the network). A refresh is an explicit
            re-source, never automatic on open (§1.1 / the consumer RFC). */}
        <p data-datasets-honesty style={note}>
          {t(DATASETS.honesty)}
        </p>
      </div>
    );
  }
  return DatasetsPanel;
}
