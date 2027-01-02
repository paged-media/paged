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
// The pages a workbook prints, in the place of its cells (sheet ADR 548):
// one page at a time, drawn by the engine as the PDF has it, and how the
// sheet on it is printed beside it.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
} from "react";

import type { BundleHost, ViewPdfFile } from "@paged-media/plugin-api";
import { FieldSelect } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type { GridSelection } from "../../../sheet-host-model/src";
import type { PrintPage, PrintScope } from "../engine-print";
import { PRINT } from "../messages";
import { areaA1, printFileName, writePdf, type PrintRun } from "../printing";
import type { WorkbookSession } from "../session";
import { frameCanvas } from "./frame-cells";
import { NoDisplay } from "./no-display";
import { PrintSettings, settingRow } from "./print-settings";
import { useSessionView, type SurfaceLink } from "./surface-link";
import { useAreaSize, useViewCanvas } from "./view-canvas";
import { useWorksheetUi, type WorksheetUi } from "./worksheet-ui";

type What = "sheet" | "selection" | "workbook";

/** Around the page, in CSS pixels. */
const AROUND = 24;
/** A page is shown at most this large: pixels for each point. */
const LARGEST = 2;

const bar: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "6px 10px",
  flexShrink: 0,
  borderBottom: "1px solid var(--pg-border, #c9c9c4)",
};
const OUTLINE = "pg-outline-button";
const PRIMARY = "pg-outline-button pg-primary-button";

function scopeOf(
  what: What,
  sheet: number | null,
  areas: readonly GridSelection[],
): PrintScope {
  if (what === "workbook" || sheet === null) return {};
  return what === "sheet" ? { sheet } : { sheet, ranges: areas.map(areaA1) };
}

/** The run as it is at `revision` of the workbook. */
const runOf = (
  session: WorkbookSession,
  scope: PrintScope,
  _revision: number,
): PrintRun => session.printRun(scope);

/** Write the PDF and hand it on; what goes wrong is said. */
async function deliver(
  host: BundleHost,
  session: WorkbookSession,
  scope: PrintScope,
  {
    file,
    action,
    words,
    written,
    use,
  }: {
    file: string | null;
    action: string;
    words: { failed: string; notHere(names: readonly string[]): string };
    written(pages: number): boolean;
    use(pdf: ViewPdfFile, name: string): Promise<unknown>;
  },
): Promise<void> {
  const name = printFileName(file);
  const report = { action, documentChanged: false, prominent: true };
  try {
    const pdf = await writePdf(host, session, scope, {
      title: name.replace(/\.pdf$/, ""),
      file: file ?? undefined,
      written,
    });
    if (!pdf) return;
    await use(pdf, name);
    if (pdf.missingFaces.length > 0)
      host.notify({
        ...report,
        outcome: "success",
        title: words.notHere(pdf.missingFaces),
        key: "sheet.print.fonts",
      });
  } catch (err) {
    host.notify({
      ...report,
      outcome: "recoverable-failure",
      reason: words.failed,
      detail: err instanceof Error ? err.message : String(err),
      key: "sheet.print",
    });
  }
}

