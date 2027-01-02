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

// The workbook as an application shows it (sheet ADR 546): the address and
// the formula above the sheet, the sheet drawn by the engine, the sheets of
// the workbook under it. The grid, its keys and its cards are those of a
// sheet on a page.

import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
} from "react";

import type {
  BundleHost,
  FrameSurfaceProps,
  PanelProps,
} from "@paged-media/plugin-api";
import { useStrings } from "@paged-media/strings";

import type { SheetObjectKind } from "../engine-drawn";
import { WORKSHEET } from "../messages";
import type { WorkbookSession } from "../session";
import { ChartCard } from "./chart-card";
import { DataCards } from "./data-cards";
import { FindReplace } from "./find-replace";
import { entryOf, FormulaField } from "./formula-row";
import { SheetFrameSurfaceView } from "./grid-surface";
import { PasteSpecialCard } from "./paste-special-card";
import { SheetFooter } from "./sheet-footer";
import { useWheelZoom, useZoom } from "./sheet-zoom";
import {
  editors,
  filterHeaderText,
  useSessionView,
  type SurfaceLink,
} from "./surface-link";
import { useAreaSize, useViewCanvas, type ViewCanvas } from "./view-canvas";
import { makeViewCells } from "./view-cells";
import { useWorksheetUi, type WorksheetUi } from "./worksheet-ui";

const FOOTER_PX = 26;
/** CSS pixels for each point at 100 %, as Excel shows a sheet. */
const PX_PER_PT = 4 / 3;

/** The element attribute that makes the host's keys and its context menu
 *  the sheet's while the focus or the pointer is inside. */
const SURFACE = { "data-paged-frame-surface": "sheet" };

/** What only a sheet in a frame of a page answers. */
const NO_FRAME = {
  elementId: "",
  presentation: "fullscreen",
  frameBoxPt: { widthPt: 0, heightPt: 0 },
  requestPresentation: () => {},
  exit: () => {},
} satisfies Partial<FrameSurfaceProps>;

const box: CSSProperties = {
  font: "12px var(--font-mono, monospace)",
  padding: "2px 6px",
  border: "1px solid var(--pg-border, #c9c9c4)",
  borderRadius: 4,
  background: "var(--pg-bg, #ffffff)",
  color: "var(--pg-fg, #1a1a1a)",
};
const button: CSSProperties = {
  ...box,
  font: "12px var(--font-sans, sans-serif)",
  cursor: "pointer",
  padding: "1px 6px",
};
const card: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "4px 6px",
  background: "var(--pg-bg, #ffffff)",
  color: "var(--pg-fg, #1a1a1a)",
  border: "1px solid var(--pg-border, #c9c9c4)",
  borderRadius: 6,
  boxShadow: "0 2px 10px rgba(0,0,0,0.18)",
  font: "12px var(--font-sans, sans-serif)",
};

export interface WorksheetEditorDeps {
  host: BundleHost;
  session: WorkbookSession;
  ui: WorksheetUi;
}

/** The panel an application of workbooks has in its centre. */
export function makeWorksheetEditor({
  host,
  session,
  ui,
}: WorksheetEditorDeps): ComponentType<PanelProps> {
  const link: SurfaceLink = {
    session,
    NumericField: host.widgets.NumericField,
    viewSurface: host.contribute.viewSurface,
  };
  const Worksheet = ({ api }: PanelProps) => (
    <WorksheetView
      host={host}
      session={session}
      ui={ui}
      link={link}
      mayFocus={api.mayTakeFocus}
    />
  );
  return Worksheet;
}

