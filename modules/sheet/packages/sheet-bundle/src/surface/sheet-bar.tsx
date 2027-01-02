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

// The bar above a sheet: its name box, the formula and the cell's styles.

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { FieldSelect } from "@paged-media/panel-kit";
import type { FrameSurfaceProps } from "@paged-media/plugin-api";
import { useStrings } from "@paged-media/strings";

import { a1OfRange } from "../../../sheet-host-model/src";
import { onExpandRequest } from "../bar/expand-request";
import { SURFACE } from "../messages";
import { DataCards } from "./data-cards";
import { EditCellsStrip } from "./edit-cells-strip";
import { formulaShown } from "./formula-shown";
import { PasteSpecialCard } from "./paste-special-card";
import {
  type FrameSurfaceSession,
  useSessionView,
  type SurfaceLink,
  editors,
} from "./surface-link";

export function SheetBarView({
  link,
  ...props
}: FrameSurfaceProps & { link: SurfaceLink }) {
  const session = link.session;
  const focusGrid = () => editors.get(link)?.focus({ preventScroll: true });
  const view = useSessionView(session, () => {
    const edit = session.cellEditState();
    const active = session.activeCell();
    const st = session.state();
    const sel = st.gridSelection;
    return {
      edit,
      active,
      input: edit
        ? edit.text
        : active
          ? formulaShown(session, active.row, active.col)
          : "",
      name: sel
        ? a1OfRange(
            sel.anchorRow,
            sel.anchorCol,
            sel.anchorRow + sel.rows - 1,
            sel.anchorCol + sel.cols - 1,
          )
        : active
          ? a1OfRange(active.row, active.col)
          : "",
      sheet: session.sheets().find((s) => s.id === st.activeSheet)?.name ?? "",
      sheetId: st.activeSheet,
      sheetList: session.sheets().map((x) => ({
        id: x.id,
        name: x.name,
        chart: x.kind === "chartsheet",
      })),
      stats:
        sel && (sel.rows > 1 || sel.cols > 1) ? session.selectionStats() : null,
      pasteSpecial: session.pasteSpecialOpen(),
      // P7 — the document references on the active cell.
      docStyle: (() => {
        const cs = session.styleAtTarget();
        return {
          para: cs?.docParaStyle ?? "",
          fill: cs?.fillSwatch?.id ?? null,
          text: cs?.fontSwatch?.id ?? null,
        };
      })(),
      alert: session.entryAlert(),
      card: session.dataCard(),
      filterHeader: filterHeaderText(session),
      // ADR 510 — a window frame's lock (null: not a window frame).
      lock: session.frameView(props.elementId)?.lock ?? null,
      // Sheet ADR 532 — how the selection lands in the frame.
      preview: session.publicationPreview(),
    };
  });
  const { t } = useStrings();
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const el = inputRef.current;
    if (el && document.activeElement !== el && el.value !== view.input)
      el.value = view.input;
  }, [view.input]);
  // The control bar's Expand grid (Direct Layout 09.63) asks for this ⤢.
  const present = props.requestPresentation;
  useEffect(
    () => onExpandRequest(session, () => present("fullscreen")),
    [session, present],
  );

  const bar: CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: 6,
    padding: "4px 6px",
    minWidth: 420,
    background: "var(--pg-bg, #ffffff)",
    color: "var(--pg-fg, #1a1a1a)",
    border: "1px solid var(--pg-border, #c9c9c4)",
    borderRadius: 6,
    boxShadow: "0 2px 10px rgba(0,0,0,0.18)",
    font: "12px var(--font-sans, sans-serif)",
  };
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
  const fullscreen = props.presentation === "fullscreen";
  return (
    <div style={{ position: "relative" }}>
      <EditCellsStrip
        preview={view.preview}
        card={bar}
        button={button}
        refocus={() => requestAnimationFrame(focusGrid)}
        onDone={() => {
          // A cell still being typed is kept, as Enter would (Done is no
          // cancel); then the frame is left like Escape on a clean grid.
          if (session.isCellEditing()) session.commitCellEdit();
          props.exit({ commit: true });
        }}
      />
      {fullscreen ? (
        <div
          data-testid="sheet-fullscreen-header"
          style={{
            ...bar,
            boxShadow: "none",
            marginBottom: 4,
            justifyContent: "space-between",
          }}
        >
          <nav
            aria-label={t(SURFACE.whereYouAre)}
            style={{ color: "var(--pg-muted-fg, #5b5b57)" }}
          >
            {t(SURFACE.trail)}{" "}
            <strong style={{ color: "var(--pg-fg, #1a1a1a)" }}>
              {view.sheet}
            </strong>
          </nav>
          <span style={{ display: "flex", gap: 6 }}>
            {typeof document !== "undefined" && document.fullscreenEnabled ? (
              <button
                type="button"
                data-testid="sheet-browser-fullscreen"
                style={button}
                title={t(SURFACE.wholeScreenTitle)}
                onClick={() => {
                  if (document.fullscreenElement)
                    void document.exitFullscreen();
                  else void document.documentElement.requestFullscreen();
                  requestAnimationFrame(focusGrid);
                }}
              >
                {t(SURFACE.wholeScreen)}
              </button>
            ) : null}
            <button
              type="button"
              data-testid="sheet-back-to-page"
              style={button}
              title={t(SURFACE.backToPageTitle)}
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                props.requestPresentation("frame");
                requestAnimationFrame(focusGrid);
              }}
            >
              {t(SURFACE.backToPage)}
            </button>
          </span>
        </div>
      ) : null}
      <div data-testid="sheet-bar" style={bar}>
        <span
          data-testid="sheet-bar-name"
          style={{ ...box, minWidth: 54, textAlign: "center" }}
        >
          {view.name}
        </span>
        {view.edit ? (
          <>
            <button
              type="button"
              aria-label={t(SURFACE.cancelEdit)}
              style={button}
              onClick={() => {
                session.cancelCellEdit();
                focusGrid();
              }}
            >
              ✕
            </button>
            <button
              type="button"
              aria-label={t(SURFACE.commitEdit)}
              style={button}
              onClick={() => {
                session.commitCellEdit();
                focusGrid();
              }}
            >
              ✓
            </button>
          </>
        ) : null}
        <span
          style={{ color: "var(--pg-muted-fg, #5b5b57)", fontStyle: "italic" }}
        >
          fx
        </span>
        <input
          ref={inputRef}
          data-testid="sheet-bar-formula"
          aria-label={t(SURFACE.formula)}
          spellCheck={false}
          defaultValue={view.input}
          style={{ ...box, flex: 1, minWidth: 180 }}
          onFocus={() => {
            if (!session.cellEditState()) session.beginCellEdit(null, "edit");
          }}
          onInput={(e) => session.setCellEditText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              session.setCellEditText(e.currentTarget.value);
              session.handleGridKey({ key: "Enter", shiftKey: e.shiftKey });
              focusGrid();
            } else if (e.key === "Escape") {
              e.preventDefault();
              session.cancelCellEdit();
              focusGrid();
            }
          }}
        />
        <DocumentStylePickers
          session={session}
          current={view.docStyle}
          box={box}
          button={button}
          card={bar}
          done={() => requestAnimationFrame(focusGrid)}
        />
        {view.stats && view.stats.count > 0 ? (
          <span
            data-testid="sheet-bar-stats"
            style={{
              color: "var(--pg-muted-fg, #5b5b57)",
              whiteSpace: "nowrap",
            }}
          >
            {view.stats.numbers > 0
              ? `Sum ${view.stats.sumDisplay} · Average ${view.stats.averageDisplay} · `
              : ""}
            Count {view.stats.count}
          </span>
        ) : null}
        <FieldSelect
          data-testid="sheet-bar-sheet"
          aria-label="Sheet"
          value={view.sheetId ?? ""}
          style={{ ...box, whiteSpace: "nowrap" }}
          onChange={(e) => {
            session.setFrameSheet(Number(e.currentTarget.value));
            requestAnimationFrame(focusGrid);
          }}
        >
          {view.sheetList.map((sh) => (
            // A chart sheet holds a chart, not cells: a frame cannot show it.
            <option key={sh.id} value={sh.id} disabled={sh.chart}>
              {sh.name}
            </option>
          ))}
        </FieldSelect>
        {view.lock !== null ? (
          <button
            type="button"
            data-testid="sheet-bar-lock"
            aria-label="Lock view"
            aria-pressed={view.lock}
            title={
              view.lock
                ? "View locked: leaving the frame keeps this window"
                : "Lock view: keep the page on this window when you leave"
            }
            style={{
              ...button,
              ...(view.lock
                ? { background: "var(--pg-accent-bg, #e6eefc)" }
                : null),
            }}
            onClick={() => {
              session.setFrameViewLock(!view.lock, props.elementId);
              requestAnimationFrame(focusGrid);
            }}
          >
            {view.lock ? "🔒" : "🔓"}
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Full screen"
          title="Full screen"
          style={button}
          onClick={() => {
            props.requestPresentation(
              props.presentation === "fullscreen" ? "frame" : "fullscreen",
            );
            // The grid keeps the keys, as after any bar button.
            requestAnimationFrame(focusGrid);
          }}
        >
          ⤢
        </button>
      </div>
      <DataCards
        session={session}
        chrome={{
          style: bar,
          button,
          done: () => requestAnimationFrame(focusGrid),
          NumericField: link.NumericField,
        }}
        card={view.card}
        alert={view.alert}
        filterHeader={view.filterHeader}
      />
      {view.pasteSpecial ? (
        <PasteSpecialCard
          session={session}
          style={bar}
          button={button}
          done={() => requestAnimationFrame(focusGrid)}
        />
      ) : null}
    </div>
  );
}

