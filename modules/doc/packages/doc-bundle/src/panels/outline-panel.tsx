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

// The paged.doc outline/styles panel — the real surface over the RETAINED
// LoweredDoc: document summary, heading/table outline, synthesized styles +
// minted swatches, every ADR-007 diagnostic (footnotes, headers/footers,
// frozen fields, styled-only anchors), and save-back readiness.
//
// Outline headings navigate: a click takes the user to the heading in the
// placed story (`host.viewport.revealText`); on a host without that door
// the rows are display-only. Display-only glue: all values come from the
// engine's already-computed lowering; derivations live in outline-model.ts
// (pure, unit-tested). No DOCX semantics here (CLAUDE.md hard rule).

import type { DockEdge, PanelProps } from "@paged-media/plugin-api";
import { StickyBar } from "@paged-media/panel-kit";
import { lossDiagnosticSeverity } from "@paged-media/plugin-sdk";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { t as tActive, useStrings } from "@paged-media/strings";
import * as React from "react";

import { OUTLINE } from "../messages.js";
import { styleLabel } from "../word/format.js";

import {
  OUTLINE_CAP,
  exportLimits,
  headingOccurrence,
  outlineEntries,
  type DocPanelNotice,
  sortedDiagnostics,
  summarize,
  type DocStore,
  styleDisplayName,
} from "./outline-model.js";

export interface PanelDescriptor {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: DockEdge;
  icon: string;
}

export interface OutlinePanelActions {
  /** Pick a .docx and insert it into the current document. */
  insert: () => void;
  /** False when the host has no file picker (the button is disabled). */
  canInsert: () => boolean;
  selectFrame: (frameId: unknown) => void;
  /** Take the user to a heading (its text and which repeat of that text it
   *  is). Absent → the host cannot navigate, and headings are plain rows.
   *  Resolves false when the heading is not on the page any more. */
  revealHeading?: (text: string, occurrence: number) => Promise<boolean>;
  /** The printed folio of the page in view (after a heading is shown). */
  pageInView?: () => Promise<string | null>;
  /** Save the open document as a Paged copy; absent without a save door. */
  saveCopy?: () => Promise<boolean>;
}

/** "First occurrence" … for a heading whose words repeat. */
const OCCURRENCE = [
  OUTLINE.occurrenceFirst,
  OUTLINE.occurrenceSecond,
  OUTLINE.occurrenceThird,
];

/** The menu's verb, used everywhere a document is placed (a message key). */
export const INSERT_LABEL = OUTLINE.insert;
/** Why the insert button is disabled (a message key). */
export const NO_PICKER_REASON = OUTLINE.noPicker;
/** Rows shown before a list collapses behind "Show all". */
export const LIST_CAP = 12;
/** Diagnostics are long sentences: fewer of them before "Show all". */
export const DIAGNOSTICS_CAP = 6;

const muted = "var(--pg-muted-fg)";
const section: React.CSSProperties = { marginTop: 14 };
const h4: React.CSSProperties = {
  margin: "0 0 4px",
  fontSize: "var(--dock-text, 14px)",
  fontWeight: 600,
  color: muted,
};
const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "1px 0",
  minWidth: 0,
};
const ellipsis: React.CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  minWidth: 0,
};
const note: React.CSSProperties = {
  color: muted,
  fontSize: "var(--dock-text, 14px)",
  margin: 0,
};
/** A dot + text row. Grid, not flex: the host wraps overflowing flex rows,
 *  which would put a long message on a line of its own under its dot. */
const dotRow: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "7px minmax(0, 1fr)",
  columnGap: 6,
  alignItems: "start",
  fontSize: "var(--dock-text, 14px)",
  padding: "1px 0",
};
/** Long engine messages: three lines, the full text on hover. */
const clamp3: React.CSSProperties = {
  display: "-webkit-box",
  WebkitLineClamp: 3,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
  overflowWrap: "anywhere",
};

const SEVERITY: Record<
  DocPanelNotice["severity"],
  { color: string; label: string }
> = {
  error: { color: "var(--status-error)", label: OUTLINE.error },
  warning: { color: "var(--status-review)", label: OUTLINE.warning },
  info: { color: "var(--status-info)", label: OUTLINE.note },
};

/** A status dot (CSS, not a text glyph) with its severity as the label. */
function SeverityDot({ severity }: { severity: DocPanelNotice["severity"] }) {
  const { t } = useStrings();
  const s = SEVERITY[severity];
  return (
    <span
      role="img"
      aria-label={t(s.label)}
      title={t(s.label)}
      style={{
        width: 7,
        height: 7,
        marginTop: 6,
        borderRadius: "50%",
        background: s.color,
      }}
    />
  );
}