export function PrintPreview({
  host,
  session,
  ui,
  link,
}: {
  host: BundleHost;
  session: WorkbookSession;
  ui: WorksheetUi;
  link: SurfaceLink;
}) {
  const { t } = useStrings();
  const now = useSessionView(session, () => ({
    revision: session.editRevision(),
    sheet: session.state().activeSheet,
    file: session.state().fileName,
    areas: session.selectionAreas(),
    names: session.sheets().map((s) => [s.id, s.name] as const),
  }));
  const [what, setWhat] = useState<What>("sheet");
  const [at, setAt] = useState(0);
  const [written, setWritten] = useState<number | null>(null);
  const stopped = useRef(false);
  const { printing } = useWorksheetUi(ui);
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    root.current
      ?.querySelector<HTMLElement>(`[data-print-aim="${printing}"]`)
      ?.focus({ preventScroll: true });
  }, [printing]);

  /** The control a command opens the pages at: focus comes back to it. */
  const aimed = (aim: typeof printing) => ({
    "data-print-aim": aim,
    "data-document-field": aim === printing ? "" : undefined,
  });

  const scope = scopeOf(what, now.sheet, now.areas);
  const { pages, refused } = runOf(session, scope, now.revision);
  const index = Math.min(at, Math.max(0, pages.length - 1));
  const page = pages[index];
  const sheet = page?.sheet ?? now.sheet;
  const nameOf = (id: number | null) =>
    now.names.find(([other]) => other === id)?.[1] ?? "";
  const shown = {
    page: index + 1,
    count: pages.length,
    sheet: nameOf(sheet),
  };
  const go = (to: number) => setAt(Math.max(0, Math.min(pages.length - 1, to)));
  const writing = written !== null;
  // Said, not switched off: a button that goes takes the focus with it.
  const idle = writing || !page;
  const make = (
    action: string,
    use: (pdf: ViewPdfFile, name: string) => Promise<unknown>,
  ) => {
    if (idle) return;
    stopped.current = false;
    setWritten(0);
    void deliver(host, session, scope, {
      file: now.file,
      action,
      words: {
        failed: t(PRINT.failed),
        notHere: (names) =>
          t(PRINT.notHere, { count: names.length, names: names.join(", ") }),
      },
      written(pagesDone) {
        setWritten(pagesDone);
        return !stopped.current;
      },
      use,
    }).then(() => setWritten(null));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") ui.print(null);
    else if (inField(e.target)) return;
    else if (e.key === "PageDown") go(index + 1);
    else if (e.key === "PageUp") go(index - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(pages.length - 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={root}
      // A press beside the controls keeps the keys here.
      tabIndex={-1}
      role="region"
      aria-label={t(PRINT.title)}
      data-testid="sheet-print"
      onKeyDown={onKeyDown}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 6,
        display: "grid",
        gridTemplateRows: "auto minmax(0, 1fr)",
        background: "var(--pg-bg, #ffffff)",
        color: "var(--pg-fg, #1a1a1a)",
        font: "12px var(--font-sans, sans-serif)",
        outline: "none",
      }}
    >
      <div style={bar}>
        <button
          type="button"
          className={OUTLINE}
          onClick={() => ui.print(null)}
        >
          {t(PRINT.close)}
        </button>
        <span style={{ flex: 1 }} />
        {writing ? (
          <>
            <span role="status">
              {t(PRINT.written, { done: written, count: pages.length })}
            </span>
            <button
              type="button"
              className={OUTLINE}
              onClick={() => {
                stopped.current = true;
              }}
            >
              {t(PRINT.cancel)}
            </button>
          </>
        ) : null}
        <button
          type="button"
          {...aimed("pdf")}
          className={OUTLINE}
          aria-disabled={idle || undefined}
          onClick={() =>
            make(t(PRINT.actionPdf), ({ bytes }, suggestedName) =>
              host.shell.saveFile({
                suggestedName,
                bytes,
                mimeType: "application/pdf",
              }),
            )
          }
        >
          {t(PRINT.savePdf)}
        </button>
        <button
          type="button"
          {...aimed("print")}
          className={PRIMARY}
          aria-disabled={idle || undefined}
          onClick={() =>
            make(t(PRINT.actionPrint), ({ bytes }, suggestedName) =>
              host.shell.printPdf({ suggestedName, bytes }),
            )
          }
        >
          {t(PRINT.print)}
        </button>
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) 272px",
          gridTemplateRows: "minmax(0, 1fr)",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            background: "var(--pg-muted, #e9e9e5)",
          }}
        >
          <div
            style={{
              flex: 1,
              minHeight: 0,
              position: "relative",
              overflow: "clip",
            }}
          >
            {page ? (
              <ShownPage
                host={host}
                session={session}
                link={link}
                scope={scope}
                index={index}
                page={page}
                file={now.file}
                revision={now.revision}
                label={t(PRINT.pageOfSheet, shown)}
              />
            ) : (
              <p
                role="status"
                style={{ margin: 0, padding: 40, textAlign: "center" }}
              >
                {refused ?? t(PRINT.nothing)}
              </p>
            )}
          </div>
          {page ? (
            <div
              style={{
                display: "flex",
                justifyContent: "center",
                alignItems: "center",
                gap: 8,
                padding: 6,
              }}
            >
              <button
                type="button"
                className={OUTLINE}
                aria-label={t(PRINT.previousPage)}
                disabled={index === 0}
                onClick={() => go(index - 1)}
              >
                ‹
              </button>
              <span role="status" data-testid="sheet-print-page">
                {t(
                  what === "workbook" ? PRINT.pageOfSheet : PRINT.pageOf,
                  shown,
                )}
              </span>
              <button
                type="button"
                className={OUTLINE}
                aria-label={t(PRINT.nextPage)}
                disabled={index === pages.length - 1}
                onClick={() => go(index + 1)}
              >
                ›
              </button>
            </div>
          ) : null}
        </div>
        <div
          style={{
            overflowY: "auto",
            padding: 12,
            boxSizing: "border-box",
            borderLeft: "1px solid var(--pg-border, #c9c9c4)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <label style={settingRow}>
            {t(PRINT.what)}
            <FieldSelect
              {...aimed("setup")}
              className="pg-select"
              value={what}
              onChange={(e) => {
                setWhat(e.currentTarget.value as What);
                setAt(0);
              }}
            >
              <option value="sheet">{t(PRINT.thisSheet)}</option>
              <option value="selection">{t(PRINT.selection)}</option>
              <option value="workbook">{t(PRINT.workbook)}</option>
            </FieldSelect>
          </label>
          {sheet === null ? null : (
            <PrintSettings
              key={sheet}
              session={session}
              sheet={sheet}
              name={what === "workbook" ? nameOf(sheet) : null}
              NumericField={link.NumericField}
            />
          )}
        </div>
      </div>
    </div>
  );
}