/** The header text of the column the filter menu is open on. */
function filterHeaderText(session: FrameSurfaceSession): string {
  const card = session.dataCard();
  const fb = session.filterButtons();
  if (card?.kind !== "filter" || !fb) return "";
  return session.cellInputAt(fb.row, card.col);
}

// ── document styles on the bar: paragraph style, fill and text swatch ──

type StyleChoices = {
  paragraphStyles: { id: string; name: string }[];
  swatches: { id: string; name: string; rgbHex: string }[];
};

/** The document's choices, re-read when its styles may have changed. */
function useStyleChoices(session: FrameSurfaceSession): StyleChoices {
  const revision = useSessionView(session, () =>
    session.documentStyleRevision(),
  );
  const [choices, setChoices] = useState<StyleChoices>({
    paragraphStyles: [],
    swatches: [],
  });
  useEffect(() => {
    let live = true;
    void session.documentStyleChoices().then((c) => {
      if (live) setChoices(c);
    });
    return () => {
      live = false;
    };
  }, [session, revision]);
  return choices;
}

function DocumentStylePickers({
  session,
  current,
  box,
  button,
  card,
  done,
}: {
  session: FrameSurfaceSession;
  current: { para: string; fill: string | null; text: string | null };
  box: CSSProperties;
  button: CSSProperties;
  card: CSSProperties;
  done: () => void;
}) {
  const choices = useStyleChoices(session);
  const [open, setOpen] = useState<"fill" | "text" | null>(null);
  const colorOf = (id: string | null) =>
    choices.swatches.find((x) => x.id === id)?.rgbHex ?? null;
  const chip = (rgb: string | null): CSSProperties => ({
    display: "inline-block",
    width: 12,
    height: 12,
    borderRadius: 2,
    border: "1px solid var(--pg-border, #c9c9c4)",
    background:
      rgb ??
      "linear-gradient(to top right, transparent 45%, #d33 45%, #d33 55%, transparent 55%)",
    verticalAlign: "middle",
  });
  const pick = (id: string | null) => {
    const target = open;
    setOpen(null);
    if (!target) return;
    void session.applyDocumentSwatch(target, id).then(done);
  };
  return (
    <span style={{ position: "relative", display: "inline-flex", gap: 4 }}>
      <FieldSelect
        data-testid="sheet-bar-style"
        aria-label="Paragraph style"
        title="Paragraph style (document)"
        value={current.para}
        style={{ ...box, maxWidth: 140 }}
        onChange={(e) => {
          session.setStyle({ docParaStyle: e.currentTarget.value });
          done();
        }}
      >
        <option value="">No paragraph style</option>
        {choices.paragraphStyles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </FieldSelect>
      <button
        type="button"
        data-testid="sheet-bar-fill"
        aria-label="Cell fill"
        title="Cell fill (document swatch)"
        aria-expanded={open === "fill"}
        style={button}
        onClick={() => setOpen(open === "fill" ? null : "fill")}
      >
        <span style={chip(colorOf(current.fill))} /> ▾
      </button>
      <button
        type="button"
        data-testid="sheet-bar-text-color"
        aria-label="Text color"
        title="Text color (document swatch)"
        aria-expanded={open === "text"}
        style={button}
        onClick={() => setOpen(open === "text" ? null : "text")}
      >
        A <span style={chip(colorOf(current.text))} />
      </button>
      {open ? (
        <div
          data-testid="sheet-swatch-picker"
          role="listbox"
          aria-label={open === "fill" ? "Cell fill" : "Text color"}
          style={{
            ...card,
            position: "absolute",
            top: "calc(100% + 8px)",
            left: 0,
            minWidth: 0,
            width: 196,
            flexWrap: "wrap",
            gap: 4,
            padding: 8,
            zIndex: 1,
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setOpen(null);
              done();
            }
          }}
        >
          <button
            type="button"
            role="option"
            aria-selected={
              (open === "fill" ? current.fill : current.text) === null
            }
            title="None"
            data-swatch=""
            style={{ ...button, padding: 2 }}
            onClick={() => pick(null)}
          >
            <span style={chip(null)} />
          </button>
          {choices.swatches.map((sw) => (
            <button
              key={sw.id}
              type="button"
              role="option"
              aria-selected={
                (open === "fill" ? current.fill : current.text) === sw.id
              }
              title={sw.name}
              data-swatch={sw.id}
              style={{ ...button, padding: 2 }}
              onClick={() => pick(sw.id)}
            >
              <span style={chip(sw.rgbHex)} />
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
