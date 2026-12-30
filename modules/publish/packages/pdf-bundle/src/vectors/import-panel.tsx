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

// File ▸ Import artwork ▸ PDF or AI as vectors… (WP4.12, publish ADR 658; it
// was File ▸ Import ▸ PDF or AI as Vectors…, editor ADR 1248): pick a
// PDF or an Illustrator file, choose its page and which of its boxes, and
// place that page into the open document as native page items in one undo
// step, with a report of what could not be carried exactly. Before anything
// is placed the panel says what the page converts to and what it cannot
// carry (Direct Layout 13.10: a dry run of the reader, `previewVectors`). The panel is this bundle's: it calls the
// reading and the lowering (`inspectPdf`, `placeVectors`) directly, with no
// typed-command hop through the host (the host dialog this replaces was a
// client of those two commands, which stay for scripts and the CLI).

import { useEffect, useState, useSyncExternalStore } from "react";
import type { CSSProperties, ReactElement } from "react";

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import { dataUrl } from "@paged-media/helpers";
import {
  Disclosure,
  FieldSelect,
  StatusLine,
  color,
} from "@paged-media/panel-kit";
import { defineMessages, t, useStrings } from "@paged-media/strings";

import { AS_LABEL, AS_NOTE, BLOCKED, BOX_LABEL, M } from "./import-text";
import { contributeImportBar } from "./import-bar";
import {
  ARRIVE_AS,
  flowView,
  importFlow,
  type FlowNotice,
  type ImportFlow,
} from "./import-flow";
import {
  PPI_MAX,
  PPI_MIN,
  SCALE_MAX,
  SCALE_MIN,
  splitReport,
} from "./import-plan";
import { pagePicture } from "./page-picture";
import { PAGE_BOXES } from "./place";

// The menu's segments stay English (they are identities); the shell shows
// them through these messages. The former segments stay: search reads the
// row's old path through them.
defineMessages("menu", {
  Import: "Import",
  "PDF or AI as Vectors…": "PDF or AI as Vectors…",
  "Import artwork": "Import artwork",
  "PDF or AI as vectors…": "PDF or AI as vectors…",
});
defineMessages("commandCategory", { File: "File" });

export const IMPORT_VECTORS_COMMAND = "media.paged.pdf.command.importVectors";
export const IMPORT_VECTORS_PANEL = "media.paged.pdf.panel.importVectors";
export const IMPORT_VECTORS_MENU_PATH =
  "File/Import artwork/PDF or AI as vectors…";

/** The preview's width in pixels (it is shown smaller; a little extra keeps
 *  it sharp on a dense display). */
const PREVIEW_PX = 360;

/** What the flow says beside its fields, in words. */
export function noticeText(
  notice: FlowNotice,
  say: (
    m: string,
    values?: Readonly<Record<string, string | number>>,
  ) => string,
): string {
  return notice.kind === "reading"
    ? say(M.reading, { name: notice.name })
    : notice.kind === "noPicker"
      ? say(M.noPicker)
      : notice.why;
}

