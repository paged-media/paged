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

// The Bindings panel — author a binding of any kind over a chosen query (a
// saved query, or all rows of a source), refresh the data, and place the
// result in the document. Until a data source exists it shows one sentence and
// a way to Data sources instead of controls that cannot work. The v43 lanes are live: in-text
// variable FIELDS (D-01), image placement (D-14), and rule application (D-13)
// commit real mutations; the table path uses the native insertTable op (D-02
// retired). The variable CARET position is still coarse (no caret-read door).

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import type {
  BundleHost,
  ElementId,
  PanelProps,
} from "@paged-media/plugin-api";
import type {
  IdmlFit,
  RuleTarget,
  VisibilityTargetKind,
} from "../../../data-host-model/src";

import type {
  BarcodeSymbology,
  ChangeReport,
  ColumnMapping,
  DataSourceSession,
  RecordFlowPreview,
} from "../session";
import type {
  BindingSync,
  ConditionPreview,
  ExprCheck,
  FormatPattern,
  LocaleInfo,
  QueryRowDiff,
  StyleOption,
  SyncStatus,
} from "../review";
import { hasDocumentsDoors } from "../session";
import { DiagnosticsList } from "./diagnostics";
import { PropertyDraftRow } from "./property-draft-row";
import { RepeatSection } from "./repeat-section";
import { TemplateFieldsSection } from "./template-fields-section";
import { useSessionSnapshot } from "./use-session";
import { color, font, space, status } from "@paged-media/panel-kit";
import { t as tActive, useStrings } from "@paged-media/strings";
import { BINDINGS as M, WORKFLOW } from "../messages";
import {
  findOutliers,
  overflowCandidates,
  type FieldValues,
  type Outlier,
} from "../outliers";
import {
  workflowStates,
  type WorkflowFacts,
  type WorkflowStepId,
} from "../workflow";
import { RefreshReview } from "./refresh-review";
import { dataUrl } from "@paged-media/helpers";
import {
  OutlierFinder,
  RecordScrubber,
  WorkflowSteps,
  measureImageRatio,
} from "./data-workflow";

/** The origins the user consented to; none where the door is closed. */
function consentedOrigins(host: BundleHost): readonly string[] {
  try {
    return host.network.consentedOrigins();
  } catch {
    return [];
  }
}

/** The binding kinds the panel defines. */
type BindKind =
  | "variable"
  | "image"
  | "barcode"
  | "table"
  | "visibility"
  | "rule"
  | "recordFlow";

/** `label` and `field` are message keys (../messages). */
const KIND_OPTIONS: { value: BindKind; label: string; field: string }[] = [
  { value: "variable", label: M.kindVariable, field: M.fieldVariable },
  { value: "image", label: M.kindImage, field: M.fieldImage },
  { value: "barcode", label: M.kindBarcode, field: M.fieldBarcode },
  { value: "table", label: M.kindTable, field: M.fieldTable },
  { value: "visibility", label: M.kindVisibility, field: M.fieldVisibility },
  { value: "rule", label: M.kindRule, field: M.fieldRule },
  { value: "recordFlow", label: M.kindRecordFlow, field: M.fieldRecordFlow },
];

/** The rule actions — each applies a document style by name. */
const RULE_ACTIONS: {
  value: "characterStyle" | "paragraphStyle" | "tableStyle";
  label: string;
}[] = [
  { value: "characterStyle", label: M.ruleCharacter },
  { value: "paragraphStyle", label: M.ruleParagraph },
  { value: "tableStyle", label: M.ruleCell },
];

/** The document style collection each rule action picks from. */
const RULE_STYLE_KIND = {
  characterStyle: "character",
  paragraphStyle: "paragraph",
  tableStyle: "cell",
} as const;

/** How the engine's sync statuses read in the panel (ADR 553), as
 *  message keys. */
const SYNC_LABEL: Record<SyncStatus, string> = {
  linked: M.syncLinked,
  stale: M.syncStale,
  pinned: M.syncPinned,
  overridden: M.syncOverridden,
  error: M.syncError,
};
const SYNC_COLOR: Record<SyncStatus, string> = {
  linked: status.ok,
  stale: status.warn,
  pinned: color.mutedFg,
  overridden: status.warn,
  error: status.error,
};

/** The display patterns a variable field can take. */
const FORMAT_KINDS: { value: FormatPattern["kind"]; label: string }[] = [
  { value: "plain", label: M.formatPlain },
  { value: "number", label: M.formatNumber },
  { value: "currency", label: M.formatCurrency },
  { value: "percent", label: M.formatPercent },
  { value: "date", label: M.formatDate },
];

/** A pattern draft as the format editor edits it. */
interface FormatDraft {
  kind: FormatPattern["kind"];
  decimals: string;
  symbol: string;
  date: string;
  locale: string;
}

function draftFrom(b: BindingSync): FormatDraft {
  const p = b.format?.pattern ?? { kind: "plain" };
  return {
    kind: p.kind,
    decimals: "decimals" in p ? String(p.decimals) : "2",
    symbol: p.kind === "currency" ? (p.symbol ?? "") : "",
    date: p.kind === "date" ? (p.pattern ?? "") : "",
    locale: b.locale ?? "",
  };
}

function patternFrom(d: FormatDraft): FormatPattern {
  const decimals = Math.max(
    0,
    Math.min(10, Number.parseInt(d.decimals, 10) || 0),
  );
  switch (d.kind) {
    case "number":
    case "percent":
      return { kind: d.kind, decimals };
    case "currency":
      return d.symbol.trim()
        ? { kind: "currency", decimals, symbol: d.symbol.trim() }
        : { kind: "currency", decimals };
    case "date":
      return d.date.trim()
        ? { kind: "date", pattern: d.date.trim() }
        : { kind: "date" };
    default:
      return { kind: "plain" };
  }
}

const VISIBILITY_KINDS: readonly string[] = [
  "textFrame",
  "rectangle",
  "oval",
  "polygon",
  "graphicLine",
  "group",
] satisfies VisibilityTargetKind[];

const splitList = (v: string): string[] =>
  v
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x !== "");

/** The IDML FittingOnEmptyFrame choices an image binding offers (D-14). */
const FIT_OPTIONS: { value: IdmlFit; label: string }[] = [
  { value: "Proportionally", label: M.fitProportional },
  { value: "FillProportionally", label: M.fitFill },
  { value: "FitContentToFrame", label: M.fitContent },
  { value: "ContentAwareFit", label: M.fitContentAware },
  { value: "", label: M.fitNone },
];

/** The barcode symbologies the panel offers (§9.7). */
const SYMBOLOGY_OPTIONS: { value: BarcodeSymbology; label: string }[] = [
  { value: "ean13", label: M.symbologyEan13 },
  { value: "upca", label: M.symbologyUpca },
  { value: "code128", label: M.symbologyCode128 },
  { value: "qr", label: M.symbologyQr },
];

/** F-46: the checkboxes take the editor's accent, not the OS's. */
const kitCheckbox: CSSProperties = { accentColor: "var(--pg-primary)" };

/** The outlier finder reads at most this many records per field. */
const OUTLIER_CAP = 500;

const wrap: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[3],
  padding: space[3],
  fontSize: "12px",
  color: color.fg,
};

const note: CSSProperties = {
  color: color.mutedFg,
  fontSize: "11px",
  lineHeight: 1.5,
};