function WorksheetView({
  host,
  session,
  ui,
  link,
  mayFocus,
}: WorksheetEditorDeps & {
  link: SurfaceLink;
  mayFocus: (() => boolean) | undefined;
}) {
  const areaRef = useRef<HTMLDivElement | null>(null);
  const size = useAreaSize(areaRef);
  const canvas = useViewCanvas(
    link.viewSurface,
    areaRef,
    size,
    session.worksheetPicture,
  );
  const [worksheet] = useState(() => ({
    Cells: makeViewCells(canvas),
    aim: ui.aim,
    focusable: mayFocus ?? (() => false),
  }));
  // A tab being named keeps the keys: the click before the double click asked
  // for them too.
  const focusGrid = () => {
    if (ui.shown().renaming === null)
      editors.get(link)?.focus({ preventScroll: true });
  };
  const pxPerPt = PX_PER_PT * useZoom(ui.zoom);
  useWheelZoom(areaRef, ui.zoom);
  const { renaming } = useWorksheetUi(ui);
  const shows = canvas.state === "opening" || canvas.state === "ready";

  useEffect(
    () =>
      ui.cells(() => {
        if (ui.shown().renaming === null)
          editors.get(link)?.focus({ preventScroll: true });
      }),
    [ui, link],
  );

  // A display that is back hands the keys back.
  const gone = useRef(false);
  useEffect(() => {
    if (shows && gone.current)
      editors.get(link)?.focus({ preventScroll: true });
    gone.current = !shows;
  }, [shows, link]);

  const widthPt = (size?.width ?? 0) / pxPerPt;
  const heightPt = (size?.height ?? 0) / pxPerPt;
  const toContentPt = (x: number, y: number): [number, number] | null => {
    const at = areaRef.current?.getBoundingClientRect();
    return at ? [(x - at.left) / pxPerPt, (y - at.top) / pxPerPt] : null;
  };
  return (
    <div
      {...SURFACE}
      data-testid="sheet-worksheet"
      data-worksheet-state={canvas.state}
      // A menu opened by a key is the active cell's.
      onKeyDownCapture={() => ui.aim("cells")}
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        background: "var(--pg-bg, #ffffff)",
      }}
    >
      <FormulaRow session={session} focusGrid={focusGrid} />
      <div
        ref={areaRef}
        data-testid="sheet-worksheet-area"
        style={{
          flex: 1,
          minHeight: 0,
          position: "relative",
          // Not even a field at its edge scrolls it.
          overflow: "clip",
          // The paper's white, as the cells are, in every theme.
          background: "#ffffff",
        }}
      >
        {size ? (
          <div
            inert={!shows}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: widthPt,
              height: heightPt,
              transform: `scale(${pxPerPt})`,
              transformOrigin: "0 0",
            }}
          >
            <SheetFrameSurfaceView
              {...NO_FRAME}
              widthPt={widthPt}
              heightPt={heightPt}
              pxPerPt={pxPerPt}
              toContentPt={toContentPt}
              link={link}
              worksheet={worksheet}
            />
          </div>
        ) : null}
        <ObjectSelected session={session} />
        <Cards session={session} ui={ui} link={link} focusGrid={focusGrid} />
        {shows ? null : (
          <NoDisplay
            host={host}
            session={session}
            canvas={canvas}
            lost={canvas.state === "lost"}
          />
        )}
      </div>
      <SheetFooter
        session={session}
        zoom={ui.zoom}
        show={ui.show}
        focusGrid={focusGrid}
        height={FOOTER_PX}
        tabs={{ ...ui, renaming }}
      />
    </div>
  );
}

/** The address of the active cell, which goes where one is typed, and the
 *  cell's formula. */
function FormulaRow({
  session,
  focusGrid,
}: {
  session: WorkbookSession;
  focusGrid: () => void;
}) {
  const { t } = useStrings();
  const entry = useSessionView(session, () => entryOf(session));
  const [refused, setRefused] = useState(false);
  const address = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const el = address.current;
    if (el && document.activeElement !== el) el.value = entry.name;
  }, [entry.name]);
  return (
    <div
      data-testid="sheet-formula-row"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 6px",
        flexShrink: 0,
        borderBottom: "1px solid var(--pg-border, #c9c9c4)",
        background: "var(--pg-bg, #ffffff)",
        color: "var(--pg-fg, #1a1a1a)",
        font: "12px var(--font-sans, sans-serif)",
      }}
    >
      <input
        ref={address}
        data-testid="sheet-address"
        aria-label={t(WORKSHEET.address)}
        aria-invalid={refused || undefined}
        title={t(refused ? WORKSHEET.noSuchCell : WORKSHEET.addressHint)}
        spellCheck={false}
        defaultValue={entry.name}
        style={{
          ...box,
          width: 92,
          textAlign: "center",
          ...(refused
            ? { border: "1px solid var(--pg-danger, #b42318)" }
            : null),
        }}
        onFocus={(e) => e.currentTarget.select()}
        onInput={() => setRefused(false)}
        onBlur={(e) => {
          e.currentTarget.value = entry.name;
          setRefused(false);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            focusGrid();
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (session.goToAddress(e.currentTarget.value)) focusGrid();
            else setRefused(true);
          }
        }}
      />
      <FormulaField
        session={session}
        entry={entry}
        box={box}
        button={button}
        focusGrid={focusGrid}
      />
    </div>
  );
}

/** What opens over the sheet, at its top: find and replace, and the cards
 *  the menus ask for. */
function Cards({
  session,
  ui,
  link,
  focusGrid,
}: {
  session: WorkbookSession;
  ui: WorksheetUi;
  link: SurfaceLink;
  focusGrid: () => void;
}) {
  const { t } = useStrings();
  const { finding, charting } = useWorksheetUi(ui);
  const view = useSessionView(session, () => ({
    card: session.dataCard(),
    alert: session.entryAlert(),
    filterHeader: filterHeaderText(session),
    pasteSpecial: session.pasteSpecialOpen(),
  }));
  const done = () => requestAnimationFrame(focusGrid);
  return (
    <div
      style={{
        position: "absolute",
        top: 4,
        left: 44,
        right: 12,
        // The cards hang from the bottom of what they stand in.
        height: 0,
        zIndex: 4,
      }}
    >
      <DataCards
        session={session}
        chrome={{
          style: card,
          button,
          done,
          NumericField: link.NumericField,
        }}
        card={view.card}
        alert={view.alert}
        filterHeader={view.filterHeader}
      />
      {view.pasteSpecial ? (
        <PasteSpecialCard
          session={session}
          style={card}
          button={button}
          done={done}
        />
      ) : null}
      {charting ? (
        <ChartCard
          session={session}
          chrome={{
            style: card,
            button,
            done,
            NumericField: link.NumericField,
          }}
          close={() => ui.chart(false)}
        />
      ) : null}
      {finding > 0 ? (
        <div
          role="search"
          aria-label={t(WORKSHEET.find)}
          data-testid="sheet-find"
          style={{
            ...card,
            position: "absolute",
            right: 0,
            top: 0,
            width: 340,
            maxWidth: "100%",
            flexDirection: "column",
            alignItems: "stretch",
            padding: 10,
          }}
        >
          <FindReplace
            session={session}
            request={finding}
            onLeave={() => {
              ui.closeFind();
              done();
            }}
          />
          <button
            type="button"
            style={{ ...button, alignSelf: "flex-end" }}
            onClick={() => {
              ui.closeFind();
              done();
            }}
          >
            {t(WORKSHEET.close)}
          </button>
        </div>
      ) : null}
    </div>
  );
}