export function makeImportVectorsPanel(
  host: BundleHost,
  // One flow, which the importers hand files to as well (`choosePage`).
  flow: ImportFlow = importFlow(host),
) {
  function ImportVectorsPanel(_props: PanelProps): ReactElement {
    const strings = useStrings();
    const NumericField = host.widgets.NumericField;
    // The placement in progress: one flow, shown here and, while a file is
    // open and not yet placed, on the control bar (Direct Layout 09.70).
    const state = useSyncExternalStore(flow.subscribe, flow.get, flow.get);
    const { file, info, page, text, box, busy, answer, doc } = state;
    const view = flowView(state);
    const { destination, source, scale, size } = view;
    useEffect(() => flow.open(), []);
    const barOpen = info !== null && answer === null;
    useEffect(() => {
      if (!barOpen) return;
      const bar = contributeImportBar(host, flow);
      return () => bar.dispose();
    }, [barOpen]);
    // The source page drawn by the engine, for the file and page it shows.
    const [preview, setPreview] = useState<{
      bytes: Uint8Array;
      page: number;
      url: string | null;
      /** Why there is no picture: the page cannot be drawn (an empty
       *  string), or the error. */
      why: string | null;
    } | null>(null);

    // The chosen source page, drawn once per file and page.
    useEffect(() => {
      const size = info?.pages[page - 1];
      if (!file || !size) return;
      let stale = false;
      void pagePicture(host, file.bytes, page, size, PREVIEW_PX).then(
        (png) => {
          if (stale) return;
          setPreview({
            bytes: file.bytes,
            page,
            url: png ? dataUrl("image/png", png) : null,
            why: png ? null : "",
          });
        },
        (err: unknown) => {
          if (stale) return;
          setPreview({
            bytes: file.bytes,
            page,
            url: null,
            why: err instanceof Error ? err.message : String(err),
          });
        },
      );
      return () => {
        stale = true;
      };
    }, [file, info, page]);

    const blocked = view.blocked ? strings.t(BLOCKED[view.blocked]) : null;
    const artwork = state.as === "artwork";
    const message = state.notice
      ? noticeText(state.notice, (m, v) => strings.t(m, v))
      : null;

    const report = answer ? splitReport(answer.losses) : null;

    // The dry run (the flow runs it): what the chosen page and box convert
    // to on the chosen page, before anything is placed.
    const { dryKey, dryRun } = view;
    const exceptions = dryRun?.result
      ? splitReport(dryRun.result.losses).losses
      : [];
    const shown =
      preview && file && preview.bytes === file.bytes && preview.page === page
        ? preview
        : null;

    return (
      <div
        data-pdf-vectors-panel=""
        style={{ padding: 12, fontSize: "var(--dock-text-2, 13px)" }}
      >
        <p style={{ margin: "0 0 10px" }}>{strings.t(M.intro)}</p>
        <div style={rowStyle}>
          <button
            type="button"
            data-pdf-vectors-choose=""
            onClick={() => void flow.choose()}
          >
            {strings.t(M.choose)}
          </button>
          <span data-pdf-vectors-file="">{file?.name ?? ""}</span>
        </div>
        {info && source ? (
          <>
            <section data-pdf-vectors-group="as" style={groupStyle}>
              <h3 className="pg-panel-heading">{strings.t(M.arriveAs)}</h3>
              <FieldSelect
                data-pdf-vectors-as=""
                aria-label={strings.t(M.arriveAs)}
                value={state.as}
                onChange={(e) =>
                  flow.setAs(
                    ARRIVE_AS.find((a) => a === e.currentTarget.value) ??
                      "artwork",
                  )
                }
              >
                {ARRIVE_AS.map((a) => (
                  <option key={a} value={a}>
                    {strings.t(AS_LABEL[a])}
                  </option>
                ))}
              </FieldSelect>
              <p
                data-pdf-vectors-as-note=""
                style={{ margin: "6px 0 0", color: color.mutedFg }}
              >
                {strings.t(AS_NOTE[state.as])}
              </p>
              {state.as === "pixels" ? (
                <div className="pg-field" data-pdf-vectors-ppi="">
                  <span className="pg-field-name">
                    {strings.t(M.resolution)}
                  </span>
                  <NumericField
                    value={state.ppi}
                    suffix="ppi"
                    min={PPI_MIN}
                    max={PPI_MAX}
                    precision={0}
                    ariaLabel={strings.t(M.resolution)}
                    onCommit={(v) => flow.setPpi(v)}
                    onClear={() => flow.setPpi(null)}
                  />
                </div>
              ) : null}
            </section>
            <section data-pdf-vectors-group="source" style={groupStyle}>
              <h3 className="pg-panel-heading">{strings.t(M.sourcePage)}</h3>
              <label className="pg-field">
                <span className="pg-field-name">{strings.t(M.page)}</span>
                <FieldSelect
                  data-pdf-vectors-page=""
                  aria-label={strings.t(M.sourcePage)}
                  value={page}
                  onChange={(e) => flow.setPage(Number(e.currentTarget.value))}
                >
                  {info.pages.map((_, i) => (
                    <option key={i} value={i + 1}>
                      {strings.t(M.pageOf, {
                        page: i + 1,
                        count: info.pages.length,
                      })}
                    </option>
                  ))}
                </FieldSelect>
              </label>
              <div style={rowStyle} data-pdf-vectors-source-size="">
                <span style={labelStyle}>{strings.t(M.sourceSize)}</span>
                <NumericField
                  value={source.width_pt}
                  length
                  precision={1}
                  disabled
                  ariaLabel={strings.t(M.width)}
                />
                <span aria-hidden="true">×</span>
                <NumericField
                  value={source.height_pt}
                  length
                  precision={1}
                  disabled
                  ariaLabel={strings.t(M.height)}
                />
              </div>
              {artwork ? (
                <label className="pg-field">
                  <span className="pg-field-name">{strings.t(M.pageBox)}</span>
                  <FieldSelect
                    data-pdf-vectors-box=""
                    aria-label={strings.t(M.pageBox)}
                    value={box}
                    onChange={(e) =>
                      flow.setBox(
                        PAGE_BOXES.find((b) => b === e.currentTarget.value) ??
                          "crop",
                      )
                    }
                  >
                    {PAGE_BOXES.map((b) => (
                      <option key={b} value={b}>
                        {strings.t(BOX_LABEL[b])}
                      </option>
                    ))}
                  </FieldSelect>
                </label>
              ) : null}
              {info.format === "ai" && artwork ? (
                <p
                  data-pdf-vectors-ai=""
                  style={{ margin: "6px 0 0", color: color.mutedFg }}
                >
                  {strings.t(M.ai)}
                </p>
              ) : null}
            </section>
            <section data-pdf-vectors-group="placement" style={groupStyle}>
              <h3 className="pg-panel-heading">{strings.t(M.placement)}</h3>
              <label className="pg-field">
                <span className="pg-field-name">{strings.t(M.page)}</span>
                <FieldSelect
                  data-pdf-vectors-target=""
                  aria-label={strings.t(M.destination)}
                  value={destination?.id ?? ""}
                  disabled={doc.pages.length === 0}
                  onChange={(e) => flow.setTarget(e.currentTarget.value)}
                >
                  {doc.pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {strings.t(M.destinationOption, { name: p.name })}
                    </option>
                  ))}
                </FieldSelect>
              </label>
              <div className="pg-field" data-pdf-vectors-scale="">
                <span className="pg-field-name">{strings.t(M.scale)}</span>
                <NumericField
                  value={scale}
                  suffix="%"
                  min={SCALE_MIN}
                  max={SCALE_MAX}
                  precision={1}
                  ariaLabel={strings.t(M.scale)}
                  onCommit={(v) => flow.setScale(v)}
                  // A blank scale stays blank, and Place waits for one.
                  onClear={() => flow.setScale(null)}
                />
              </div>
              <div style={rowStyle} data-pdf-vectors-final-size="">
                <span style={labelStyle}>{strings.t(M.finalSize)}</span>
                <NumericField
                  value={size?.widthPt ?? null}
                  length
                  precision={1}
                  disabled
                  ariaLabel={strings.t(M.width)}
                />
                <span aria-hidden="true">×</span>
                <NumericField
                  value={size?.heightPt ?? null}
                  length
                  precision={1}
                  disabled
                  ariaLabel={strings.t(M.height)}
                />
              </div>
            </section>
            {artwork ? (
              <section data-pdf-vectors-group="text" style={groupStyle}>
                <h3 className="pg-panel-heading">
                  {strings.t(M.textHandling)}
                </h3>
                <FieldSelect
                  data-pdf-vectors-text=""
                  aria-label={strings.t(M.textHandling)}
                  value={text}
                  onChange={(e) =>
                    flow.setText(
                      e.currentTarget.value === "outlines"
                        ? "outlines"
                        : "frames",
                    )
                  }
                >
                  <option value="frames">{strings.t(M.textFrames)}</option>
                  <option value="outlines">{strings.t(M.textOutlines)}</option>
                </FieldSelect>
                <p
                  data-pdf-vectors-outline-note=""
                  style={{ margin: "6px 0 0", color: color.mutedFg }}
                >
                  {strings.t(M.outlineNote)}
                </p>
              </section>
            ) : null}
            <figure data-pdf-vectors-preview="" style={figureStyle}>
              <figcaption style={headStyle}>{strings.t(M.preview)}</figcaption>
              {destination && size ? (
                <div
                  data-pdf-vectors-preview-page=""
                  style={{
                    ...pageBox,
                    aspectRatio: `${destination.size[0]} / ${destination.size[1]}`,
                  }}
                >
                  {shown?.url ? (
                    <img
                      src={shown.url}
                      alt={strings.t(M.previewAlt, {
                        page,
                        scale: scale ?? "",
                        target: destination.name,
                      })}
                      style={{
                        position: "absolute",
                        width: `${(size.widthPt / destination.size[0]) * 100}%`,
                        height: `${(size.heightPt / destination.size[1]) * 100}%`,
                        left: `${(1 - size.widthPt / destination.size[0]) * 50}%`,
                        top: `${(1 - size.heightPt / destination.size[1]) * 50}%`,
                        objectFit: "fill",
                        boxShadow: "0 0 0 1px var(--pg-border)",
                      }}
                    />
                  ) : null}
                </div>
              ) : null}
              <span
                data-pdf-vectors-preview-state=""
                role="status"
                style={{ color: color.mutedFg }}
              >
                {!shown
                  ? strings.t(M.previewReading)
                  : shown.why === null
                    ? ""
                    : shown.why === ""
                      ? strings.t(M.previewNone)
                      : strings.t(M.previewFailed, { why: shown.why })}
              </span>
            </figure>
            {dryKey ? (
              <section
                data-pdf-vectors-dry-run={
                  dryRun ? (dryRun.result ? "ready" : "failed") : "checking"
                }
                style={groupStyle}
              >
                {!dryRun ? (
                  <p style={{ margin: 0, color: color.mutedFg }}>
                    {strings.t(M.checking)}
                  </p>
                ) : dryRun.result ? (
                  <>
                    <div style={rowStyle}>
                      <span style={labelStyle}>{strings.t(M.converted)}</span>
                      <span
                        data-pdf-vectors-paths={dryRun.result.counts.paths}
                        style={{ fontVariantNumeric: "tabular-nums" }}
                      >
                        {dryRun.result.counts.paths}
                      </span>
                    </div>
                    <p
                      data-pdf-vectors-exceptions={exceptions.length}
                      style={{ margin: "4px 0" }}
                    >
                      {exceptions.length
                        ? strings.t(M.exceptions, { count: exceptions.length })
                        : strings.t(M.exact)}
                    </p>
                    {exceptions.length > 0 ? (
                      <Disclosure
                        summary={strings.t(M.details, {
                          count: exceptions.length,
                        })}
                        data-pdf-vectors-details=""
                      >
                        <ul style={listStyle}>
                          {exceptions.map((l) => (
                            <li
                              key={l.code}
                              data-pdf-vectors-exception={l.code}
                            >
                              {l.message}
                            </li>
                          ))}
                        </ul>
                      </Disclosure>
                    ) : null}
                  </>
                ) : null}
              </section>
            ) : null}
          </>
        ) : null}
        {answer && report ? (
          <div data-pdf-vectors-report="">
            <p style={{ margin: "8px 0 4px" }}>
              {report.losses.length
                ? strings.t(M.placed, { count: report.losses.length })
                : strings.t(M.placedClean)}
            </p>
            {report.losses.length ? (
              <>
                <h3
                  className="pg-panel-heading"
                  data-pdf-vectors-losses-count=""
                >
                  {strings.t(M.losses, { count: report.losses.length })}
                </h3>
                <ul data-pdf-vectors-losses="" style={listStyle}>
                  {report.losses.map((l) => (
                    <li key={l.code} data-pdf-vectors-loss={l.code}>
                      {l.message}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {report.notes.length ? (
              <Disclosure
                summary={strings.t(M.notes, { count: report.notes.length })}
                data-pdf-vectors-notes=""
              >
                <ul style={listStyle}>
                  {report.notes.map((l) => (
                    <li key={l.code} data-pdf-vectors-note={l.code}>
                      {l.message}
                    </li>
                  ))}
                </ul>
              </Disclosure>
            ) : null}
          </div>
        ) : null}
        <StatusLine tone="error" attr="data-pdf-vectors-problem">
          {message ?? (info && !answer ? blocked : null)}
        </StatusLine>
        <div style={{ ...rowStyle, justifyContent: "flex-end", marginTop: 12 }}>
          <button
            type="button"
            data-pdf-vectors-reset=""
            onClick={() => {
              flow.reset();
              setPreview(null);
            }}
          >
            {strings.t(M.cancel)}
          </button>
          {answer ? null : (
            <button
              type="button"
              data-pdf-vectors-place=""
              disabled={!info || busy || blocked !== null}
              onClick={() => void flow.place()}
            >
              {strings.t(busy ? M.placing : artwork ? M.place : M.placePage)}
            </button>
          )}
        </div>
      </div>
    );
  }
  return ImportVectorsPanel;
}

const rowStyle = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  margin: "6px 0",
} as const;

const labelStyle = { minWidth: 80, color: color.mutedFg } as const;

const groupStyle: CSSProperties = { margin: "0 0 10px" };

const headStyle: CSSProperties = {
  margin: "0 0 4px",
  fontSize: "var(--dock-text-2, 13px)",
  fontWeight: 600,
};

const listStyle: CSSProperties = { margin: 0, paddingLeft: 16 };

const figureStyle: CSSProperties = {
  margin: "0 0 10px",
  display: "flex",
  flexDirection: "column",
  gap: 4,
};

/** The destination page, drawn to scale; the source sits on it as placed. */
const pageBox: CSSProperties = {
  position: "relative",
  width: "100%",
  maxWidth: 240,
  background: "#ffffff",
  border: "1px solid var(--pg-border)",
  overflow: "hidden",
};

/** The command, its File ▸ Import row and the panel it opens. */
export function contributeImportVectors(
  host: BundleHost,
  flow: ImportFlow = importFlow(host),
) {
  const subs = [
    host.contribute.panel({
      id: IMPORT_VECTORS_PANEL,
      title: t(M.title),
      component: makeImportVectorsPanel(host, flow),
      defaultDock: "right",
    }),
    host.contribute.command({
      id: IMPORT_VECTORS_COMMAND,
      title: t(M.command),
      category: "File",
      handler: () => {
        if (host.supports("shell.openPanel@1"))
          host.shell.openPanel(IMPORT_VECTORS_PANEL);
      },
    }),
    host.contribute.menu({
      path: IMPORT_VECTORS_MENU_PATH,
      command: IMPORT_VECTORS_COMMAND,
      // The host's place section, after File ▸ Import artwork ▸ SVG….
      group: "place",
      order: 41.5,
      formerPaths: ["File/Import/PDF or AI as Vectors…"],
    }),
  ];
  return {
    dispose() {
      for (const s of subs) s.dispose();
    },
  };
}
