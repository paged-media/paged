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

// The pages made of the template, in the centre (data ADR 574): the record
// looked at while the panel shows Preview, every page while it shows
// Generate. They are pictures of a copy: nothing here can be edited, and the
// template behind them is as it was.

import {
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";

import { color, font, StatusLine } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { PagePicture } from "./page-picture";
import type { Shown, Studio } from "./studio";

const M = defineMessages("data.pagesView", {
  title: "Pages made of the template",
  record: "Record {n} of {total}",
  page: "Page {n}",
  pageOf: "Page {n} of {total}",
  count: "{count, plural, one {# page} other {# pages}}",
  overset: "Text does not fit",
  none: "No pages yet",
  noneNote:
    "Generate them in the panel on the left. The template stays as it is.",
  noPreview: "Nothing to show yet",
  noPreviewNote: "The preview needs a template with fields and its data.",
  making: "Making the pages…",
  stale:
    "These pages are the ones from before: generate them again to see the template and its data as they are now.",
  all: "All pages",
  previous: "Previous page",
  next: "Next page",
});

/** How wide a page is in the list, and alone. */
const SMALL = 220;
const LARGE = 900;

function Empty({ title, note }: { title: string; note?: string }) {
  return (
    <div style={{ margin: "auto", textAlign: "center", maxWidth: 360 }}>
      <p style={{ fontWeight: 600, margin: "0 0 6px" }}>{title}</p>
      {note && <p style={{ ...quietStyle, margin: 0 }}>{note}</p>}
    </div>
  );
}

function OnePage({
  shown,
  at,
  children,
}: {
  shown: Shown;
  at: number;
  children?: ReactNode;
}): ReactElement {
  const { t } = useStrings();
  const page = shown.pages[at]!;
  const [w, h] = page.sizePt;
  return (
    <div style={oneStyle}>
      {children}
      <div
        style={{
          flex: "1 1 0",
          minHeight: 0,
          width: "100%",
          display: "grid",
          placeItems: "center",
          containerType: "size",
        }}
      >
        {/* As large as fits both ways. */}
        <div style={{ width: `min(100cqw, 100cqh * ${w / h}, ${LARGE}px)` }}>
          <PagePicture
            page={page}
            draw={shown.picture}
            made={shown.key}
            width={LARGE}
            alt={t(M.page, { n: at + 1 })}
          />
        </div>
      </div>
    </div>
  );
}

function AllPages({
  shown,
  onOpen,
}: {
  shown: Shown;
  onOpen(at: number): void;
}): ReactElement {
  const { t } = useStrings();
  const overset = new Set(
    shown.overset.map((record) => shown.pageOfRecord?.[record]),
  );
  return (
    <ul data-data-pages={shown.pages.length} style={gridStyle}>
      {shown.pages.map((page, at) => (
        <li key={page.id}>
          <button
            type="button"
            data-data-page={at + 1}
            onClick={() => onOpen(at)}
            style={pageButtonStyle}
          >
            <PagePicture
              page={page}
              draw={shown.picture}
              made={shown.key}
              width={SMALL}
              alt={t(M.page, { n: at + 1 })}
            />
            <span aria-hidden style={{ ...quietStyle, marginTop: 6 }}>
              {at + 1}
            </span>
            {overset.has(at) && (
              <span style={{ ...quietStyle, color: color.fg }}>
                {t(M.overset)}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function makePagesView(studio: Studio): () => ReactElement {
  function Generated({ shown }: { shown: Shown }): ReactElement {
    const { t } = useStrings();
    const [one, setOne] = useState<number | null>(null);
    const total = shown.pages.length;
    if (one === null || one >= total)
      return <AllPages shown={shown} onOpen={setOne} />;
    return (
      <OnePage shown={shown} at={one}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            type="button"
            className="pg-outline-button"
            data-data-all-pages
            onClick={() => setOne(null)}
          >
            {t(M.all)}
          </button>
          <button
            type="button"
            className="pg-outline-button"
            disabled={one === 0}
            onClick={() => setOne(one - 1)}
          >
            {t(M.previous)}
          </button>
          <button
            type="button"
            className="pg-outline-button"
            disabled={one === total - 1}
            onClick={() => setOne(one + 1)}
          >
            {t(M.next)}
          </button>
          <span style={quietStyle}>{t(M.pageOf, { n: one + 1, total })}</span>
        </div>
      </OnePage>
    );
  }

  function PagesView(): ReactElement {
    const { t } = useStrings();
    const state = useSyncExternalStore(studio.subscribe, studio.get);
    const { step, preview, output, working, stale, records, record } = state;
    const generating = step === "generate";
    const shown = generating ? output : preview;
    return (
      <section
        aria-label={t(M.title)}
        aria-busy={working !== null}
        data-data-pages-view={generating ? "generate" : "preview"}
        style={wrapStyle}
      >
        <p role="status" style={{ ...quietStyle, margin: 0, minHeight: 20 }}>
          {working === "generate" || (working === "preview" && !shown)
            ? t(M.making)
            : shown &&
              (generating
                ? t(M.count, { count: shown.pages.length })
                : records &&
                  t(M.record, { n: record + 1, total: records.total }))}
        </p>
        {generating && shown && stale && (
          <StatusLine tone="warn" attr="data-data-stale">
            {t(M.stale)}
          </StatusLine>
        )}
        {shown ? (
          generating ? (
            <Generated key={shown.key} shown={shown} />
          ) : shown.pages[0] ? (
            <OnePage shown={shown} at={0} />
          ) : null
        ) : (
          working === null && (
            <Empty
              title={t(generating ? M.none : M.noPreview)}
              note={t(generating ? M.noneNote : M.noPreviewNote)}
            />
          )
        )}
      </section>
    );
  }
  return PagesView;
}

const wrapStyle: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
  gap: 10,
  overflow: "auto",
  padding: 16,
  font: `var(--dock-text, 14px)/1.45 ${font.sans}`,
  color: color.fg,
  background: "var(--canvas-surround)",
};
const oneStyle: React.CSSProperties = {
  flex: "1 1 0",
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: 10,
};
const gridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: `repeat(auto-fill, minmax(160px, ${SMALL}px))`,
  justifyContent: "center",
  alignItems: "end",
  gap: 24,
  listStyle: "none",
  margin: 0,
  padding: "8px 0 24px",
};
const pageButtonStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  width: "100%",
  padding: 0,
  border: 0,
  background: "none",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
};
const quietStyle: React.CSSProperties = {
  color: "var(--canvas-surround-fg)",
  fontSize: "var(--dock-text-2, 13px)",
};