const inField = (target: EventTarget) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLSelectElement ||
  target instanceof HTMLTextAreaElement;

/** One page, as large as there is room for it. */
function ShownPage({
  host,
  session,
  link,
  scope,
  index,
  page,
  file,
  revision,
  label,
}: {
  host: BundleHost;
  session: WorkbookSession;
  link: SurfaceLink;
  scope: PrintScope;
  index: number;
  page: PrintPage;
  file: string | null;
  revision: number;
  label: string;
}) {
  const areaRef = useRef<HTMLDivElement | null>(null);
  const paperRef = useRef<HTMLDivElement | null>(null);
  const room = useAreaSize(areaRef);
  const pxPerPt = room
    ? Math.max(
        0.05,
        Math.min(
          LARGEST,
          (room.width - 2 * AROUND) / page.width,
          (room.height - 2 * AROUND) / page.height,
        ),
      )
    : null;
  const width = page.width * (pxPerPt ?? 0);
  const height = page.height * (pxPerPt ?? 0);
  const size = room ? frameCanvas(width, height, 1, room.dpr) : null;
  const canvas = useViewCanvas(
    link.viewSurface,
    paperRef,
    size,
    session.worksheetPicture,
  );
  const { draw, surfaces } = canvas;
  const on = useSyncExternalStore(
    surfaces.subscribe,
    surfaces.count,
    surfaces.count,
  );
  const scale = size && pxPerPt ? size.dpr * pxPerPt : null;

  useLayoutEffect(() => {
    if (on === 0 || scale === null || pxPerPt === null) return;
    const options = { scale, file: file ?? undefined };
    try {
      const view = session.printedPage(scope, index, options);
      draw({ view, pxPerPt });
    } catch (err) {
      host.log.warn(`page ${index + 1} cannot be shown`, err);
    }
  }, [host, session, scope, index, file, revision, scale, pxPerPt, draw, on]);

  const shows = canvas.state === "opening" || canvas.state === "ready";
  return (
    <div
      ref={areaRef}
      data-testid="sheet-print-area"
      data-print-state={canvas.state}
      style={{ position: "absolute", inset: 0 }}
    >
      <div
        ref={paperRef}
        role="img"
        aria-label={label}
        data-testid="sheet-print-paper"
        style={{
          position: "absolute",
          left: Math.round(((room?.width ?? 0) - width) / 2),
          top: Math.round(((room?.height ?? 0) - height) / 2),
          width,
          height,
          // Paper, in every theme.
          background: "#ffffff",
          boxShadow: "0 1px 6px rgba(0,0,0,0.3)",
        }}
      />
      {shows ? null : (
        <NoDisplay
          host={host}
          session={session}
          canvas={canvas}
          lost={canvas.state === "lost"}
        />
      )}
    </div>
  );
}