/** Values/ids stay mono; prose is the host's sans. */
const mono: CSSProperties = {
  fontFamily: font.mono,
};

/** The panel the empty state sends the user to (activate.ts registers it). */
const SOURCES_PANEL_ID = "media.paged.data.panel.sources";
/** The query panel (Choose records). */
const QUERY_PANEL_ID = "media.paged.data.panel.query";

/** One entry of the "Records from" picker: a saved query, or all rows of a
 *  source (`sql` set: the query is defined when a binding first uses it). */
export interface QueryOption {
  /** Stable across renders: `s:<source>` or `q:<query id>`. */
  value: string;
  label: string;
  query: string;
  sql?: string;
  title: string;
}

const ALL_ROWS = /^\s*SELECT\s+\*\s+FROM\s+"?([A-Za-z0-9_]+)"?\s*;?\s*$/i;

/** What a binding can read: all rows of each source (reusing a query that
 *  already selects them), then every other saved query. */
export function queryOptions(
  sources: readonly string[],
  queries: readonly string[],
  sqlOf: ReadonlyMap<string, string>,
): QueryOption[] {
  const allRowsOf = new Map<string, string>();
  for (const q of queries) {
    const m = ALL_ROWS.exec(sqlOf.get(q) ?? "");
    if (m && sources.includes(m[1]) && !allRowsOf.has(m[1]))
      allRowsOf.set(m[1], q);
  }
  const taken = new Set(queries);
  const out: QueryOption[] = [];
  for (const source of sources) {
    const existing = allRowsOf.get(source);
    if (existing) {
      out.push({
        value: `s:${source}`,
        label: tActive(M.allRowsOf, { source }),
        query: existing,
        title: sqlOf.get(existing) ?? "",
      });
      continue;
    }
    let id = "q_all";
    if (taken.has(id)) id = `q_all_${source.replace(/[^A-Za-z0-9_]+/g, "_")}`;
    taken.add(id);
    const sql = `SELECT * FROM ${source}`;
    out.push({
      value: `s:${source}`,
      label: tActive(M.allRowsOf, { source }),
      query: id,
      sql,
      title: sql,
    });
  }
  const used = new Set(allRowsOf.values());
  for (const q of queries) {
    if (used.has(q)) continue;
    out.push({
      value: `q:${q}`,
      label: tActive(M.queryOption, { query: q }),
      query: q,
      title: sqlOf.get(q) ?? "",
    });
  }
  return out;
}

const row: CSSProperties = {
  display: "flex",
  gap: space[2],
  flexWrap: "wrap",
};

/** The dock passes its PanelProps; the data workspace (editor ADR 1245)
 *  passes the step it shows, where the panel's own step buttons go, and
 *  where to report the facts the steps are read from. */
export interface BindingsPanelProps extends Partial<PanelProps> {
  /** Show only this step's parts (none: every part, the docked panel). */
  step?: WorkflowStepId;
  go?(step: WorkflowStepId): void;
  onFacts?(facts: WorkflowFacts): void;
}