const SELECTED: Record<SheetObjectKind, string> = {
  chart: WORKSHEET.chartSelected,
  picture: WORKSHEET.pictureSelected,
  shape: WORKSHEET.shapeSelected,
  group: WORKSHEET.groupSelected,
  other: WORKSHEET.otherSelected,
};

/** The selected object, for who does not see its handles. */
function ObjectSelected({ session }: { session: WorkbookSession }) {
  const { t } = useStrings();
  const object = useSessionView(session, () => {
    const now = session.selectedObject();
    return now && { kind: now.kind, name: now.name };
  });
  return (
    <div
      role="status"
      data-testid="sheet-object-selected"
      style={{
        position: "absolute",
        width: 1,
        height: 1,
        overflow: "clip",
        clipPath: "inset(50%)",
        whiteSpace: "nowrap",
      }}
    >
      {object ? t(SELECTED[object.kind], { name: object.name }) : ""}
    </div>
  );
}

/** A button on the sheet's white, in every theme. */
const onPaper: CSSProperties = { color: "#1a1a1a" };

/** Nothing can be shown: the workbook is whole, and can be taken away. */
function NoDisplay({
  host,
  session,
  canvas,
  lost,
}: {
  host: BundleHost;
  session: WorkbookSession;
  canvas: ViewCanvas;
  lost: boolean;
}) {
  const { t } = useStrings();
  const draft = useSessionView(
    session,
    () => session.cellEditState()?.text ?? null,
  );
  const again = useRef<HTMLButtonElement | null>(null);
  useEffect(() => again.current?.focus(), []);
  const copy = (text: string) => void navigator.clipboard?.writeText(text);
  const details = [
    `state: ${canvas.state}`,
    `gpu: ${"gpu" in navigator}`,
    `secure: ${globalThis.isSecureContext}`,
    `reason: ${canvas.why ?? "-"}`,
    `size: ${canvas.size?.deviceWidth ?? 0}x${canvas.size?.deviceHeight ?? 0}`,
    `browser: ${navigator.userAgent}`,
  ].join("\n");
  return (
    <div
      role="alert"
      data-testid="sheet-no-display"
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 5,
        display: "grid",
        placeItems: "center",
        background: lost ? "rgba(255,255,255,0.86)" : "#ffffff",
        color: "#1a1a1a",
        font: "14px var(--font-sans, sans-serif)",
      }}
    >
      <div style={{ maxWidth: 440, padding: 20, textAlign: "center" }}>
        <p style={{ margin: 0, fontWeight: 600 }}>
          {t(lost ? WORKSHEET.lost : WORKSHEET.needsGpu)}
        </p>
        <p style={{ margin: "8px 0 16px" }}>
          {t(
            lost
              ? WORKSHEET.lostHelp
              : canvas.state === "engine"
                ? WORKSHEET.engineHelp
                : WORKSHEET.needsGpuHelp,
          )}
        </p>
        <div
          style={{
            display: "flex",
            gap: 8,
            justifyContent: "center",
            flexWrap: "wrap",
          }}
        >
          <button
            ref={again}
            type="button"
            className="pg-outline-button pg-primary-button"
            onClick={canvas.retry}
          >
            {t(WORKSHEET.retry)}
          </button>
          <button
            type="button"
            className="pg-outline-button"
            style={onPaper}
            onClick={() => {
              const copy = session.saveWorkbook();
              if (copy)
                void host.shell.saveFile({
                  suggestedName: copy.fileName,
                  bytes: copy.bytes,
                });
            }}
          >
            {t(WORKSHEET.saveCopy)}
          </button>
          {draft ? (
            <button
              type="button"
              className="pg-outline-button"
              style={onPaper}
              onClick={() => copy(draft)}
            >
              {t(WORKSHEET.copyEntry)}
            </button>
          ) : null}
          <button
            type="button"
            className="pg-outline-button"
            style={onPaper}
            onClick={() => copy(details)}
          >
            {t(WORKSHEET.copyDetails)}
          </button>
        </div>
      </div>
    </div>
  );
}
