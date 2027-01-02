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

// The two choices an application of data templates begins with (data ADR 574):
// a template, then the data for it. The second waits for the first. The same
// screen stands in the centre before a template is open (`kind.start`) and,
// with the first choice made, as a view over the template that has no data.

import { useSyncExternalStore, type ReactElement, type ReactNode } from "react";

import type { BundleHost, DocumentStartProps } from "@paged-media/plugin-api";
import { color, font, StatusLine } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { PagePicture } from "./page-picture";
import { TEMPLATES, templateWords, type TemplateId } from "./sample-templates";
import type { Studio, StudioState } from "./studio";

const M = defineMessages("data.start", {
  title: "Pages from a template and data",
  lead: "A template holds the layout. Each record of the data fills it once.",
  template: "Choose a template",
  templateNote: "Start from a sample, or open one of your own.",
  open: "Open a template…",
  openNote: "A Paged project or an InDesign document (IDML)",
  ready: "{name} is open",
  untitled: "The new template",
  fields:
    "{count, plural, one {It has # field} other {It has # fields}}: {list}",
  noFields: "It has no fields yet. You put them in after you choose the data.",
  data: "Choose the data",
  dataNote: "CSV, Excel, JSON or Parquet. The first row names the fields.",
  dataLater: "After the template",
  file: "Choose a file…",
  sample: "Use sample products",
  skip: "Go on without data",
  reading: "Reading the data…",
  templatePicture: "The first page of the template",
});

function Step({
  number,
  title,
  state,
  children,
}: {
  number: number;
  title: string;
  state: "now" | "done" | "later";
  children: ReactNode;
}): ReactElement {
  return (
    <li
      data-data-start-step={number}
      data-state={state}
      aria-current={state === "now" ? "step" : undefined}
      style={{
        display: "flex",
        gap: 14,
        opacity: state === "later" ? 0.55 : 1,
      }}
    >
      <span
        aria-hidden
        style={{
          flex: "none",
          width: 26,
          height: 26,
          borderRadius: 13,
          display: "grid",
          placeItems: "center",
          fontWeight: 600,
          color: state === "now" ? color.bg : color.fg,
          background: state === "now" ? color.fg : "transparent",
          border: `1px solid ${state === "now" ? color.fg : color.border}`,
        }}
      >
        {state === "done" ? "✓" : number}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h2 style={headingStyle}>{title}</h2>
        {children}
      </div>
    </li>
  );
}

/** What a sample looks like, in a few strokes. */
function Sketch({ id }: { id: TemplateId }): ReactElement {
  const card = (x: number, y: number) => (
    <g key={`${x}-${y}`}>
      <rect x={x} y={y} width="22" height="15" fill={color.muted} />
      <path d={`M${x + 3} ${y + 5}h12M${x + 3} ${y + 10}h7`} />
    </g>
  );
  return (
    <svg
      viewBox="0 0 64 80"
      width="64"
      height="80"
      aria-hidden
      fill="none"
      stroke={color.mutedFg}
      strokeWidth="1.5"
    >
      <rect x="1" y="1" width="62" height="78" stroke={color.border} />
      {id === "cards" && [8, 27, 46].flatMap((y) => [card(8, y), card(34, y)])}
      {id === "sheets" && (
        <>
          <path d="M1 5h62" strokeWidth="7" stroke={color.fg} />
          <path d="M9 20h16M9 28h38M9 35h28" strokeWidth="2.5" />
          <path d="M9 64h24" strokeWidth="5" stroke={color.fg} />
          <path d="M9 71h14" />
        </>
      )}
    </svg>
  );
}

function Samples({ onPick }: { onPick(id: TemplateId): void }): ReactElement {
  // The words are read when they are drawn: the language may change.
  useStrings();
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
      {TEMPLATES.map((id) => {
        const { name, note } = templateWords(id);
        return (
          <button
            key={id}
            type="button"
            className="pg-outline-button"
            data-data-start-sample={id}
            onClick={() => onPick(id)}
            style={cardStyle}
          >
            <Sketch id={id} />
            <strong style={{ fontWeight: 600 }}>{name}</strong>
            <span style={{ ...quietStyle, whiteSpace: "normal" }}>{note}</span>
          </button>
        );
      })}
    </div>
  );
}