export function makeBindingsPanel(
  host: BundleHost,
  session: DataSourceSession,
): (props: BindingsPanelProps) => ReactElement | null {
  // A declaration, so the React Compiler sees the component (it cannot
  // see `return function BindingsPanel()`, editor ADR 229).
  function BindingsPanel({
    step,
    go,
    onFacts,
  }: BindingsPanelProps): ReactElement | null {
    // `live`: the session read during render, renewed with the snapshot.
    const [snapshot, refresh, live] = useSessionSnapshot(session);
    const { t } = useStrings();
    const [fit, setFit] = useState<IdmlFit>("Proportionally");
    const [symbology, setSymbology] = useState<BarcodeSymbology>("ean13");
    // Binding AUTHORING: kind + query + field drive a real addBinding flow.
    const [bindKind, setBindKind] = useState<BindKind>("variable");
    const [invert, setInvert] = useState(false);
    const [ruleAction, setRuleAction] =
      useState<(typeof RULE_ACTIONS)[number]["value"]>("characterStyle");
    const [ruleStyle, setRuleStyle] = useState("");
    const [groupBy, setGroupBy] = useState("");
    const [flowPreview, setFlowPreview] = useState<{
      id: string;
      preview: RecordFlowPreview;
    } | null>(null);
    const [bindField, setBindField] = useState("");
    const [bindSeq, setBindSeq] = useState(1);
    const [bindMsg, setBindMsg] = useState<string | null>(null);
    // What bindings, the preview, the field mapping and the merge read.
    const [queryPick, setQueryPick] = useState("");
    const [wizardQuery, setWizardQuery] = useState("");
    const [stepMsg, setStepMsg] = useState<string | null>(null);
    // Wave 5 — Data Merge options.
    const [mergeMode, setMergeMode] = useState<"single" | "multiple">("single");
    const [mergeArrange, setMergeArrange] = useState<"rows" | "columns">(
      "rows",
    );
    const [mergeRowSpacing, setMergeRowSpacing] = useState(12);
    const [mergeColSpacing, setMergeColSpacing] = useState(12);
    const [mergeKeep, setMergeKeep] = useState(true);
    const [mergeNewDoc, setMergeNewDoc] = useState(false);
    const [mergeBlank, setMergeBlank] = useState(true);
    const [mergeMsg, setMergeMsg] = useState<string | null>(null);

    const sqlOf = new Map(
      (session.listQueries?.() ?? []).map((q) => [q.id, q.sql]),
    );
    const options = queryOptions(snapshot.sources, snapshot.queries, sqlOf);
    /** The picked "Records from" entry: the output's query where one was
     *  chosen (editor ADR 1245, here or in the workspace's Choose records),
     *  else this panel's pick, else the first. */
    const output = snapshot.output ?? null;
    const picked = (): QueryOption | null =>
      (output !== null
        ? options.find((o) => o.query === output && !o.sql)
        : undefined) ??
      options.find((o) => o.value === queryPick) ??
      options[0] ??
      null;
    /** The picked query's id, defining it first when it is a source's rows. */
    function ensurePicked(): string | null {
      const opt = picked();
      if (!opt) return null;
      if (opt.sql) session.addQuery(opt.query, opt.sql, "recordStream");
      return opt.query;
    }

    /** Merge the chosen query's records through the template on the active
     *  page (every text frame with a <<field>>), InDesign Data Merge style. */
    async function runMerge(): Promise<void> {
      const query = ensurePicked();
      if (!query) {
        setMergeMsg(t(M.importFirst));
        return;
      }
      const r = await session.mergeRecords({
        query,
        recordsPerPage:
          mergeMode === "single"
            ? { mode: "single" }
            : {
                mode: "multiple",
                arrange: mergeArrange,
                rowSpacingPt: mergeRowSpacing,
                columnSpacingPt: mergeColSpacing,
              },
        removeBlankLines: mergeBlank,
        template: mergeKeep ? "keep" : "consume",
        ...(mergeNewDoc ? { destination: "newDocument" as const } : {}),
      });
      if (r.ok) setPublished(true);
      setMergeMsg(
        r.ok
          ? t(M.merged, {
              records: r.records.length,
              pages: r.pages.length,
            }) +
              (r.overset.length
                ? t(M.mergedOverset, { count: r.overset.length })
                : "")
          : t(M.mergeFailed, { reasons: r.diagnostics.join("; ") }),
      );
      refresh();
    }
    // §9 record-preview stepper: walk the picked query's records before a
    // batch run. The count and the position are the session's (a panel shown
    // again keeps its place); the count is there once the query has run.
    const stepQuery = picked()?.query ?? null;
    const recordTotal = stepQuery ? (snapshot.records?.[stepQuery] ?? 0) : 0;
    const previewIndex = stepQuery
      ? Math.min(
          snapshot.preview?.[stepQuery] ?? 0,
          Math.max(0, recordTotal - 1),
        )
      : 0;
    // Data ADR 566 — the outlier finder: the records most likely to break
    // the layout, from the bound fields' values (null: not scanned yet).
    const [outliers, setOutliers] = useState<Outlier[] | null>(null);
    const [scanned, setScanned] = useState<FieldValues[]>([]);
    const [scanning, setScanning] = useState(false);
    const [checking, setChecking] = useState(false);
    const [unchecked, setUnchecked] = useState(false);
    const [picture, setPicture] = useState<{
      record: number;
      url: string;
      overset: number;
    } | null>(null);
    const [published, setPublished] = useState(false);
    const rootRef = useRef<HTMLDivElement | null>(null);
    // §9 field-mapping wizard: the engine's column → binding suggestions.
    const [mappings, setMappings] = useState<ColumnMapping[]>([]);
    const [chosen, setChosen] = useState<Set<string>>(new Set());
    // §8 change report: "what changed since last sync".
    const [changes, setChanges] = useState<ChangeReport | null>(null);
    // §8 row diff since the document was last written from the data.
    const [rowDiff, setRowDiff] = useState<QueryRowDiff[] | null>(null);
    // Sync state per binding (ADR 553) and the per-binding decisions.
    const [syncRows, setSyncRows] = useState<BindingSync[] | null>(null);
    const [locales, setLocales] = useState<LocaleInfo[]>([]);
    const [formatOpen, setFormatOpen] = useState<string | null>(null);
    const [draft, setDraft] = useState<FormatDraft | null>(null);
    const [formatPreview, setFormatPreview] = useState<string | null>(null);
    // The rule editor (D-13): styles to pick from, the condition check, the
    // firing preview, and where in a story the style lands.
    const [ruleStyles, setRuleStyles] = useState<StyleOption[]>([]);
    const [ruleCheck, setRuleCheck] = useState<ExprCheck | null>(null);
    const [rulePreview, setRulePreview] = useState<ConditionPreview | null>(
      null,
    );
    const [ruleScope, setRuleScope] = useState<"story" | "paragraphs">("story");

    /** Re-read every binding's sync state, locale and pattern. */
    async function reloadSync(): Promise<void> {
      const rows = (await session.bindingSync()) ?? null;
      setSyncRows(rows);
      if (locales.length === 0) setLocales((await session.locales()) ?? []);
      refresh();
    }

    /** Run a per-binding decision, then show the states it left. */
    async function decide(run: () => Promise<unknown>): Promise<void> {
      await run();
      await reloadSync();
    }

    /** The document's styles for a rule action (the selfId is what applies). */
    async function loadRuleStyles(
      action: (typeof RULE_ACTIONS)[number]["value"],
    ): Promise<void> {
      const styles =
        (await session.documentStyles(RULE_STYLE_KIND[action])) ?? [];
      setRuleStyles(styles);
      if (styles.length > 0 && !styles.some((st) => st.selfId === ruleStyle)) {
        setRuleStyle(styles[0].selfId);
      }
      refresh();
    }

    /** Check the condition and list which records it fires on. */
    async function previewRule(): Promise<void> {
      const when = bindField.trim();
      const q = ensurePicked();
      if (!q) return;
      const check = (await session.checkExpression(when, q)) ?? null;
      setRuleCheck(check);
      setRulePreview(
        check && check.ok
          ? ((await session.previewCondition(q, when)) ?? null)
          : null,
      );
      refresh();
    }

    /** Open a variable binding's format editor. */
    function openFormat(b: BindingSync): void {
      setFormatOpen(formatOpen === b.id ? null : b.id);
      setDraft(draftFrom(b));
      setFormatPreview(null);
      refresh();
    }

    /** Apply the drafted pattern and locale, then preview the field. */
    async function applyFormat(id: string): Promise<void> {
      if (!draft) return;
      await session.setBindingFormat(id, patternFrom(draft));
      await session.setBindingLocale(
        id,
        draft.locale === "" ? null : draft.locale,
      );
      setFormatPreview((await session.previewBinding(id, 0)) ?? null);
      await reloadSync();
    }

    /** Refresh the data, then show the per-binding change report (§8). */
    async function refreshAndReport(): Promise<void> {
      await session.refreshData();
      const report = await session.refreshDiff();
      setChanges(report);
      setRowDiff((await session.rowDiff()) ?? []);
      await reloadSync();
    }

    /** Match a query's rows by another key, and diff again. */
    async function rekey(query: string, column: string): Promise<void> {
      session.setDiffKey(query, column === "" ? null : [column]);
      setRowDiff((await session.rowDiff()) ?? []);
      refresh();
    }

    /** First-run import affordance (§9): refresh the picked query, then ask
     *  the engine for its columns → variable-binding suggestions. The author
     *  picks which to wire (mappable columns default to checked). */
    async function openWizard(): Promise<void> {
      const q = ensurePicked();
      if (!q) {
        setBindMsg(t(M.importFirst));
        return;
      }
      await session.refreshData();
      const cols = (await session.queryMappings(q)) ?? [];
      setWizardQuery(q);
      setMappings(cols);
      setChosen(new Set(cols.filter((c) => c.mappable).map((c) => c.column)));
      if (cols.length === 0) setBindMsg(t(M.noColumns, { query: q }));
      refresh();
    }

    /** Generate variable bindings for the chosen mappable columns (§9). */
    function confirmWizard(): void {
      const pickedCols = mappings.filter((m) => chosen.has(m.column));
      session.applyMappings(wizardQuery, pickedCols);
      setMappings([]);
      setChosen(new Set());
      refresh();
    }

    /** Resolve the picked query against the stepped-to record and commit the
     *  preview (the SAME lower lanes a batch run uses). Re-reads the record
     *  count so the "of N" bound stays honest after a refresh; a query that
     *  has not run yet runs first. */
    /** The record `next` of the picked query, clamped, after running the
     *  query when it has not run; null (and why, said) when it has none. */
    async function recordOf(next: number): Promise<number | null> {
      const q = ensurePicked();
      let total = q ? ((await session.recordCount(q)) ?? 0) : 0;
      if (q && total === 0) {
        await session.refreshData();
        total = (await session.recordCount(q)) ?? 0;
      }
      if (total === 0) {
        setStepMsg(t(M.noRecordsYet));
        refresh();
        return null;
      }
      setStepMsg(null);
      const clamped = Math.max(0, Math.min(next, total - 1));
      session.setPreviewPosition(q!, clamped);
      return clamped;
    }

    // Data ADR 569: stepping shows the record on a copy of the page in view;
    // the document is not written. Place this record writes it.
    async function showRecord(next: number): Promise<void> {
      const record = await recordOf(next);
      if (record === null) return;
      const drawn = await session.pictureAt(record, 480);
      if (drawn) {
        setPicture({
          record,
          url: dataUrl("image/png", drawn.png),
          overset: drawn.overset.length,
        });
      } else {
        setPicture(null);
        setStepMsg(t(WORKFLOW.previewUnavailable));
      }
      refresh();
    }

    /** Write record `next` into every wired binding (one record placed). */
    async function stepTo(next: number): Promise<void> {
      const record = await recordOf(next);
      if (record === null) return;
      setPicture(null);
      for (const id of session.getState().bindings) {
        await session.previewRecord(id, record);
      }
      refresh();
    }

    /** Data ADR 566 — read every bound field of the picked query over its
     *  records (at most OUTLIER_CAP) as the fields show them, then rank
     *  what stands out. Reading writes nothing. */
    async function scanOutliers(): Promise<void> {
      const q = ensurePicked();
      if (!q) {
        setStepMsg(t(M.importFirst));
        return;
      }
      setScanning(true);
      try {
        let total = (await session.recordCount(q)) ?? 0;
        if (total === 0) {
          await session.refreshData();
          total = (await session.recordCount(q)) ?? 0;
        }
        const n = Math.min(total, OUTLIER_CAP);
        const fields: FieldValues[] = [];
        for (const b of session.boundFields().filter((f) => f.query === q)) {
          const values: (string | null)[] = [];
          for (let i = 0; i < n; i++) {
            const r = await session.evaluateAt(q, b.expr, i);
            values.push(r.error ? null : r.display);
          }
          const image = b.kind === "image";
          // A picture on another origin is read only where the user
          // consented to it, as the asset pipeline reads it.
          const pictures = image
            ? await Promise.all(
                values.map((v) =>
                  v
                    ? measureImageRatio(v, {
                        admits: (o) => consentedOrigins(host).includes(o),
                      })
                    : null,
                ),
              )
            : [];
          fields.push({
            bindingId: b.id,
            label: b.expr,
            kind: image ? "image" : "text",
            values,
            ...(image
              ? {
                  ratios: pictures.map((p) => p?.ratio ?? null),
                  missing: pictures.map((p) => p?.missing ?? null),
                }
              : {}),
          });
        }
        setScanned(fields);
        setOutliers(findOutliers(fields));
      } finally {
        setScanning(false);
        refresh();
      }
    }

    /** Render the records with the longest values one by one and note the
     *  ones whose text oversets; the preview returns to where it was. */
    // Data ADR 566 (amendment 2026-12-13): each record is tried on a copy
    // of the document; a record whose values leave a story overset that is
    // not overset now overflows. Nothing is written.
    async function checkOverflow(): Promise<void> {
      const q = ensurePicked();
      if (!q || !outliers) return;
      setChecking(true);
      setUnchecked(false);
      try {
        const over: number[] = [];
        for (const record of overflowCandidates(outliers)) {
          const stories = await session.newlyOversetAt(record);
          if (stories === null) {
            setUnchecked(true);
            return;
          }
          if (stories.length > 0) over.push(record);
        }
        setOutliers(findOutliers(scanned, over));
      } finally {
        setChecking(false);
        refresh();
      }
    }

    /** Where a rule applies, from what the user has selected: a table cell
     *  names its column; a text caret names its whole story. */
    async function ruleTarget(): Promise<RuleTarget | null> {
      const cell = host.selection.get().find((e) => e.kind === "tableCell");
      if (cell) {
        const id = cell.id as {
          story_id: string;
          table_id: string;
          col: number;
        };
        return {
          kind: "tableColumn",
          storyId: id.story_id,
          tableId: id.table_id,
          col: id.col,
          headerRows: 1,
        };
      }
      let caret: { storyId: string; offset: number } | null = null;
      try {
        caret = host.supports("text.caret@1")
          ? (host.text?.caret() ?? null)
          : null;
      } catch {
        caret = null;
      }
      if (!caret) return null;
      let end = caret.offset;
      // The paragraph the caret is in: with "one paragraph per record", record
      // 0 is that paragraph, record 1 the next, and so on. Offsets count run
      // text only (core: a paragraph break is not a character).
      let caretParagraph = 0;
      try {
        const story = await host.document.storyContent(caret.storyId);
        if (story) {
          let at = 0;
          story.paragraphs.forEach((p, i) => {
            const len = p.runs.reduce((m, r) => m + [...r.text].length, 0);
            if (
              caret!.offset >= at &&
              caret!.offset <= at + len &&
              caretParagraph === 0
            ) {
              caretParagraph = i;
            }
            at += len;
          });
          end = at;
        }
      } catch {
        // no story read: the range ends at the caret
      }
      if (ruleScope === "paragraphs") {
        return {
          kind: "storyParagraphs",
          storyId: caret.storyId,
          firstParagraph: caretParagraph,
        };
      }
      return { kind: "storyRange", storyId: caret.storyId, start: 0, end };
    }

    // The AUTHORING flow: pick a kind and its field(s); the binding reads the
    // query picked under "Records from". Image, barcode and show/hide bind to the
    // selected element; a style rule to the selected table cell or the story
    // the caret is in. Every refusal says what is missing.
    async function addBinding(): Promise<void> {
      const opt = picked();
      if (!opt) {
        setBindMsg(t(M.importFirst));
        return;
      }
      const field = bindField.trim();
      if (!field) {
        setBindMsg(
          t(M.enterField, {
            field: t(KIND_OPTIONS.find((k) => k.value === bindKind)!.field),
          }),
        );
        return;
      }
      const q = opt.query;
      /** Define the picked query when it is a source's rows (on commit only). */
      const ensure = (): void => {
        if (opt.sql) session.addQuery(q, opt.sql, "recordStream");
      };
      const id = `${bindKind}_${field.replace(/[^A-Za-z0-9_]+/g, "_")}_${bindSeq}`;
      const selection = host.selection.get();
      const rect = selection.find((e) => e.kind === "rectangle");

      switch (bindKind) {
        case "variable":
          ensure();
          // The chosen field IS the expression: a bare field reference, which
          // the engine resolves per record (a column the DSL cannot reference
          // bare shows up as a resolve diagnostic, never a silent blank).
          session.addVariableBinding(id, field, q, field);
          setBindMsg(t(M.variableBound, { id }));
          break;
        case "image":
        case "barcode":
          if (!rect) {
            setBindMsg(
              t(
                bindKind === "image"
                  ? M.selectRectangleImage
                  : M.selectRectangleBarcode,
              ),
            );
            return;
          }
          ensure();
          if (bindKind === "image") {
            session.addImageBinding(id, rect.id as string, q, field, { fit });
            setBindMsg(t(M.imageBound, { id, fit }));
          } else {
            session.addBarcodeBinding(
              id,
              rect.id as string,
              q,
              symbology,
              field,
              {
                missing: "skip",
              },
            );
            setBindMsg(t(M.barcodeBound, { id, symbology }));
          }
          break;
        case "table": {
          const cols = splitList(field);
          ensure();
          session.addTableBinding(
            id,
            "data-region",
            q,
            cols.map((c) => ({ header: c, expr: c })),
          );
          setBindMsg(t(M.tableBound, { id, count: cols.length }));
          break;
        }
        case "visibility": {
          const el = selection.find((e) =>
            VISIBILITY_KINDS.includes(e.kind),
          ) as (ElementId & { id: string }) | undefined;
          if (!el) {
            setBindMsg(t(M.selectVisibilityTarget));
            return;
          }
          ensure();
          session.addVisibilityBinding(id, el.id, q, field, {
            invert,
            kind: el.kind as VisibilityTargetKind,
          });
          setBindMsg(
            t(M.visibilityBound, { id, kind: el.kind }) +
              (invert ? t(M.hiddenWhenTrue) : ""),
          );
          break;
        }
        case "rule": {
          const style = ruleStyle.trim();
          if (!style) {
            setBindMsg(t(M.ruleNeedsStyle));
            return;
          }
          const target = await ruleTarget();
          if (!target) {
            setBindMsg(t(M.ruleNeedsTarget));
            return;
          }
          if (
            (ruleAction === "tableStyle") !==
            (target.kind === "tableColumn")
          ) {
            setBindMsg(
              t(
                ruleAction === "tableStyle"
                  ? M.ruleCellNeedsCell
                  : M.ruleTextNeedsCaret,
              ),
            );
            return;
          }
          ensure();
          // The condition must parse and read only fields the data has.
          const check = (await session.checkExpression(field, q)) ?? null;
          if (check && !check.ok) {
            setRuleCheck(check);
            setBindMsg(
              t(M.conditionUnusable, {
                error: check.error ?? t(M.conditionNoParse),
              }),
            );
            return;
          }
          session.addRuleBinding(
            id,
            id,
            q,
            field,
            { action: ruleAction, name: style },
            target,
          );
          const styleName =
            ruleStyles.find((st) => st.selfId === style)?.name ?? style;
          setBindMsg(
            t(
              target.kind === "tableColumn"
                ? M.ruleBoundColumn
                : target.kind === "storyParagraphs"
                  ? M.ruleBoundParagraphs
                  : M.ruleBoundStory,
              { id, field, style: styleName },
            ),
          );
          break;
        }
        case "recordFlow": {
          const fields = splitList(field);
          ensure();
          session.defineRecordFlow(
            id,
            q,
            fields.map((f) => ({ expr: f })),
            { groupBy: splitList(groupBy) },
          );
          setBindMsg(t(M.flowBound, { id }));
          break;
        }
      }
      setBindSeq(bindSeq + 1);
      refresh();
    }

    /** Resolve a record flow and list what it would place (no document write). */
    async function previewFlow(id: string): Promise<void> {
      await session.refreshData();
      const preview = await session.previewRecordFlow(id);
      setFlowPreview(preview ? { id, preview } : null);
      refresh();
    }

    // Data ADR 566 — the six steps, read from the session as it is.
    const facts: WorkflowFacts = {
      sources: snapshot.sources.length,
      records: recordTotal,
      bindings: snapshot.bindings.length,
      previewed:
        stepQuery !== null && snapshot.preview?.[stepQuery] !== undefined,
      problems: outliers === null ? null : outliers.length,
      published,
    };
    const states = workflowStates(facts);
    // The data workspace's tabs are read from these facts (editor ADR
    // 1245): the facts are this panel's, the tabs the workspace's.
    const {
      records: nRecords,
      bindings: nBindings,
      previewed,
      problems,
    } = facts;
    const nSources = facts.sources;
    useEffect(() => {
      onFacts?.({
        sources: nSources,
        records: nRecords,
        bindings: nBindings,
        previewed,
        problems,
        published,
      });
    }, [
      onFacts,
      nSources,
      nRecords,
      nBindings,
      previewed,
      problems,
      published,
    ]);
    /** Whether a part shows: every part when docked, a step's own parts in
     *  the workspace. */
    const shows = (...steps: WorkflowStepId[]): boolean =>
      step === undefined || steps.includes(step);
    const goTo = (to: WorkflowStepId) => {
      if (to === "connect") host.shell.openPanel(SOURCES_PANEL_ID);
      else if (to === "records") host.shell.openPanel(QUERY_PANEL_ID);
      else if (to === "bind") void openWizard();
      else if (to === "validate") void scanOutliers();
      else {
        const at = to === "preview" ? "preview-stepper" : "merge-records";
        rootRef.current
          ?.querySelector(`[data-testid="${at}"]`)
          ?.scrollIntoView({ block: "nearest" });
      }
    };
    // Choosing records is the Query and Dataset panels' step.
    if (step === "records") return null;
    return (
      <div style={wrap} ref={rootRef}>
        {step === undefined && <WorkflowSteps states={states} onGo={goTo} />}
        {shows("connect") && (snapshot.relink ?? []).length > 0 && (
          <div style={note} data-data-relink>
            {t(M.relink, { sources: (snapshot.relink ?? []).join(", ") })}
          </div>
        )}
        {/* A "Bind to data…" draft (from any panel's field) shows whether
            or not a source exists yet: it names the target being bound,
            and with no source it is where the user learns what to import. */}
        {shows("bind") && (
          <PropertyDraftRow
            host={host}
            session={session}
            queries={snapshot.queries}
            onDone={refresh}
          />
        )}
        {step === "connect" ? null : options.length === 0 ? (
          <div style={{ ...row, alignItems: "center" }} data-data-bind-empty>
            <p style={{ ...note, margin: 0, flexBasis: "100%" }}>
              {t(M.emptyStart)}
            </p>
            <button
              type="button"
              data-data-bind-open-sources
              onClick={() => {
                try {
                  if (go) go("connect");
                  else host.shell.openPanel(SOURCES_PANEL_ID);
                } catch {
                  // a headless host has no panels
                }
              }}
            >
              {t(M.openSources)}
            </button>
          </div>
        ) : (
          <>
            <label
              style={{ ...row, alignItems: "center" }}
              data-data-bind-query
            >
              {t(M.recordsFrom)}{" "}
              <select
                data-data-bind-query-pick
                value={picked()?.value ?? ""}
                title={picked()?.title ?? ""}
                onChange={(e) => {
                  const opt = options.find((o) => o.value === e.target.value);
                  setQueryPick(e.target.value);
                  // A defined query becomes the output's; a source's rows
                  // not yet a query stay this panel's pick until used.
                  session.setOutput?.(opt && !opt.sql ? opt.query : null);
                  refresh();
                }}
                style={{ maxWidth: "100%" }}
              >
                {options.map((o) => (
                  <option key={o.value} value={o.value} title={o.title}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            {shows("bind") && (
              <>
                <div style={row} data-data-bind-author>
                  <select
                    data-data-bind-kind
                    value={bindKind}
                    onChange={(e) => setBindKind(e.target.value as BindKind)}
                  >
                    {KIND_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {t(o.label)}
                      </option>
                    ))}
                  </select>
                  <input
                    data-data-bind-field
                    type="text"
                    value={bindField}
                    onChange={(e) => setBindField(e.target.value)}
                    placeholder={t(
                      KIND_OPTIONS.find((k) => k.value === bindKind)!.field,
                    )}
                    style={{ flex: "1 1 120px", minWidth: 0 }}
                  />
                  {bindKind === "visibility" && (
                    <label style={note}>
                      <input
                        data-data-bind-invert
                        type="checkbox"
                        style={kitCheckbox}
                        checked={invert}
                        onChange={(e) => setInvert(e.target.checked)}
                      />{" "}
                      {t(M.hideWhenTrue)}
                    </label>
                  )}
                  {bindKind === "rule" && (
                    <>
                      <select
                        data-data-bind-rule-action
                        value={ruleAction}
                        onChange={(e) => {
                          const next = e.target.value as typeof ruleAction;
                          setRuleAction(next);
                          void loadRuleStyles(next);
                        }}
                      >
                        {RULE_ACTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {t(o.label)}
                          </option>
                        ))}
                      </select>
                      {ruleStyles.length > 0 ? (
                        <select
                          data-data-bind-rule-style
                          value={ruleStyle}
                          onChange={(e) => setRuleStyle(e.target.value)}
                          title={t(M.styleTitle)}
                        >
                          {ruleStyles.map((st) => (
                            <option key={st.selfId} value={st.selfId}>
                              {st.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          data-data-bind-rule-style
                          type="text"
                          value={ruleStyle}
                          onChange={(e) => setRuleStyle(e.target.value)}
                          placeholder={t(M.stylePlaceholder)}
                          title={t(M.noStylesTitle)}
                          style={{ width: 110 }}
                        />
                      )}
                      <button
                        type="button"
                        data-data-rule-styles
                        title={t(M.stylesTitle)}
                        onClick={() => {
                          void loadRuleStyles(ruleAction);
                        }}
                      >
                        {t(M.styles)}
                      </button>
                      {ruleAction !== "tableStyle" && (
                        <select
                          data-data-bind-rule-scope
                          value={ruleScope}
                          onChange={(e) =>
                            setRuleScope(
                              e.target.value as "story" | "paragraphs",
                            )
                          }
                          title={t(M.scopeTitle)}
                        >
                          <option value="story">{t(M.scopeStory)}</option>
                          <option value="paragraphs">
                            {t(M.scopeParagraphs)}
                          </option>
                        </select>
                      )}
                      <button
                        type="button"
                        data-data-rule-preview
                        title={t(M.rulePreviewTitle)}
                        onClick={() => {
                          void previewRule();
                        }}
                      >
                        {t(M.preview)}
                      </button>
                    </>
                  )}
                  {bindKind === "recordFlow" && (
                    <input
                      data-data-bind-group-by
                      type="text"
                      value={groupBy}
                      onChange={(e) => setGroupBy(e.target.value)}
                      placeholder={t(M.groupByPlaceholder)}
                      style={{ width: 120 }}
                    />
                  )}
                  {bindKind === "image" && (
                    <label style={note}>
                      {t(M.fit)}{" "}
                      <select
                        value={fit}
                        onChange={(e) => setFit(e.target.value as IdmlFit)}
                      >
                        {FIT_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {t(o.label)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {bindKind === "barcode" && (
                    <label style={note}>
                      {t(M.symbology)}{" "}
                      <select
                        value={symbology}
                        onChange={(e) =>
                          setSymbology(e.target.value as BarcodeSymbology)
                        }
                      >
                        {SYMBOLOGY_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {t(o.label)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button
                    type="button"
                    data-data-bind-add
                    onClick={() => {
                      void addBinding();
                    }}
                  >
                    {t(M.addBinding)}
                  </button>
                </div>
                {bindMsg && (
                  <p style={note} data-data-bind-msg>
                    {bindMsg}
                  </p>
                )}
                {bindKind === "rule" && (ruleCheck || rulePreview) && (
                  <p style={note} data-data-rule-preview-out>
                    {ruleCheck && !ruleCheck.ok ? (
                      <span style={{ color: status.error }}>
                        {ruleCheck.error ?? t(M.conditionDoesNotParse)}
                      </span>
                    ) : rulePreview ? (
                      rulePreview.error ? (
                        <span style={{ color: status.error }}>
                          {rulePreview.error}
                        </span>
                      ) : (
                        <>
                          {t(M.firesOn, {
                            fired: rulePreview.fires.length,
                            total: rulePreview.total,
                          })}
                          {rulePreview.fires.length > 0 &&
                            `: ${rulePreview.fires
                              .slice(0, 20)
                              .map((i) => `#${i + 1}`)
                              .join(
                                ", ",
                              )}${rulePreview.fires.length > 20 ? " …" : ""}`}
                        </>
                      )
                    ) : null}
                  </p>
                )}
              </>
            )}
            {shows("publish") && (
              <>
                <div style={row} data-data-merge>
                  <strong title={t(M.mergeTitle)}>{t(M.dataMerge)}</strong>
                  <select
                    data-data-merge-mode
                    value={mergeMode}
                    onChange={(e) =>
                      setMergeMode(e.target.value as "single" | "multiple")
                    }
                  >
                    <option value="single">{t(M.mergeSingle)}</option>
                    <option value="multiple">{t(M.mergeMultiple)}</option>
                  </select>
                  {mergeMode === "multiple" && (
                    <>
                      <select
                        data-data-merge-arrange
                        value={mergeArrange}
                        onChange={(e) =>
                          setMergeArrange(e.target.value as "rows" | "columns")
                        }
                      >
                        <option value="rows">{t(M.rowsFirst)}</option>
                        <option value="columns">{t(M.columnsFirst)}</option>
                      </select>
                      <label>
                        {t(M.rowSpacing)}{" "}
                        <host.widgets.NumericField
                          value={mergeRowSpacing}
                          length
                          min={0}
                          ariaLabel={t(M.rowSpacing)}
                          onCommit={(v) => setMergeRowSpacing(v)}
                        />
                      </label>
                      <label>
                        {t(M.columnSpacing)}{" "}
                        <host.widgets.NumericField
                          value={mergeColSpacing}
                          length
                          min={0}
                          ariaLabel={t(M.columnSpacing)}
                          onCommit={(v) => setMergeColSpacing(v)}
                        />
                      </label>
                    </>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      style={kitCheckbox}
                      checked={mergeBlank}
                      onChange={(e) => setMergeBlank(e.target.checked)}
                    />{" "}
                    {t(M.removeBlankLines)}
                  </label>
                  <label title={t(M.keepTemplateTitle)}>
                    <input
                      type="checkbox"
                      style={kitCheckbox}
                      checked={mergeKeep}
                      onChange={(e) => setMergeKeep(e.target.checked)}
                    />{" "}
                    {t(M.keepTemplate)}
                  </label>
                  <label
                    title={
                      hasDocumentsDoors(host)
                        ? t(M.newDocumentTitle)
                        : t(M.noNewDocumentDoor)
                    }
                  >
                    <input
                      type="checkbox"
                      style={kitCheckbox}
                      data-data-merge-new-doc
                      disabled={!hasDocumentsDoors(host)}
                      checked={mergeNewDoc}
                      onChange={(e) => setMergeNewDoc(e.target.checked)}
                    />{" "}
                    {t(M.intoNewDocument)}
                  </label>
                  <button
                    type="button"
                    data-data-merge-run
                    data-testid="merge-records"
                    title={t(M.mergeRunTitle)}
                    onClick={() => {
                      void runMerge();
                    }}
                  >
                    {t(M.mergeRecords)}
                  </button>
                </div>
                {mergeMsg && (
                  <p style={note} data-data-merge-msg>
                    {mergeMsg}
                  </p>
                )}
                <RepeatSection
                  host={host}
                  session={session}
                  pickQuery={ensurePicked}
                />
              </>
            )}
            {shows("bind") && (
              <TemplateFieldsSection
                session={session}
                pickQuery={ensurePicked}
                version={snapshot}
              />
            )}
            {shows("validate") && (
              <div style={row}>
                <button
                  type="button"
                  onClick={() => {
                    void session.refreshData().then(refresh);
                  }}
                >
                  {t(M.refreshData)}
                </button>
                <button
                  type="button"
                  title={t(M.whatChangedTitle)}
                  onClick={() => {
                    void refreshAndReport();
                  }}
                >
                  {t(M.whatChanged)}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void session.lowerAll().then(() => {
                      setPublished(true);
                      refresh();
                    });
                  }}
                >
                  {t(M.lower)}
                </button>
                {/* Data ADR 570: a refresh is reviewed before it writes. */}
                <RefreshReview session={session} onDone={refresh} />
              </div>
            )}
            {shows("preview") && (
              <RecordScrubber
                index={previewIndex}
                total={recordTotal}
                canRun={!!stepQuery}
                onPreview={(n) => void showRecord(n)}
                NumericField={host.widgets.NumericField}
                message={stepMsg}
                picture={picture?.record === previewIndex ? picture : null}
                onPlace={() => void stepTo(previewIndex)}
              />
            )}
            {shows("validate") && (
              <OutlierFinder
                outliers={outliers}
                scanning={scanning}
                checking={checking}
                onScan={() => void scanOutliers()}
                onCheckOverflow={() => void checkOverflow()}
                unchecked={unchecked}
                onPreview={(n) => void showRecord(n)}
                current={recordTotal > 0 ? previewIndex : null}
              />
            )}
            {shows("preview") && (
              <small style={note} data-data-badges-hint>
                {t(WORKFLOW.badgesHint)}
              </small>
            )}
            {shows("bind") && (
              <>
                <div style={row} data-testid="field-mapping-wizard">
                  <button
                    type="button"
                    title={t(M.mapFieldsTitle)}
                    onClick={() => {
                      void openWizard();
                    }}
                  >
                    {t(M.mapFields)}
                  </button>
                  {mappings.length > 0 && (
                    <button
                      type="button"
                      onClick={confirmWizard}
                      data-testid="wizard-confirm"
                    >
                      {t(M.createBindings, { count: chosen.size })}
                    </button>
                  )}
                </div>
                {mappings.length > 0 && (
                  <div
                    data-testid="wizard-columns"
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "4px",
                    }}
                  >
                    {mappings.map((m) => (
                      <label
                        key={m.column}
                        style={note}
                        title={m.mappable ? m.expr : t(M.manualExprTitle)}
                      >
                        <input
                          type="checkbox"
                          style={kitCheckbox}
                          disabled={!m.mappable}
                          checked={chosen.has(m.column)}
                          onChange={(e) => {
                            setChosen((prev) => {
                              const nextSet = new Set(prev);
                              if (e.target.checked) nextSet.add(m.column);
                              else nextSet.delete(m.column);
                              return nextSet;
                            });
                          }}
                        />{" "}
                        {m.header}{" "}
                        <span style={{ opacity: 0.6 }}>({m.fieldType})</span> →{" "}
                        {m.mappable ? (
                          <code>{m.expr}</code>
                        ) : (
                          <span style={{ color: status.warn }}>
                            {t(M.manualExpr)}
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
        {shows("validate") && changes && (
          <div
            data-testid="change-report"
            style={{ display: "flex", flexDirection: "column", gap: "4px" }}
          >
            <strong>
              {t(M.changedSinceSync, {
                changed: changes.changed,
                unchanged: changes.unchanged,
              })}
              {changes.added ? t(M.changedAdded, { count: changes.added }) : ""}
              {changes.removed
                ? t(M.changedRemoved, { count: changes.removed })
                : ""}
            </strong>
            {changes.entries
              .filter((c) => c.kind !== "unchanged")
              .map((c) => (
                <span
                  key={c.binding}
                  data-change-kind={c.kind}
                  style={{
                    color:
                      c.kind === "changed"
                        ? status.warn
                        : c.kind === "added"
                          ? status.ok
                          : status.error,
                  }}
                >
                  {c.binding}:{" "}
                  {c.kind === "changed"
                    ? t(M.changeChanged)
                    : c.kind === "added"
                      ? t(M.changeAdded)
                      : c.kind === "removed"
                        ? t(M.changeRemoved)
                        : c.kind}
                </span>
              ))}
            {changes.changed + changes.added + changes.removed === 0 && (
              <span style={note}>{t(M.nothingChanged)}</span>
            )}
          </div>
        )}
        {shows("validate") && rowDiff && (
          <div
            data-testid="row-diff"
            style={{ display: "flex", flexDirection: "column", gap: 4 }}
          >
            {rowDiff.length === 0 && (
              <span style={note}>{t(M.noQueryData)}</span>
            )}
            {rowDiff.map((d) => (
              <div
                key={d.query}
                data-row-diff-query={d.query}
                style={{ display: "flex", flexDirection: "column", gap: 2 }}
              >
                <strong>
                  {d.query}:{" "}
                  {d.baseline
                    ? t(M.rowDiffBaseline, { count: d.insertedCount })
                    : t(M.rowDiffSummary, {
                        inserted: d.insertedCount,
                        removed: d.removedCount,
                        updated: d.updatedCount,
                        unchanged: d.unchanged,
                      })}
                </strong>
                <label style={note}>
                  {t(M.rowsMatchedBy)}{" "}
                  <select
                    data-row-diff-key
                    value={d.key.length === 1 ? d.key[0] : ""}
                    onChange={(e) => {
                      void rekey(d.query, e.target.value);
                    }}
                  >
                    <option value="">
                      {d.key.length === 0 ? t(M.wholeRow) : t(M.automatic)}
                    </option>
                    {d.columns.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                {!d.baseline &&
                  d.updated.map((u) => (
                    <span
                      key={`u${u.index}`}
                      data-row-change="updated"
                      style={mono}
                    >
                      ~ {u.key}:{" "}
                      {u.changes
                        .map((c) => `${c.column} ${c.before} → ${c.after}`)
                        .join("; ")}
                    </span>
                  ))}
                {!d.baseline &&
                  d.inserted.map((r) => (
                    <span
                      key={`i${r.index}`}
                      data-row-change="inserted"
                      style={{ ...mono, color: status.ok }}
                    >
                      + {r.key}: {r.values.join(" · ")}
                    </span>
                  ))}
                {d.removed.map((r) => (
                  <span
                    key={`r${r.index}`}
                    data-row-change="removed"
                    style={{ ...mono, color: status.error }}
                  >
                    − {r.key}: {r.values.join(" · ")}
                  </span>
                ))}
                {d.updatedCount + d.insertedCount + d.removedCount >
                  d.updated.length + d.inserted.length + d.removed.length &&
                  !d.baseline && <span style={note}>{t(M.moreRows)}</span>}
                {d.affected.length > 0 ? (
                  <span style={note}>{t(M.reaches)}</span>
                ) : (
                  !d.baseline && <span style={note}>{t(M.noBindingReads)}</span>
                )}
                {d.affected.map((a) => (
                  <span
                    key={a.binding}
                    data-row-affected={a.binding}
                    style={note}
                  >
                    <span style={mono}>{a.binding}</span> ({a.kind}) —{" "}
                    {a.reason}
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
        {shows("bind") && (
          <div data-data-bindings>
            {t(M.bindingsLabel)}{" "}
            <button
              type="button"
              data-data-sync-reload
              title={t(M.syncStatesTitle)}
              onClick={() => {
                void reloadSync();
              }}
            >
              {t(M.syncStates)}
            </button>
            {snapshot.bindings.length === 0 ? (
              <span style={note}>{t(M.none)}</span>
            ) : (
              <ul style={{ margin: 0, paddingLeft: space[3] }}>
                {(live.listBindings() ?? []).map((b) => {
                  const sync = syncRows?.find((r) => r.id === b.id) ?? null;
                  const status = sync?.status ?? null;
                  return (
                    <li key={b.id} data-binding-kind={b.kind}>
                      <span style={mono}>{b.id}</span>{" "}
                      <span style={note}>({b.kind})</span>
                      {status && (
                        <span
                          data-sync-status={status}
                          title={t(M.syncStatusTitle)}
                          style={{ marginLeft: 6, color: SYNC_COLOR[status] }}
                        >
                          {t(SYNC_LABEL[status])}
                        </span>
                      )}
                      {sync?.locale && (
                        <span style={note}> · {sync.locale}</span>
                      )}
                      {status &&
                        status !== "pinned" &&
                        status !== "overridden" &&
                        b.kind !== "rule" && (
                          <button
                            type="button"
                            data-data-sync-pin
                            title={t(M.pinTitle)}
                            onClick={() => {
                              void decide(() => session.pin(b.id));
                            }}
                          >
                            {t(M.pin)}
                          </button>
                        )}
                      {status === "pinned" && (
                        <button
                          type="button"
                          data-data-sync-unpin
                          title={t(M.unpinTitle)}
                          onClick={() => {
                            void decide(() => session.unpin(b.id));
                          }}
                        >
                          {t(M.unpin)}
                        </button>
                      )}
                      {(status === "pinned" || status === "overridden") && (
                        <button
                          type="button"
                          data-data-sync-accept
                          title={t(M.acceptTitle)}
                          onClick={() => {
                            void decide(() => session.acceptSource(b.id));
                          }}
                        >
                          {t(M.accept)}
                        </button>
                      )}
                      {b.kind === "variable" && sync && (
                        <button
                          type="button"
                          data-data-format-open
                          title={t(M.formatTitle)}
                          onClick={() => openFormat(sync)}
                        >
                          {t(M.format)}
                        </button>
                      )}
                      {formatOpen === b.id && draft && (
                        <div
                          data-data-format-editor
                          style={{ ...row, marginTop: 4 }}
                        >
                          <select
                            data-data-format-kind
                            value={draft.kind}
                            onChange={(e) => {
                              setDraft({
                                ...draft,
                                kind: e.target.value as FormatPattern["kind"],
                              });
                              refresh();
                            }}
                          >
                            {FORMAT_KINDS.map((k) => (
                              <option key={k.value} value={k.value}>
                                {t(k.label)}
                              </option>
                            ))}
                          </select>
                          {(draft.kind === "number" ||
                            draft.kind === "currency" ||
                            draft.kind === "percent") && (
                            <label style={note}>
                              {t(M.decimals)}{" "}
                              <span
                                data-data-format-decimals
                                style={{ display: "inline-flex" }}
                              >
                                <host.widgets.NumericField
                                  value={
                                    draft.decimals === ""
                                      ? null
                                      : Number(draft.decimals)
                                  }
                                  min={0}
                                  max={10}
                                  step={1}
                                  precision={0}
                                  ariaLabel={t(M.decimals)}
                                  onCommit={(v) => {
                                    setDraft({
                                      ...draft,
                                      decimals: String(Math.round(v)),
                                    });
                                    refresh();
                                  }}
                                />
                              </span>
                            </label>
                          )}
                          {draft.kind === "currency" && (
                            <input
                              data-data-format-symbol
                              type="text"
                              value={draft.symbol}
                              placeholder={t(M.symbolPlaceholder)}
                              style={{ width: 90 }}
                              onChange={(e) => {
                                setDraft({ ...draft, symbol: e.target.value });
                                refresh();
                              }}
                            />
                          )}
                          {draft.kind === "date" && (
                            <input
                              data-data-format-date
                              type="text"
                              value={draft.date}
                              placeholder={t(M.datePlaceholder)}
                              style={{ width: 110 }}
                              onChange={(e) => {
                                setDraft({ ...draft, date: e.target.value });
                                refresh();
                              }}
                            />
                          )}
                          <select
                            data-data-format-locale
                            value={draft.locale}
                            title={t(M.localeTitle)}
                            onChange={(e) => {
                              setDraft({ ...draft, locale: e.target.value });
                              refresh();
                            }}
                          >
                            <option value="">
                              {t(M.sessionLocale, { locale: live.getLocale() })}
                            </option>
                            {locales.map((l) => (
                              <option key={l.tag} value={l.tag}>
                                {l.tag} — {l.currency} · {l.date}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            data-data-format-apply
                            onClick={() => {
                              void applyFormat(b.id);
                            }}
                          >
                            {t(M.apply)}
                          </button>
                          {formatPreview !== null && (
                            <span data-data-format-preview style={mono}>
                              → {formatPreview}
                            </span>
                          )}
                        </div>
                      )}
                      {b.kind === "recordFlow" && (
                        <button
                          type="button"
                          data-data-flow-preview
                          onClick={() => {
                            void previewFlow(b.id);
                          }}
                        >
                          {t(M.preview)}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
        {shows("bind") && flowPreview && (
          <div
            data-testid="flow-preview"
            style={{ display: "flex", flexDirection: "column", gap: 2 }}
          >
            <strong>
              {t(M.flowRecords, {
                id: flowPreview.id,
                total: flowPreview.preview.total,
              })}
            </strong>
            {flowPreview.preview.blocks.slice(0, 50).map((b, i) => (
              <span
                key={i}
                data-flow-block={b.kind}
                style={
                  b.kind === "record" ? mono : { ...note, fontWeight: 600 }
                }
              >
                {b.text}
              </span>
            ))}
            {flowPreview.preview.blocks.length > 50 && (
              <span style={note}>
                {t(M.more, { count: flowPreview.preview.blocks.length - 50 })}
              </span>
            )}
            <span style={note}>{t(M.flowNote)}</span>
          </div>
        )}
        {step !== "connect" && (
          <>
            <div
              data-status={snapshot.status}
              // The message, not the engine's state name: "status: idle — …"
              // read as a debug line. The state stays on `data-status`.
              style={{
                color: /error|missing|fail/i.test(String(snapshot.status))
                  ? "var(--status-error)"
                  : "var(--pg-muted-fg)",
              }}
            >
              {snapshot.message}
            </div>
            <DiagnosticsList
              diagnostics={snapshot.diagnostics}
              sources={["refresh", "preview", "binding", "flow"]}
              onClear={() => {
                session.clearDiagnostics();
                refresh();
              }}
            />
          </>
        )}
        {/* Developer knowledge (was user-facing copy) — the live lanes as of
            v43: in-text variables place a tagged FIELD and re-resolve via the
            refresh loop (D-01); images place onto the bound rectangle with the
            chosen fit (D-14); data-driven rules apply a document style per
            fired cell (D-13); tables lower to a native table (D-02 retired);
            record flow paginates over the live frame chain + reflow (D-12);
            barcodes/QR encode the field value (clean-room, in Rust) and draw
            as native VECTOR modules scaled to the bound rectangle (§9.7 —
            resolution-free, no asset-store door; raster is BLOCKED since
            placeImage needs a uri). A NEW variable field lands at the
            user's text caret when the host exposes one (C-9,
            host.text.caret), else at the start of the selected frame's
            story, else in a fresh frame. */}
        {shows("bind") && <p style={note}>{t(M.reresolveNote)}</p>}
      </div>
    );
  }
  return BindingsPanel;
}