function Notice({ notice }: { notice: DocPanelNotice }) {
  return (
    <div
      role="status"
      data-doc-notice={notice.severity}
      style={{ ...dotRow, margin: "0 0 8px" }}
    >
      <SeverityDot severity={notice.severity} />
      <span>{notice.message}</span>
    </div>
  );
}

function InsertButton({
  actions,
  style,
}: {
  actions: OutlinePanelActions;
  style?: React.CSSProperties;
}) {
  const { t } = useStrings();
  const can = actions.canInsert();
  return (
    <button
      type="button"
      data-doc-insert
      style={style}
      disabled={!can}
      title={t(can ? OUTLINE.insertTitle : NO_PICKER_REASON)}
      onClick={() => actions.insert()}
    >
      {t(INSERT_LABEL)}
    </button>
  );
}

/** A list that shows its first `LIST_CAP` rows and a toggle for the rest. */
function CappedList<T>({
  items,
  noun,
  render,
  cap = LIST_CAP,
}: {
  items: readonly T[];
  /** The "Show all" message, with `{count}`. */
  noun: string;
  render: (item: T, index: number) => React.ReactNode;
  cap?: number;
}) {
  const { t } = useStrings();
  const [all, setAll] = React.useState(false);
  const shown = all ? items : items.slice(0, cap);
  return (
    <>
      {shown.map(render)}
      {items.length > cap && (
        <button
          type="button"
          data-doc-show-all
          style={{ marginTop: 4 }}
          onClick={() => setAll((v) => !v)}
        >
          {all ? t(OUTLINE.showFewer) : t(noun, { count: items.length })}
        </button>
      )}
    </>
  );
}

const header: React.CSSProperties = {
  background: "var(--pg-panel, var(--pg-bg, #ffffff))",
  paddingBottom: 6,
};
const warnLine: React.CSSProperties = {
  fontSize: "var(--dock-text, 14px)",
  color: "var(--pg-warning-fg, #953912)",
};

