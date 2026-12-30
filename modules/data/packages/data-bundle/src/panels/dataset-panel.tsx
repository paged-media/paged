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

// The Dataset panel — surfaces the three dataset-level capabilities over a
// selected query: a preview of its first rows, the §7 governed catalog (documented columns + governance
// drift), the §10 batch plan (per-record / per-group / one-catalog generation
// units), and the §7.1 data-provider publish (registered with the host's
// shared registry, D-09, when the host injects one). Honest about the gates: no
// sidecar file read yet (data.governed.extract) and no native batch execution
// (napi-rs) — the ENGINE sides are done; these are the seams.

import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { documentStays } from "@paged-media/helpers";
import type { BundleHost, PanelProps } from "@paged-media/plugin-api";

import type { LocaleInfo } from "../review";
import { DiagnosticsList } from "./diagnostics";
import { useSessionSnapshot } from "./use-session";

import type {
  BatchMode,
  BatchPlan,
  BatchRun,
  DataSourceSession,
  GovernedCatalog,
  QueryPreview,
  VariableSummary,
} from "../session";
import {
  color,
  FieldSelect,
  FieldTextarea,
  font,
  Refusal,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import { DATASET as M } from "../messages";
import type { WorkflowStepId } from "../workflow";

const note: CSSProperties = {
  color: color.mutedFg,
  fontSize: "var(--dock-text-2, 13px)",
  lineHeight: 1.5,
};

/** Values/ids stay mono; prose is the host's sans. */
const mono: CSSProperties = {
  fontFamily: font.mono,
};

/** How many rows "Preview rows" shows. */
const PREVIEW_ROWS = 20;

type ModeKind = "perRecord" | "perGroup" | "oneCatalog";

/** The batch mode a kind asks for. A record is named by the query's key
 *  when it declares one field (engine ADR 1381); otherwise each output is
 *  its record's number. */
function batchModeOf(
  kind: ModeKind,
  group: string,
  key: readonly string[],
): BatchMode {
  return kind === "perGroup"
    ? { mode: "perGroup", by: [group] }
    : kind === "perRecord"
      ? { mode: "perRecord", ...(key.length === 1 ? { key: key[0] } : {}) }
      : { mode: "oneCatalog" };
}

/** The first rows of `query`'s SQL, when the session lists it. */
async function previewOf(
  session: DataSourceSession,
  query: string,
): Promise<QueryPreview | null> {
  const sql = session.listQueries?.()?.find((q) => q.id === query)?.sql;
  return sql ? ((await session.previewQuery(sql, PREVIEW_ROWS)) ?? null) : null;
}

/** What a published provider's note says: shared with the host's data
 *  providers (D-09), or ready for a host that has none. */
const providerNoteOf = (registered: boolean) =>
  registered ? M.providerShared : M.providerReady;

/** A part of the data workspace (editor ADR 1245): it passes the step it
 *  shows and where the part's own buttons go. */
export interface DatasetPanelProps extends Partial<PanelProps> {
  /** Show only this step's parts: the rows (Choose records), the variables
   *  and data sets (Preview variants), the batch plan (Publish). */
  step?: WorkflowStepId;
  go?(step: WorkflowStepId): void;
}

export function makeDatasetPanel(
  host: BundleHost,
  session: DataSourceSession,
): (props: DatasetPanelProps) => ReactElement | null {
  // A declaration, so the React Compiler sees the component (it cannot
  // see `return function DatasetPanel()`, editor ADR 229).
  function DatasetPanel({ step, go }: DatasetPanelProps): ReactElement | null {
    const [snapshot, refreshSnapshot] = useSessionSnapshot(session);
    const { t } = useStrings();
    const [query, setQuery] = useState<string>("");
    const [catalog, setCatalog] = useState<GovernedCatalog | null>(null);
    const [rows, setRows] = useState<QueryPreview | null>(null);
    const [plan, setPlan] = useState<BatchPlan | null>(null);
    const [planMode, setPlanMode] = useState<BatchMode | null>(null);
    const [runs, setRuns] = useState<BatchRun[] | null>(null);
    // The field a per-group batch groups by: the user's choice, never a
    // column taken for one (PM-0023).
    const [groupBy, setGroupBy] = useState<string>("");
    const [providerNote, setProviderNote] = useState<string>("");
    const [error, setErrorText] = useState<string>("");
    // An exception's own words: behind Details, never in the sentence.
    const [errorDetails, setErrorDetails] = useState<string | null>(null);
    const setError = (text: string, raw?: unknown) => {
      setErrorText(text);
      setErrorDetails(
        raw === undefined
          ? null
          : raw instanceof Error
            ? raw.message
            : String(raw),
      );
    };
    const [locale, setLocaleState] = useState<string>(session.getLocale());
    // §9.1: every locale the engine's table knows, with its own samples.
    const [localeList, setLocaleList] = useState<LocaleInfo[]>([]);
    useEffect(() => {
      let live = true;
      void session.locales().then((l) => {
        if (live && l) setLocaleList(l);
      });
      return () => {
        live = false;
      };
    }, []);
    // §9.9 — the Variables / data sets palette.
    const [variables, setVariables] = useState<VariableSummary[]>([]);
    const [dataSets, setDataSets] = useState<string[]>([]);
    const [activeSet, setActiveSet] = useState<string>("");
    const [setName, setSetName] = useState<string>(t(M.defaultSetName));
    const [skips, setSkips] = useState<Record<string, string>>({});
    const [exportedXml, setExportedXml] = useState<string>("");

    const queries = snapshot.queries;
    // The output's query where one was chosen (editor ADR 1245).
    const output =
      snapshot.output && queries.includes(snapshot.output)
        ? snapshot.output
        : null;
    const selected = output ?? (query || queries[0] || "");
    // The fields a batch can group by: the output's columns, read when
    // Publish is shown, else the catalog's or the preview's.
    const [described, setDescribed] = useState<{
      query: string;
      names: string[];
    } | null>(null);
    useEffect(() => {
      if (step !== "publish" || selected === "") return;
      let live = true;
      void session.describeSource(selected).then((columns) => {
        if (live && columns.length > 0)
          setDescribed({ query: selected, names: columns.map((c) => c.name) });
      });
      return () => {
        live = false;
      };
    }, [step, selected]);
    const groupFields = (
      (described?.query === selected ? described.names : null) ??
      catalog?.columns.map((c) => c.name) ??
      rows?.columns.map((c) => c.name) ??
      []
    ).filter((f) => f !== "");
    // A field the output does not have is no choice.
    const group = groupFields.includes(groupBy) ? groupBy : "";

    async function showCatalog(): Promise<void> {
      setError("");
      try {
        await session.refreshData();
        // No sidecar file loaded yet (data.governed.extract reads it from the
        // source's metadata_sidecar); enrich with an empty sidecar → the live
        // schema, columns undocumented until a sidecar lands.
        const cat = await session.governedCatalog(selected, { columns: [] });
        setCatalog(cat);
        setRows(await previewOf(session, selected));
        refreshSnapshot();
      } catch (e) {
        setError(t(M.catalogFailed), e);
        setCatalog(null);
        setRows(null);
      }
    }

    async function showPlan(kind: ModeKind): Promise<void> {
      setError("");
      try {
        const mode = batchModeOf(kind, group, session.queryKey(selected));
        setPlan(await session.planBatch(selected, mode));
        setPlanMode(mode);
        setRuns(null);
      } catch (e) {
        setError(t(M.planFailed), e);
        setPlan(null);
        setPlanMode(null);
      }
    }

    // §10 batch RUN — the in-app executor over the current plan, over the live
    // chain the placed record flow fills (the session reads it); a flow not
    // placed yet is refused with the reason. Documents materialize through the
    // automation lane, as the readout says.
    async function runBatch(): Promise<void> {
      if (!planMode) return;
      const rf = session.listBindings().find((b) => b.kind === "recordFlow");
      if (!rf) {
        setError(t(M.noFlowBinding));
        return;
      }
      setError("");
      try {
        const out = await session.runRecordFlowBatch(rf.id, planMode);
        setRuns(out);
      } catch (e) {
        setError(t(M.runFailed), e);
        setRuns(null);
      }
    }

    async function publish(): Promise<void> {
      setError("");
      try {
        const pub = await session.publishProvider(
          selected,
          `${selected}-dataset`,
          "dataset",
        );
        // Registered with the host's data-provider registry (D-09) when the
        // host injects one; only a host without it gets the "can't share" note.
        setProviderNote(
          t(providerNoteOf(session.isProviderRegistered(pub.id)), {
            id: pub.id,
            revision: pub.revision,
          }),
        );
      } catch (e) {
        setError(t(M.publishFailed), e);
        setProviderNote("");
      }
    }

    // ── §9.9 — Variables / data sets ─────────────────────────────────────────

    async function refreshPalette(): Promise<void> {
      setVariables(await session.variables());
      setDataSets(await session.listDataSets());
      refreshSnapshot();
    }

    async function capture(): Promise<void> {
      setError("");
      await session.captureDataSet(setName || "Data Set", 0);
      await refreshPalette();
    }

    async function captureAll(): Promise<void> {
      setError("");
      // One data set PER RECORD — the join a drawing plugin cannot make: an
      // Illustrator author builds these by hand, one artboard state at a time.
      await session.refreshData();
      await session.captureEveryRecord(selected, {
        nameColumn: catalog?.columns[0]?.name,
      });
      await refreshPalette();
    }

    async function switchTo(name: string): Promise<void> {
      setError("");
      setActiveSet(name);
      const result = await session.applyDataSet(name);
      setSkips(result.skipped);
      refreshSnapshot();
    }

    async function exportLibrary(): Promise<void> {
      setError("");
      setExportedXml("");
      const xml = await session.exportVariableLibrary();
      if (!xml) {
        setError(t(M.nothingToExport));
        return;
      }
      // Write the file through the host's own save door when it has one
      // (K-10, `shell.saveFile@1`); without it show the XML for the user to
      // copy, rather than reaching for a DOM download the bundle realm may
      // not have — or pretending nothing happened.
      if (host.supports("shell.saveFile@1")) {
        await host.shell.saveFile({
          suggestedName: "variables.xml",
          bytes: new TextEncoder().encode(xml),
          mimeType: "application/xml",
        });
        return;
      }
      setExportedXml(xml);
    }

    async function importLibrary(): Promise<void> {
      setError("");
      if (!host.supports("shell.pickFile@1")) {
        // Technical detail: the missing door is shell.pickFile@1.
        setError(t(M.noPicker));
        return;
      }
      // The library is for the document it was picked in.
      const stays = documentStays(host);
      const picked = await host.shell.pickFile({ accept: [".xml"] });
      const file = picked[0];
      if (!file || !stays()) return;
      const xml = new TextDecoder().decode(file.bytes);
      await session.importVariableLibrary(xml);
      await refreshPalette();
    }

    const flowBinding = (session.listBindings?.() ?? []).find(
      (b) => b.kind === "recordFlow",
    );
    const documented = catalog?.columns.filter((c) => c.documented).length ?? 0;
    const drift = catalog?.diagnostics.length ?? 0;
    const shows = (...steps: WorkflowStepId[]): boolean =>
      step === undefined || steps.includes(step);
    if (!shows("records", "preview", "publish")) return null;

    return (
      <div className="pg-fields">
        {/* §9.1 localization — the session formatting locale. */}
        {shows("records") && (
          <label className="pg-row">
            {t(M.locale)}{" "}
            <FieldSelect
              value={locale}
              onChange={(e) => {
                const next = e.target.value;
                session.setLocale(next);
                setLocaleState(next);
              }}
            >
              {localeList.length === 0 ? (
                <>
                  <option value="en">en — $1,234.50 · YYYY-MM-DD</option>
                  <option value="de">de — 1.234,56 € · DD.MM.YYYY</option>
                </>
              ) : (
                localeList.map((l) => (
                  <option key={l.tag} value={l.tag}>
                    {l.tag} — {l.name}: {l.currency} · {l.date}
                  </option>
                ))
              )}
            </FieldSelect>
          </label>
        )}

        {queries.length === 0 && !shows("records") ? null : queries.length ===
          0 ? (
          <div className="pg-row" data-data-dataset-empty>
            <p style={{ ...note, margin: 0, flexBasis: "100%" }}>
              {snapshot.sources.length === 0
                ? t(M.noQueriesNoSources)
                : t(M.noQueries)}
            </p>
            {snapshot.sources.length === 0 ? (
              <button
                type="button"
                data-data-dataset-open-sources
                onClick={() => go?.("connect")}
              >
                {t(M.openSources)}
              </button>
            ) : (
              <button
                type="button"
                data-data-dataset-open-query
                onClick={() => go?.("records")}
              >
                {t(M.openQuery)}
              </button>
            )}
          </div>
        ) : (
          <>
            {shows("records", "preview", "publish") && (
              <label className="pg-row">
                {t(M.query)}{" "}
                <FieldSelect
                  value={selected}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    session.setOutput?.(e.target.value);
                    setRows(null);
                    setCatalog(null);
                  }}
                >
                  {queries.map((q) => (
                    <option key={q} value={q}>
                      {q}
                    </option>
                  ))}
                </FieldSelect>
              </label>
            )}

            {shows("records") && (
              <>
                {/* Catalog = the §7 governed catalog; provider = the §7.1
                data-provider publish. */}
                <div className="pg-row">
                  <button
                    type="button"
                    data-data-dataset-preview
                    title={t(M.previewTitle)}
                    onClick={() => void showCatalog()}
                  >
                    {t(M.previewRows)}
                  </button>
                  <button type="button" onClick={() => void publish()}>
                    {t(M.publishProvider)}
                  </button>
                </div>

                {catalog && (
                  <div className="pg-panel-note">
                    {t(M.catalogColumns, {
                      count: catalog.columns.length,
                      documented,
                    })}
                    {drift > 0 ? t(M.schemaNotes, { count: drift }) : ""}
                  </div>
                )}
                {rows && rows.diagnostic && (
                  <div
                    style={{ color: "var(--status-error)" }}
                    data-data-dataset-rows-error
                  >
                    {rows.diagnostic.message}
                  </div>
                )}
                {rows && !rows.diagnostic && (
                  <div data-data-dataset-rows={rows.rows.length}>
                    <div style={{ overflowX: "auto", maxWidth: "100%" }}>
                      <table
                        style={{
                          borderCollapse: "collapse",
                          fontSize: "var(--dock-text-2, 13px)",
                        }}
                      >
                        <thead>
                          <tr>
                            {rows.columns.map((c) => (
                              <th
                                key={c.name}
                                title={c.type}
                                style={{
                                  textAlign: "left",
                                  padding: "2px 6px",
                                  borderBottom: "1px solid var(--pg-border)",
                                }}
                              >
                                {c.name}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.rows.map((r, i) => (
                            <tr key={i}>
                              {r.map((v, j) => (
                                <td
                                  key={j}
                                  style={{
                                    ...mono,
                                    padding: "2px 6px",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {v ?? ""}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <span className="pg-panel-note">
                      {rows.rows.length === 0
                        ? t(M.noRows)
                        : rows.total !== null
                          ? t(M.firstRowsOf, {
                              shown: rows.rows.length,
                              total: rows.total,
                            })
                          : t(M.firstRows, { shown: rows.rows.length })}
                    </span>
                  </div>
                )}
              </>
            )}

            {shows("publish") && (
              <>
                {/* The §10 batch plan (per-record / per-group / one-catalog
                generation units). */}
                <div className="pg-row">
                  {t(M.splitOutput)}
                  <button
                    type="button"
                    onClick={() => void showPlan("perRecord")}
                  >
                    {t(M.perRecord)}
                  </button>
                  <button
                    type="button"
                    data-data-batch-per-group=""
                    disabled={group === ""}
                    title={group === "" ? t(M.chooseGroup) : undefined}
                    onClick={() => void showPlan("perGroup")}
                  >
                    {t(M.perGroup)}
                  </button>
                  <FieldSelect
                    aria-label={t(M.groupBy)}
                    data-data-batch-group=""
                    value={group}
                    onChange={(e) => setGroupBy(e.target.value)}
                  >
                    <option value="">{t(M.groupBy)}</option>
                    {groupFields.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </FieldSelect>
                  <button
                    type="button"
                    onClick={() => void showPlan("oneCatalog")}
                  >
                    {t(M.oneCatalog)}
                  </button>
                </div>
                {plan && (
                  <div>
                    {t(M.planSummary, {
                      units: plan.units.length,
                      records: plan.totalRecords,
                    })}
                    <span className="pg-panel-note">
                      {" "}
                      —{" "}
                      {plan.units
                        .slice(0, 4)
                        .map((u) => u.label)
                        .join(", ")}
                    </span>
                    <div style={{ marginTop: 4 }}>
                      {/* The §10 in-app batch executor: real pagination over the
                      placed flow's live chain. It writes no pages in this
                      editor, so it is labelled as the plan it is. */}
                      <button
                        type="button"
                        data-data-batch-run
                        disabled={!flowBinding}
                        title={
                          flowBinding
                            ? t(M.planBatchTitle)
                            : t(M.planBatchNeedsFlow)
                        }
                        onClick={() => void runBatch()}
                      >
                        {t(M.planBatch)}
                      </button>
                    </div>
                  </div>
                )}
                {runs && (
                  <div data-data-batch-runs={runs.length}>
                    {t(M.planned, { count: runs.length })}
                    <ul style={{ margin: "4px 0", paddingLeft: 16 }}>
                      {runs.slice(0, 6).map((r, i) => {
                        const flow = r.flow as {
                          frames?: unknown[];
                          total?: number;
                        };
                        return (
                          <li key={i}>
                            {r.label}
                            <span className="pg-panel-note">
                              {t(M.runDetail, {
                                frames: flow.frames?.length ?? "?",
                                records: flow.total ?? "?",
                              })}
                            </span>
                          </li>
                        );
                      })}
                      {runs.length > 6 && (
                        <li className="pg-panel-note">
                          {t(M.more, { count: runs.length - 6 })}
                        </li>
                      )}
                    </ul>
                    {/* Real pagination over the placed flow's live chain; output
                    documents materialize through the automation lane, not in
                    this editor. */}
                    <span className="pg-panel-note">{t(M.outputNote)}</span>
                  </div>
                )}
              </>
            )}

            {shows("preview") && (
              <>
                {/* §9.9 — Variables / data sets (the Illustrator palette, over
                paged.data's own bindings). A variable IS a binding: the binding
                id is the name and the binding kind is the trait. */}
                <div data-data-variables>
                  <div className="pg-row">
                    {t(M.variables)}
                    <button type="button" onClick={() => void refreshPalette()}>
                      {t(M.refreshPalette)}
                    </button>
                    <button type="button" onClick={() => void importLibrary()}>
                      {t(M.importLibrary)}
                    </button>
                    <button type="button" onClick={() => void exportLibrary()}>
                      {t(M.exportLibrary)}
                    </button>
                  </div>
                  {variables.length === 0 ? (
                    <p className="pg-panel-note">{t(M.noVariables)}</p>
                  ) : (
                    <ul style={{ margin: "4px 0", paddingLeft: 16 }}>
                      {variables.map((v) => (
                        <li key={v.name} style={v.bound ? undefined : note}>
                          <span style={mono}>{v.name}</span>{" "}
                          <span className="pg-panel-note">· {v.trait}</span>
                          {!v.bound && (
                            <span className="pg-panel-note">
                              {" "}
                              ·{" "}
                              {/* Technical detail (kept for developers): graph
                              data is carried through the library verbatim but
                              never applied — the apply lane is RFI D-15. */}
                              {v.trait === "graphdata"
                                ? t(M.graphData)
                                : t(M.notBound)}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="pg-row">
                    <input
                      value={setName}
                      onChange={(e) => setSetName(e.target.value)}
                      aria-label={t(M.setNameLabel)}
                      size={14}
                    />
                    <button type="button" onClick={() => void capture()}>
                      {t(M.captureCurrent)}
                    </button>
                    <button type="button" onClick={() => void captureAll()}>
                      {t(M.captureEvery)}
                    </button>
                  </div>

                  {dataSets.length > 0 && (
                    <div className="pg-row">
                      {t(M.dataSet)}{" "}
                      <FieldSelect
                        value={activeSet}
                        onChange={(e) => void switchTo(e.target.value)}
                      >
                        <option value="">{t(M.pickDataSet)}</option>
                        {dataSets.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </FieldSelect>
                      <span className="pg-panel-note">
                        {t(M.setsNote, { count: dataSets.length })}
                      </span>
                    </div>
                  )}
                  {exportedXml && (
                    <div>
                      {/* Technical detail (kept for developers): the missing door
                      is shell.saveFile — K-10, built upstream in plugin-sdk
                      main but not in any published contract yet. */}
                      <span className="pg-panel-note">{t(M.cannotSave)}</span>
                      <FieldTextarea
                        readOnly
                        value={exportedXml}
                        rows={8}
                        className="pg-input font-mono"
                        style={{ width: "100%" }}
                        data-data-variable-library
                      />
                    </div>
                  )}
                  {Object.keys(skips).length > 0 && (
                    <ul
                      style={{ ...note, margin: "4px 0", paddingLeft: 16 }}
                      data-data-set-skips
                    >
                      {Object.entries(skips).map(([name, why]) => (
                        <li key={name}>
                          {t(M.skipped, { name, reason: why })}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}

            {shows("records") && providerNote && (
              <div className="pg-panel-note">{providerNote}</div>
            )}
            {snapshot.message && (
              <div
                data-data-dataset-status={snapshot.status}
                style={
                  snapshot.status === "error"
                    ? { color: "var(--status-error)" }
                    : note
                }
              >
                {snapshot.message}
              </div>
            )}
            {error && (
              <div data-status="error">
                <Refusal
                  text={error}
                  details={errorDetails}
                  onDismiss={() => setError("")}
                />
              </div>
            )}
          </>
        )}

        {shows("preview") && (
          <DiagnosticsList
            diagnostics={snapshot.diagnostics}
            sources={["variables"]}
            onClear={() => {
              session.clearDiagnostics();
              refreshSnapshot();
            }}
          />
        )}

        {/* Developer knowledge (was user-facing copy) — the honest gates:
            the metadata sidecar is read from the source's metadata_sidecar
            by the broader data.governed.extract path (file/URL/DB); provider
            registration rides host.dataProviders (D-09) when the host injects
            it; native server/CI batch awaits the napi-rs binding. The engine
            sides are done. */}
        {shows("publish") && (
          <p className="pg-panel-note">{t(M.serverBatch)}</p>
        )}
      </div>
    );
  }
  return DatasetPanel;
}