function OpenTemplate({
  host,
  state,
}: {
  host: BundleHost;
  state: StudioState;
}): ReactElement {
  const { t } = useStrings();
  const fields = state.pages.flatMap((page) => page.fields.map((f) => f.name));
  return (
    <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
      {state.first && (
        <div style={{ flex: "none", width: 96 }}>
          <PagePicture
            page={state.first}
            draw={(page, widthPx) => host.render.snapshot(page, { widthPx })}
            made={state.first.id}
            width={96}
            alt={t(M.templatePicture)}
          />
        </div>
      )}
      <p style={{ margin: 0, lineHeight: 1.5 }} data-data-start-template>
        {t(M.ready, { name: state.name || t(M.untitled) })}
        <br />
        <span style={quietStyle}>
          {fields.length === 0
            ? t(M.noFields)
            : t(M.fields, { count: fields.length, list: fields.join(", ") })}
        </span>
      </p>
    </div>
  );
}

export function makeStart(
  host: BundleHost,
  studio: Studio,
): {
  Start(props: Partial<DocumentStartProps>): ReactElement;
  /** Over a template that has no data yet. */
  StartView(): ReactElement;
} {
  function Start({
    newDocument,
    open,
  }: Partial<DocumentStartProps>): ReactElement {
    const { t } = useStrings();
    const state = useSyncExternalStore(studio.subscribe, studio.get);
    const reading = state.working === "data";
    return (
      <section
        data-data-start={state.open ? "data" : "template"}
        aria-labelledby="data-start-title"
        style={wrapStyle}
      >
        <div style={bodyStyle}>
          <h1 id="data-start-title" style={titleStyle}>
            {t(M.title)}
          </h1>
          <p style={{ ...quietStyle, margin: "0 0 24px" }}>{t(M.lead)}</p>
          <ol style={listStyle}>
            <Step
              number={1}
              title={t(M.template)}
              state={state.open ? "done" : "now"}
            >
              {state.open ? (
                <OpenTemplate host={host} state={state} />
              ) : (
                <>
                  <p style={{ ...quietStyle, margin: "0 0 10px" }}>
                    {t(M.templateNote)}
                  </p>
                  <Samples onPick={(template) => newDocument?.({ template })} />
                  <div style={rowStyle}>
                    <button
                      type="button"
                      className="pg-outline-button"
                      data-data-start-open
                      onClick={() => open?.()}
                    >
                      {t(M.open)}
                    </button>
                    <span style={quietStyle}>{t(M.openNote)}</span>
                  </div>
                </>
              )}
            </Step>
            <Step
              number={2}
              title={t(M.data)}
              state={state.open ? "now" : "later"}
            >
              <p style={{ ...quietStyle, margin: 0 }}>
                {t(state.open ? M.dataNote : M.dataLater)}
              </p>
              {state.open && (
                <>
                  <div style={rowStyle}>
                    <button
                      type="button"
                      className="pg-outline-button pg-primary-button"
                      data-data-start-file
                      disabled={reading}
                      onClick={() => void studio.chooseFile()}
                    >
                      {t(M.file)}
                    </button>
                    <button
                      type="button"
                      className="pg-outline-button"
                      data-data-start-sample-data
                      disabled={reading}
                      onClick={() => void studio.takeSample()}
                    >
                      {t(M.sample)}
                    </button>
                    <button
                      type="button"
                      className="pg-outline-button"
                      data-data-start-skip
                      disabled={reading}
                      onClick={() => studio.go("data")}
                    >
                      {t(M.skip)}
                    </button>
                  </div>
                  {reading && (
                    <p role="status" style={quietStyle}>
                      {t(M.reading)}
                    </p>
                  )}
                  <StatusLine tone="error" attr="data-data-start-problem">
                    {state.problem}
                  </StatusLine>
                </>
              )}
            </Step>
          </ol>
        </div>
      </section>
    );
  }
  return { Start, StartView: () => <Start /> };
}

const wrapStyle: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  overflow: "auto",
  padding: 16,
  font: `var(--dock-text, 14px)/1.45 ${font.sans}`,
  color: color.fg,
  background: color.bg,
};
const bodyStyle: React.CSSProperties = {
  width: 560,
  maxWidth: "100%",
  margin: "auto",
  textAlign: "start",
};
const titleStyle: React.CSSProperties = {
  margin: "0 0 4px",
  fontSize: 20,
  fontWeight: 600,
};
const headingStyle: React.CSSProperties = {
  margin: "2px 0 6px",
  fontSize: "var(--dock-text, 14px)",
  fontWeight: 600,
};
const listStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 24,
  listStyle: "none",
  margin: 0,
  padding: 0,
};
const rowStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 10,
  marginTop: 12,
};
const quietStyle: React.CSSProperties = {
  color: color.mutedFg,
  fontSize: "var(--dock-text-2, 13px)",
};
const cardStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "flex-start",
  gap: 6,
  width: 156,
  height: "auto",
  padding: "14px 10px",
  textAlign: "center",
};
