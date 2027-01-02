// Data Merge (campaign Wave 5; engine ADR 1350). The merge is the engine's:
// `doc.dataMerge({ records }, options)` on paged's object model (`host.model`,
// one `paged.*` run) reads the record TEMPLATE off its page, lays the records
// out with paged.data's planner (InDesign's Single / Multiple Record layout,
// verified against the recordings in conformance/indesign-merge), writes the
// pages, frames, text, formatting, images and labels as ONE batch (one undo
// step) and measures every merged text for overset. The command line
// (`paged data merge`), scripts and the servers merge through the same
// function (`paged-merge`), so there is one implementation.
//
// What stays here: handing the engine the query's records (data-js's
// `merge_records`) and the session's choices (the template page, the image
// placeholders, the labels and the mutations that clear an earlier run of the
// merge), and turning the engine's report into this bundle's `MergeResult`.
// The measure of placed text (data ADR 564: `storyFont`, `storyFaces`,
// `measureWords`) is the issues lane's, beside it.

// The panel of an application of data templates (data ADR 574): what a person
// does, in order. Data: what the pages are made of. Bindings: which column
// fills which field. Preview: one record after the other. Generate: the pages
// and what leaves with them. The module's own parts (sources, queries, the
// bindings to objects) stand behind a line each, for who needs them.