export function makeOutlinePanel(
  store: DocStore,
  actions: OutlinePanelActions,
): PanelDescriptor {
  const Component: React.FC<PanelProps> = () => {
    // The store as a render value (react-live, editor ADR 229): a new view
    // after every change, so the document and the notice are read again.
    const { t } = useStrings();
    const live = useLive(store, subscribeOf);
    const doc = live.get();
    const notice = live.notice();
    // Direct Layout 26.01 — the heading search, and where the last heading
    // shown landed.
    const [query, setQuery] = React.useState("");
    const [landed, setLanded] = React.useState<{
      index: number;
      folio: string | null;
    } | null>(null);
    const [open, setOpen] = React.useState<ReadonlySet<number>>(new Set());

    if (!doc) {
      return (
        <div
          style={{ padding: 12, fontSize: "var(--dock-text, 14px)" }}
          data-doc-panel="empty"
        >
          {notice && <Notice notice={notice} />}
          <p
            style={{
              ...note,
              fontSize: "var(--dock-text, 14px)",
              marginBottom: 8,
            }}
          >
            {t(OUTLINE.empty)}
          </p>
          <InsertButton actions={actions} />
        </div>
      );
    }

    const { ir } = doc;
    const summary = summarize(ir);
    const outline = outlineEntries(ir);
    const diagnostics = sortedDiagnostics(ir);
    const saveBackLive = doc.storyId != null;
    const limits = exportLimits(ir);
    const counts = [
      t(OUTLINE.paragraphs, { count: summary.paragraphs }),
      summary.tables > 0 ? t(OUTLINE.tables, { count: summary.tables }) : null,
      summary.images > 0 ? t(OUTLINE.images, { count: summary.images }) : null,
      summary.hyperlinks > 0
        ? t(OUTLINE.links, { count: summary.hyperlinks })
        : null,
    ].filter(Boolean);

    return (
      <div
        style={{
          padding: 12,
          fontSize: "var(--dock-text, 14px)",
          lineHeight: 1.5,
        }}
        data-doc-panel="ready"
      >
        {notice && <Notice notice={notice} />}
        {/* Document — the filename with what export does beside it, kept
            in view while the outline scrolls (Direct Layout 26.01). */}
        <StickyBar style={header} data-doc-header>
          <div style={rowStyle}>
            <strong style={{ flex: 1, ...ellipsis }} title={doc.fileName}>
              {doc.fileName}
            </strong>
            {doc.frameId != null && (
              <button
                type="button"
                data-doc-select-frame
                title={t(OUTLINE.selectFrameTitle)}
                onClick={() => actions.selectFrame(doc.frameId)}
              >
                {t(OUTLINE.selectFrame)}
              </button>
            )}
          </div>
          <div style={note} data-doc-summary>
            {counts.join(" · ")}
          </div>
          <div style={note}>{summary.pageLine}</div>
          {/* Saving back to Word: what export writes back, and what it
              keeps from the original instead (approximated here, not
              shown here, refused at export). */}
          <div role="group" aria-label={t(OUTLINE.savingBack)} data-doc-export>
            <div
              data-doc-readiness={saveBackLive ? "live" : "verbatim"}
              role={saveBackLive ? undefined : "status"}
              style={saveBackLive ? note : warnLine}
            >
              {t(saveBackLive ? OUTLINE.live : OUTLINE.keepsOriginal)}
              {!saveBackLive && actions.saveCopy ? (
                <button
                  type="button"
                  data-doc-save-copy
                  onClick={() => void actions.saveCopy!()}
                  style={{ marginLeft: 6 }}
                >
                  {t(OUTLINE.saveCopy)}
                </button>
              ) : null}
            </div>
            {saveBackLive ? (
              <div style={note} data-doc-export-limits>
                {t(
                  limits.approximated > 0 && limits.omitted > 0
                    ? OUTLINE.limitsBoth
                    : limits.approximated > 0
                      ? OUTLINE.limitsApproximated
                      : limits.omitted > 0
                        ? OUTLINE.limitsOmitted
                        : OUTLINE.limitsNone,
                  limits,
                )}{" "}
                {t(OUTLINE.limitsSkips)}
              </div>
            ) : null}
          </div>
        </StickyBar>
        <InsertButton actions={actions} style={{ marginTop: 8 }} />

        {/* Outline */}
        <div style={section} data-doc-outline>
          <h4 className="pg-panel-heading">{t(OUTLINE.headings)}</h4>
          {outline.some((e) => e.kind === "heading") ? (
            <input
              type="search"
              data-doc-outline-search
              value={query}
              placeholder={t(OUTLINE.findHeading)}
              aria-label={t(OUTLINE.findHeading)}
              onChange={(e) => setQuery(e.currentTarget.value)}
              className="pg-input"
              style={{ width: "100%", margin: "4px 0" }}
            />
          ) : null}
          {outline.length === 0 ? (
            <p style={note}>{t(OUTLINE.noHeadings)}</p>
          ) : (
            outline.map((entry, i) => {
              const q = query.trim().toLowerCase();
              if (
                q !== "" &&
                (entry.kind !== "heading" ||
                  !entry.text.toLowerCase().includes(q))
              )
                return null;
              const occurrence =
                entry.kind === "heading" ? headingOccurrence(outline, i) : 0;
              const repeated =
                entry.kind === "heading" &&
                outline.some(
                  (e, j) =>
                    j !== i &&
                    e.kind === "heading" &&
                    e.text.trim() === entry.text.trim(),
                );
              const which = repeated
                ? OCCURRENCE[occurrence]
                  ? t(OCCURRENCE[occurrence]!)
                  : t(OUTLINE.occurrenceN, { n: occurrence + 1 })
                : null;
              return (
                <div
                  key={i}
                  data-doc-outline-entry={entry.kind}
                  style={{
                    ...rowStyle,
                    paddingLeft:
                      entry.kind === "heading" ? (entry.level - 1) * 12 : 0,
                    fontSize: "var(--dock-text, 14px)",
                  }}
                >
                  {entry.kind === "heading" && actions.revealHeading ? (
                    <button
                      type="button"
                      data-doc-outline-reveal={i}
                      title={t(OUTLINE.goTo, { text: entry.text })}
                      aria-label={
                        which ? `${entry.text} · ${which}` : entry.text
                      }
                      onClick={() => {
                        void actions.revealHeading!(
                          entry.text,
                          occurrence,
                        ).then(async (ok) => {
                          if (ok)
                            setLanded({
                              index: i,
                              folio: (await actions.pageInView?.()) ?? null,
                            });
                          if (!ok) {
                            store.setNotice({
                              severity: "info",
                              message: t(OUTLINE.notOnPage, {
                                text: entry.text,
                              }),
                            });
                          }
                        });
                      }}
                      style={{
                        ...ellipsis,
                        display: "block",
                        width: "100%",
                        textAlign: "left",
                        background: "transparent",
                        border: "none",
                        padding: 0,
                        color: "inherit",
                        font: "inherit",
                        cursor: "pointer",
                      }}
                    >
                      {entry.text}
                      {which ? (
                        <span style={{ color: muted }}> · {which}</span>
                      ) : null}
                      {landed?.index === i && landed.folio ? (
                        <span data-doc-outline-landed style={{ color: muted }}>
                          {" "}
                          · {t(OUTLINE.shownOn, { page: landed.folio })}
                        </span>
                      ) : null}
                    </button>
                  ) : entry.kind === "heading" ? (
                    <span style={ellipsis} title={entry.text}>
                      {entry.text}
                    </span>
                  ) : (
                    <span style={{ color: muted }}>
                      {t(OUTLINE.table, { rows: entry.rows, cols: entry.cols })}
                    </span>
                  )}
                </div>
              );
            })
          )}
          {outline.length >= OUTLINE_CAP && (
            <p style={{ ...note, marginTop: 4 }}>
              {t(OUTLINE.showingFirst, { count: OUTLINE_CAP })}
            </p>
          )}
        </div>

        {/* Styles + swatches */}
        <details style={section} data-doc-styles>
          <summary style={h4}>
            {t(OUTLINE.stylesAndColors, { count: ir.styles.length })}
          </summary>
          {ir.styles.length === 0 && <p style={note}>{t(OUTLINE.noStyles)}</p>}
          <CappedList
            items={ir.styles}
            noun={OUTLINE.showAllStyles}
            render={(s) => (
              <div
                key={s.id}
                data-doc-style-row
                style={{ ...rowStyle, fontSize: "var(--dock-text, 14px)" }}
              >
                <span
                  style={{ ...ellipsis, flex: 1 }}
                  title={styleLabel({ selfId: s.id, name: s.name })}
                >
                  {styleLabel({ selfId: s.id, name: s.name })}
                </span>
                <span
                  style={{
                    ...ellipsis,
                    flex: "none",
                    maxWidth: "50%",
                    color: muted,
                    fontSize: "var(--dock-text-2, 13px)",
                  }}
                >
                  {t(
                    s.collection === "paragraph"
                      ? OUTLINE.paragraphStyle
                      : OUTLINE.characterStyle,
                  )}
                  {s.basedOn
                    ? t(OUTLINE.basedOn, {
                        name: styleDisplayName(s.basedOn, ir.styles),
                      })
                    : ""}
                </span>
              </div>
            )}
          />
          {ir.swatches.length > 0 && (
            <div style={{ ...rowStyle, flexWrap: "wrap", marginTop: 6 }}>
              {ir.swatches.map((sw) => (
                <span
                  key={sw.id}
                  data-doc-swatch
                  title={sw.name}
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: 3,
                    border: "1px solid var(--pg-border)",
                    // Swatch CONTENT colour: literal by design.
                    background: `rgb(${sw.value.join(",")})`,
                  }}
                />
              ))}
            </div>
          )}
        </details>

        {/* Import details — what the lowering could not carry (ADR-007),
            behind their count; a long one opens by keyboard. */}
        <details style={section} data-doc-diagnostics>
          <summary style={h4}>
            {t(OUTLINE.importDetails, { count: diagnostics.length })}
          </summary>
          {diagnostics.length === 0 ? (
            <p style={note}>{t(OUTLINE.allCarried)}</p>
          ) : (
            <CappedList
              items={diagnostics}
              noun={OUTLINE.showAllDiagnostics}
              cap={DIAGNOSTICS_CAP}
              render={(d, i) => (
                <div key={i} data-doc-diagnostic={d.severity} style={dotRow}>
                  <SeverityDot severity={lossDiagnosticSeverity(d.severity)} />
                  <button
                    type="button"
                    aria-expanded={open.has(i)}
                    data-doc-diagnostic-toggle={i}
                    onClick={() => {
                      const next = new Set(open);
                      if (next.has(i)) next.delete(i);
                      else next.add(i);
                      setOpen(next);
                    }}
                    style={{
                      ...(open.has(i) ? null : clamp3),
                      textAlign: "left",
                      background: "transparent",
                      border: "none",
                      padding: 0,
                      color: "inherit",
                      font: "inherit",
                      cursor: "pointer",
                    }}
                  >
                    {d.message}
                  </button>
                </div>
              )}
            />
          )}
        </details>
      </div>
    );
  };
  // U9 — the tab says what the panel IS ("Document outline"); the owning
  // bundle ("paged.doc") is carried by the host-stamped `source` provenance.
  return {
    title: tActive(OUTLINE.title),
    component: Component,
    defaultDock: "right",
    icon: "panel-outline",
  };
}