import {
  useId,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";

import type { BundleHost } from "@paged-media/plugin-api";
import {
  Checkbox,
  Disclosure,
  FieldSelect,
  Segment,
  Segments,
  StatusLine,
  Tab,
  TabList,
  TabPanel,
} from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { BindingInspector } from "../panels/binding-inspector";
import { makeBindingsPanel } from "../panels/bindings-panel";
import { RecordScrubber } from "../panels/data-workflow";
import { KeptTextSection } from "../panels/kept-text-section";
import { OutputScope } from "../panels/output-scope";
import { makeQueryPanel } from "../panels/query-panel";
import { makeSourcesPanel } from "../panels/sources-panel";
import type { DataSourceSession } from "../session";
import type { WorkflowStepId } from "../workflow";
import { columnOf, fills } from "./records";
import {
  STEPS,
  type Records,
  type Step,
  type Studio,
  type StudioState,
} from "./studio";
import type { TemplatePage } from "./template";

const M = defineMessages("data.stepsPanel", {
  steps: "From the data to the pages",
  data: "Data",
  bindings: "Bindings",
  preview: "Preview",
  generate: "Generate",
  closed: "Choose a template and its data first.",
  noData: "The template has no data yet.",
  chooseFile: "Choose a file…",
  sample: "Use sample products",
  from: "{file}: {count, plural, one {# record} other {# records}}",
  fromQuery:
    "The query {query}: {count, plural, one {# record} other {# records}}",
  replace: "Replace the data…",
  replaceNote:
    "The bindings stay. The pages of the template do not change, whatever the data is.",
  sheet: "Worksheet",
  rows: "The first records",
  more: "Sources and queries",
  fieldsTitle: "Fields of the template",
  noFields: "The template has no fields. Put one into a text below.",
  column: "The column that fills {field}",
  nothing: "Nothing",
  sameName: "The column of the same name",
  picture: "{field} (picture)",
  unfilled:
    "{count, plural, one {# field has no column and stays empty} other {# fields have no column and stay empty}}.",
  ownQuery: "The query {query} names the columns. Change it under Data.",
  onlyFirst:
    "Only page {page} is repeated. The fields on {count, plural, one {page {others}} other {the pages {others}}} are not filled.",
  insertTitle: "Put a field into the template",
  insertNote:
    "Put the caret in a text, or select a text frame, then choose a column.",
  asPicture: "As a picture: the column names an image file",
  insert: "Put {column} into the text",
  objects: "Pictures, tables, barcodes and other objects",
  onceNote:
    "These bindings are filled once, with the data as it is. The fields in the text are what a record repeats.",
  previewNote: "A look at one record. The template is not changed.",
  value: "Values of this record",
  overset: "Text does not fit its frame with this record.",
  perPage: "Records on a page",
  one: "One",
  several: "As many as fit",
  direction: "Fill",
  byRows: "Across, then down",
  byColumns: "Down, then across",
  rowGap: "Space between rows",
  columnGap: "Space between columns",
  closeUp: "Close up lines that stay empty",
  make: "{count, plural, one {Generate # record} other {Generate # records}}",
  again:
    "{count, plural, one {Generate # record again} other {Generate # records again}}",
  making: "Making the pages…",
  made: "{pages, plural, one {# page} other {# pages}} from {records, plural, one {# record} other {# records}}",
  madeOnce: "{pages, plural, one {# page} other {# pages}}",
  stale: "The template or its data changed. Generate the pages again.",
  tooLong:
    "{count, plural, one {In # record} other {In # records}} text does not fit its frame:",
  look: "Look at record {n}",
  deliver: "The pages",
  deliverNote: "They are a result of their own. The template stays as it is.",
  save: "Save the pages as a project…",
  pdf: "Export the pages as PDF…",
});

export const STEPS_TEXT = M;

/** The step of the module's own workflow a part of it asks for. */
export const stepOf = (id: WorkflowStepId): Step =>
  (
    ({
      connect: "data",
      records: "data",
      bind: "bindings",
      preview: "preview",
      validate: "generate",
      publish: "generate",
    }) as const
  )[id];

function Section({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}): ReactElement {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {title && (
        <h3 className="pg-panel-heading" style={{ margin: 0 }}>
          {title}
        </h3>
      )}
      {children}
    </section>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <p className="pg-panel-note" style={{ margin: 0 }}>
    {children}
  </p>
);

/** The first records, as a table that scrolls by itself. */
function Rows({ records }: { records: Records }): ReactElement {
  const { t } = useStrings();
  return (
    <div
      style={tableWrapStyle}
      tabIndex={0}
      role="group"
      aria-label={t(M.rows)}
    >
      <table data-data-rows={records.total} style={tableStyle}>
        <thead>
          <tr>
            {records.columns.map((column) => (
              <th key={column} scope="col" style={cellStyle}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.rows.map((row, at) => (
            <tr key={at}>
              {row.map((value, n) => (
                <td key={records.columns[n]} style={cellStyle}>
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function makeStepsPanel(
  host: BundleHost,
  session: DataSourceSession,
  studio: Studio,
): () => ReactElement {
  const Sources = makeSourcesPanel(host, session);
  const Query = makeQueryPanel(host, session);
  const Bindings = makeBindingsPanel(host, session);
  const go = (id: WorkflowStepId) => studio.go(stepOf(id));
  const { NumericField } = host.widgets;

  function DataStep({ state }: { state: StudioState }): ReactElement {
    const { t } = useStrings();
    const { records, working } = state;
    const busy = working !== null;
    const sheets = records?.file?.sheets ?? [];
    return (
      <>
        {records ? (
          <Section>
            <p data-data-source style={{ margin: 0 }}>
              {records.file
                ? t(M.from, {
                    file: records.file.fileName,
                    count: records.total,
                  })
                : t(M.fromQuery, {
                    query: records.query,
                    count: records.total,
                  })}
            </p>
            {sheets.length > 1 && (
              <label className="pg-field">
                <span>{t(M.sheet)}</span>
                <FieldSelect
                  className="pg-select"
                  data-data-sheet
                  value={records.file?.sheet ?? sheets[0]}
                  onChange={(e) => void studio.takeSheet(e.target.value)}
                >
                  {sheets.map((sheet) => (
                    <option key={sheet} value={sheet}>
                      {sheet}
                    </option>
                  ))}
                </FieldSelect>
              </label>
            )}
            <StatusLine tone="error" attr="data-data-records-problem">
              {records.problem}
            </StatusLine>
            <Rows records={records} />
            <div className="pg-row">
              <button
                type="button"
                className="pg-outline-button"
                data-data-replace
                disabled={busy}
                onClick={() => void studio.chooseFile()}
              >
                {t(M.replace)}
              </button>
            </div>
            <Note>{t(M.replaceNote)}</Note>
          </Section>
        ) : (
          <Section>
            <Note>{t(M.noData)}</Note>
            <div className="pg-row">
              <button
                type="button"
                className="pg-outline-button pg-primary-button"
                data-data-choose
                disabled={busy}
                onClick={() => void studio.chooseFile()}
              >
                {t(M.chooseFile)}
              </button>
              <button
                type="button"
                className="pg-outline-button"
                data-data-use-sample
                disabled={busy}
                onClick={() => void studio.takeSample()}
              >
                {t(M.sample)}
              </button>
            </div>
          </Section>
        )}
        <Disclosure summary={t(M.more)} data-data-more="sources">
          <div className="pg-fields">
            <Sources />
            <OutputScope session={session} />
            <Query />
          </div>
        </Disclosure>
      </>
    );
  }

  /** The fields on the page that repeats, each with its column. */
  function Fields({
    page,
    records,
  }: {
    page: TemplatePage;
    records: Records;
  }): ReactElement {
    const { t } = useStrings();
    const { columns, from } = records;
    const filled = from?.filled ?? {};
    const empty = page.fields.filter(
      ({ name }) => columnOf(name, columns, filled) === null,
    );
    return (
      <Section title={t(M.fieldsTitle)}>
        <div style={fieldsStyle}>
          {page.fields.map(({ name, picture }) => (
            <label key={name} data-data-field={name} style={fieldStyle}>
              <span style={{ overflowWrap: "anywhere" }}>
                {picture ? t(M.picture, { field: name }) : name}
              </span>
              {columns.some((column) => fills(column, name)) ? (
                <span className="pg-panel-note" data-data-filled="name">
                  {t(M.sameName)}
                </span>
              ) : (
                <FieldSelect
                  className="pg-select"
                  aria-label={t(M.column, { field: name })}
                  value={columnOf(name, columns, filled) ?? ""}
                  disabled={!from}
                  onChange={(e) =>
                    void studio.fillFrom(name, e.target.value || null)
                  }
                >
                  <option value="">{t(M.nothing)}</option>
                  {columns.map((column) => (
                    <option key={column} value={column}>
                      {column}
                    </option>
                  ))}
                </FieldSelect>
              )}
            </label>
          ))}
        </div>
        {!from && <Note>{t(M.ownQuery, { query: records.query })}</Note>}
        {empty.length > 0 && (
          <StatusLine tone="warn" attr="data-data-unfilled">
            {t(M.unfilled, { count: empty.length })}
          </StatusLine>
        )}
      </Section>
    );
  }

  function BindingsStep({ state }: { state: StudioState }): ReactElement {
    const { t } = useStrings();
    const [picture, setPicture] = useState(false);
    const { records, pages } = state;
    const [first, ...others] = pages;
    return (
      <>
        {!records && <Note>{t(M.noData)}</Note>}
        {!first && <Note>{t(M.noFields)}</Note>}
        {first && records && <Fields page={first} records={records} />}
        {first && others.length > 0 && (
          <StatusLine tone="warn" attr="data-data-other-pages">
            {t(M.onlyFirst, {
              page: first.number,
              count: others.length,
              others: others.map((page) => page.number).join(", "),
            })}
          </StatusLine>
        )}
        {records && (
          <Section title={t(M.insertTitle)}>
            <Note>{t(M.insertNote)}</Note>
            <div className="pg-row" style={{ flexWrap: "wrap" }}>
              {records.columns.map((column) => (
                <button
                  key={column}
                  type="button"
                  className="pg-outline-button"
                  data-data-insert={column}
                  title={t(M.insert, { column })}
                  // The caret stays in the text.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void studio.insertField(column, picture)}
                >
                  {column}
                </button>
              ))}
            </div>
            <Checkbox
              label={t(M.asPicture)}
              checked={picture}
              onChange={setPicture}
            />
          </Section>
        )}
        <Disclosure
          summary={t(M.objects)}
          data-data-more="objects"
          defaultOpen={state.placed > 0}
        >
          <div className="pg-fields">
            <Note>{t(M.onceNote)}</Note>
            <BindingInspector host={host} session={session} />
            <KeptTextSection host={host} session={session} />
            <Bindings step="bind" go={go} />
          </div>
        </Disclosure>
      </>
    );
  }

  function PreviewStep({ state }: { state: StudioState }): ReactElement {
    const { t } = useStrings();
    const { records, record, preview } = state;
    const values = records?.rows[record];
    return (
      <>
        <Note>{t(M.previewNote)}</Note>
        {records ? (
          <RecordScrubber
            index={record}
            total={records.total}
            canRun
            onPreview={(n) => studio.look(n)}
            NumericField={NumericField}
            message={null}
          />
        ) : (
          <Note>{t(M.noData)}</Note>
        )}
        {preview && preview.overset.length > 0 && (
          <StatusLine tone="warn" attr="data-data-overset">
            {t(M.overset)}
          </StatusLine>
        )}
        {values && (
          <Section title={t(M.value)}>
            <dl data-data-values={record + 1} style={valuesStyle}>
              {records!.columns.map((column, at) => (
                <div key={column} style={{ display: "contents" }}>
                  <dt className="pg-panel-note">{column}</dt>
                  <dd style={{ margin: 0, overflowWrap: "anywhere" }}>
                    {values[at]}
                  </dd>
                </div>
              ))}
            </dl>
          </Section>
        )}
      </>
    );
  }

  /** How the records go onto the pages. */
  function Layout({ state }: { state: StudioState }): ReactElement {
    const { t } = useStrings();
    const layout = state.recordsPerPage;
    const several = layout.mode === "multiple" ? layout : null;
    const change = (next: object) =>
      several && studio.layOut({ recordsPerPage: { ...several, ...next } });
    return (
      <Section>
        <div className="pg-field">
          <span>{t(M.perPage)}</span>
          <Segments label={t(M.perPage)}>
            <Segment
              pressed={!several}
              data-data-per-page="one"
              onClick={() =>
                studio.layOut({ recordsPerPage: { mode: "single" } })
              }
            >
              {t(M.one)}
            </Segment>
            <Segment
              pressed={several !== null}
              data-data-per-page="several"
              onClick={() =>
                several ??
                studio.layOut({
                  recordsPerPage: { mode: "multiple", arrange: "rows" },
                })
              }
            >
              {t(M.several)}
            </Segment>
          </Segments>
        </div>
        {several && (
          <>
            <label className="pg-field">
              <span>{t(M.direction)}</span>
              <FieldSelect
                className="pg-select"
                value={several.arrange ?? "rows"}
                onChange={(e) => change({ arrange: e.target.value })}
              >
                <option value="rows">{t(M.byRows)}</option>
                <option value="columns">{t(M.byColumns)}</option>
              </FieldSelect>
            </label>
            {(
              [
                ["rowSpacingPt", M.rowGap],
                ["columnSpacingPt", M.columnGap],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="pg-field">
                <span>{t(label)}</span>
                <NumericField
                  value={several[key] ?? 0}
                  length
                  min={0}
                  ariaLabel={t(label)}
                  onCommit={(pt) => change({ [key]: pt })}
                />
              </div>
            ))}
          </>
        )}
        <Checkbox
          label={t(M.closeUp)}
          checked={state.removeBlankLines}
          onChange={(removeBlankLines) => studio.layOut({ removeBlankLines })}
        />
      </Section>
    );
  }

  function GenerateStep({ state }: { state: StudioState }): ReactElement {
    const { t } = useStrings();
    const { records, output, working, stale } = state;
    const busy = working !== null;
    const count = records?.total ?? 0;
    return (
      <>
        {!records && <Note>{t(M.noData)}</Note>}
        {state.pages.length > 0 && <Layout state={state} />}
        <div className="pg-row">
          <button
            type="button"
            className="pg-outline-button pg-primary-button"
            data-data-generate
            disabled={busy || count === 0}
            onClick={() => void studio.generate()}
          >
            {working === "generate"
              ? t(M.making)
              : t(output ? M.again : M.make, { count })}
          </button>
        </div>
        {output && (
          <Section title={t(M.deliver)}>
            {stale ? (
              <StatusLine tone="warn">{t(M.stale)}</StatusLine>
            ) : (
              <p role="status" data-data-made style={{ margin: 0 }}>
                {output.records > 0
                  ? t(M.made, {
                      pages: output.pages.length,
                      records: output.records,
                    })
                  : t(M.madeOnce, { pages: output.pages.length })}
              </p>
            )}
            {output.overset.length > 0 && (
              <div data-data-too-long={output.overset.length}>
                <StatusLine tone="warn">
                  {t(M.tooLong, { count: output.overset.length })}
                </StatusLine>
                <div className="pg-row" style={{ flexWrap: "wrap" }}>
                  {output.overset.slice(0, 20).map((record) => (
                    <button
                      key={record}
                      type="button"
                      className="pg-outline-button"
                      title={t(M.look, { n: record + 1 })}
                      onClick={() => {
                        studio.look(record);
                        studio.go("preview");
                      }}
                    >
                      {record + 1}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {output.unfilled.length > 0 && (
              <StatusLine tone="warn" attr="data-data-unfilled">
                {t(M.unfilled, { count: output.unfilled.length })}
              </StatusLine>
            )}
            {output.notes.map((note) => (
              <Note key={note}>{note}</Note>
            ))}
            <Note>{t(M.deliverNote)}</Note>
            <div className="pg-row" style={{ flexWrap: "wrap" }}>
              <button
                type="button"
                className="pg-outline-button"
                data-data-save-pages
                disabled={busy}
                onClick={() => void studio.savePages()}
              >
                {t(M.save)}
              </button>
              <button
                type="button"
                className="pg-outline-button"
                data-data-export-pages
                disabled={busy}
                onClick={() => void studio.exportPdf()}
              >
                {t(M.pdf)}
              </button>
            </div>
          </Section>
        )}
      </>
    );
  }

  const BODY = {
    data: DataStep,
    bindings: BindingsStep,
    preview: PreviewStep,
    generate: GenerateStep,
  } as const;

  function StepsPanel(): ReactElement {
    const { t } = useStrings();
    const state = useSyncExternalStore(studio.subscribe, studio.get);
    const id = useId();
    if (!state.open || state.starting)
      return (
        <div className="pg-panel-body" data-data-steps-panel="closed">
          <Note>{t(M.closed)}</Note>
        </div>
      );
    return (
      <div className="pg-panel-body" data-data-steps-panel={state.step}>
        <TabList label={t(M.steps)}>
          {STEPS.map((step) => (
            <Tab
              key={step}
              id={`${id}-${step}`}
              selected={state.step === step}
              aria-controls={`${id}-${step}-panel`}
              data-data-step={step}
              onClick={() => studio.go(step)}
            >
              {t(M[step])}
            </Tab>
          ))}
        </TabList>
        {STEPS.map((step) => {
          const Body = BODY[step];
          return (
            <TabPanel
              key={step}
              selected={state.step === step}
              id={`${id}-${step}-panel`}
              labelledBy={`${id}-${step}`}
              className="pg-fields"
              style={
                state.step === step
                  ? { display: "flex", flexDirection: "column", gap: 16 }
                  : undefined
              }
            >
              {state.step === step && <Body state={state} />}
            </TabPanel>
          );
        })}
        <StatusLine tone="error" attr="data-data-problem">
          {state.problem}
        </StatusLine>
      </div>
    );
  }
  return StepsPanel;
}

const fieldsStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(80px, 1fr) minmax(0, 2fr)",
  gap: "8px 12px",
  alignItems: "center",
};
const fieldStyle: React.CSSProperties = {
  display: "grid",
  gridColumn: "1 / -1",
  gridTemplateColumns: "subgrid",
  alignItems: "center",
};
const tableWrapStyle: React.CSSProperties = {
  overflow: "auto",
  maxHeight: 260,
  border: "1px solid var(--pg-border)",
};
const tableStyle: React.CSSProperties = {
  borderCollapse: "collapse",
  fontSize: "var(--dock-text-2, 13px)",
};
const cellStyle: React.CSSProperties = {
  textAlign: "start",
  padding: "4px 8px",
  whiteSpace: "nowrap",
  maxWidth: 220,
  overflow: "hidden",
  textOverflow: "ellipsis",
  borderBottom: "1px solid var(--pg-border)",
};
const valuesStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(80px, auto) 1fr",
  gap: "6px 12px",
  margin: 0,
};
