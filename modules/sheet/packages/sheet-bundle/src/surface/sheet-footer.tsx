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

// The strip under a sheet in full screen and under a worksheet: the sheets
// of the workbook, whether a cell is being typed into, what the selection
// adds up to, and the zoom.

import { useEffect, useRef, useState, type CSSProperties } from "react";

import { FieldSelect } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { FOOTER } from "../messages";
import { useZoom, ZOOM_STEPS, type SheetZoom } from "./sheet-zoom";
import {
  IS_MAC,
  useSessionView,
  type FrameSurfaceSession,
} from "./surface-link";
import type { WorksheetUi } from "./worksheet-ui";

const MUTED = "var(--pg-muted-fg, #5b5b57)";
const chip: CSSProperties = {
  font: "12px var(--font-sans, sans-serif)",
  padding: "1px 8px",
  border: "1px solid var(--pg-border, #c9c9c4)",
  borderRadius: 4,
  background: "var(--pg-bg, #ffffff)",
  color: "var(--pg-fg, #1a1a1a)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

/** What can be done with the tabs, beside showing a sheet. */
export type TabActions = Pick<
  WorksheetUi,
  "add" | "rename" | "move" | "askName" | "aim"
> & { renaming: number | null };

export interface SheetFooterProps {
  session: FrameSurfaceSession;
  zoom: SheetZoom;
  /** Put a sheet on show. */
  show(id: number): void;
  focusGrid: () => void;
  height: number;
  /** The tabs of a workbook that is the document; else they only show. */
  tabs?: TabActions;
  /** A chart sheet can be shown (a frame holds cells only). */
  chartSheets?: boolean;
}

interface Tab {
  id: number;
  name: string;
  chart: boolean;
}

export function SheetFooter({
  session,
  zoom,
  show,
  focusGrid,
  height,
  tabs,
  chartSheets = false,
}: SheetFooterProps) {
  const { t } = useStrings();
  const at = useZoom(zoom);
  const view = useSessionView(session, () => {
    const st = session.state();
    const sel = st.gridSelection;
    return {
      sheetId: st.activeSheet,
      sheets: session
        .sheets()
        .filter((x) => !tabs || (x.state ?? "visible") === "visible")
        .map((x): Tab => ({
          id: x.id,
          name: x.name,
          chart: x.kind === "chartsheet",
        })),
      editing: session.cellEditState()?.mode ?? null,
      stats:
        sel && (sel.rows > 1 || sel.cols > 1) ? session.selectionStats() : null,
    };
  });
  const refocus = () => requestAnimationFrame(focusGrid);
  const { stats } = view;
  // A chart sheet is as large as its place.
  const fitted = view.sheets.some((s) => s.chart && s.id === view.sheetId);
  const percent = (z: number) =>
    t(FOOTER.percent, { percent: Math.round(z * 100) });
  return (
    <div
      data-testid="sheet-status-bar"
      style={{
        height,
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        gap: 4,
        padding: "0 12px",
        boxSizing: "border-box",
        borderTop: "1px solid var(--pg-border, #c9c9c4)",
        background: "var(--pg-bar, #f4f4f1)",
        font: "13px var(--font-sans, sans-serif)",
        color: "var(--pg-fg, #1a1a1a)",
      }}
    >
      <SheetTabs
        sheets={view.sheets}
        active={view.sheetId}
        show={(id) => {
          if (id !== view.sheetId) show(id);
        }}
        refocus={refocus}
        actions={tabs}
        chartSheets={chartSheets}
      />
      {tabs ? (
        <button
          type="button"
          data-testid="sheet-add"
          aria-label={t(FOOTER.addSheet)}
          title={t(FOOTER.addSheet)}
          style={{ ...chip, border: "none", background: "transparent" }}
          onClick={() => {
            tabs.add();
            refocus();
          }}
        >
          +
        </button>
      ) : null}
      <span style={{ flex: 1 }} />
      <span data-testid="sheet-status-mode" style={{ color: MUTED }}>
        {t(
          view.editing === null
            ? FOOTER.ready
            : view.editing === "enter"
              ? FOOTER.enter
              : FOOTER.edit,
        )}
      </span>
      {stats && stats.count > 0 ? (
        <span
          data-testid="sheet-status-stats"
          style={{ color: MUTED, whiteSpace: "nowrap" }}
        >
          {t(stats.numbers > 0 ? FOOTER.totals : FOOTER.count, {
            average: stats.averageDisplay,
            count: stats.count,
            sum: stats.sumDisplay,
          })}
        </span>
      ) : null}
      {fitted ? null : (
        <>
          {" "}
          <button
            type="button"
            aria-label={t(FOOTER.zoomOut)}
            style={chip}
            onClick={() => zoom.step(-1)}
          >
            −
          </button>
          <FieldSelect
            data-testid="sheet-zoom"
            aria-label={t(FOOTER.zoom)}
            value={String(at)}
            style={chip}
            onChange={(e) => zoom.set(Number(e.currentTarget.value))}
          >
            {ZOOM_STEPS.includes(at) ? null : (
              <option value={String(at)}>{percent(at)}</option>
            )}
            {ZOOM_STEPS.map((z) => (
              <option key={z} value={String(z)}>
                {percent(z)}
              </option>
            ))}
          </FieldSelect>
          <button
            type="button"
            aria-label={t(FOOTER.zoomIn)}
            style={chip}
            onClick={() => zoom.step(1)}
          >
            +
          </button>
        </>
      )}
    </div>
  );
}

/** How far a tab is dragged before it moves, in CSS pixels. */
const DRAG_PX = 5;

/** The tabs: one Tab stop, the arrows go along them (ARIA's tabs). */
function SheetTabs({
  sheets,
  active,
  show,
  refocus,
  actions,
  chartSheets,
}: {
  sheets: readonly Tab[];
  active: number | null;
  show(id: number): void;
  refocus(): void;
  actions: SheetFooterProps["tabs"];
  chartSheets: boolean;
}) {
  const { t } = useStrings();
  const list = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ id: number; x: number; moving: boolean } | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  // The sheet on show keeps its tab in view.
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, sheets]);

  /** The place among the tabs the pointer is over. */
  const placeAt = (x: number): number => {
    const boxes = [...(list.current?.children ?? [])].map((c) =>
      c.getBoundingClientRect(),
    );
    const i = boxes.findIndex((b) => x < b.left + b.width / 2);
    return i < 0 ? boxes.length : i;
  };
  const along = (from: number, key: string): Tab | undefined => {
    const open = sheets.filter((s) => chartSheets || !s.chart);
    const i = open.findIndex((s) => s.id === sheets[from]!.id);
    if (key === "ArrowLeft") return open[i - 1];
    if (key === "ArrowRight") return open[i + 1];
    if (key === "Home") return open[0];
    return key === "End" ? open.at(-1) : undefined;
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={t(FOOTER.sheets)}
      style={{
        display: "flex",
        gap: 2,
        minWidth: 0,
        overflowX: "auto",
        scrollbarWidth: "none",
        position: "relative",
      }}
    >
      {sheets.map((sh, i) => {
        const on = sh.id === active;
        if (actions && actions.renaming === sh.id)
          return (
            <TabName
              key={sh.id}
              name={sh.name}
              done={(name) => {
                if (name !== null && !actions.rename(sh.id, name)) return;
                actions.askName(null);
                refocus();
              }}
            />
          );
        const closed = sh.chart && !chartSheets;
        return (
          <button
            key={sh.id}
            type="button"
            role="tab"
            data-testid="sheet-tab"
            data-sheet-id={sh.id}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            // A chart sheet holds a chart, not cells: a frame cannot show it.
            disabled={closed}
            title={closed ? t(FOOTER.chartSheet) : sh.name}
            style={{
              ...chip,
              flexShrink: 0,
              borderTop: "none",
              borderRadius: "0 0 4px 4px",
              fontWeight: on ? 600 : 400,
              color: closed ? MUTED : chip.color,
              background: on ? "var(--pg-bg, #ffffff)" : "transparent",
              boxShadow:
                drop === i
                  ? "-2px 0 0 var(--pg-accent, #2b6cb0)"
                  : drop === sheets.length && i === sheets.length - 1
                    ? "2px 0 0 var(--pg-accent, #2b6cb0)"
                    : undefined,
            }}
            onClick={() => {
              show(sh.id);
              refocus();
            }}
            onDoubleClick={() => actions?.askName(sh.id)}
            onKeyDown={(e) => {
              if (e.key === "F2" && actions) {
                e.preventDefault();
                actions.askName(sh.id);
                return;
              }
              const to = along(i, e.key);
              if (!to) return;
              e.preventDefault();
              show(to.id);
              list.current
                ?.querySelector<HTMLElement>(`[data-sheet-id="${to.id}"]`)
                ?.focus();
            }}
            onPointerDown={(e) => {
              if (!actions) return;
              // The menu of a tab acts on the sheet on show.
              if (e.button === 2 || (e.ctrlKey && IS_MAC)) {
                actions.aim("tab");
                show(sh.id);
                return;
              }
              if (e.button !== 0) return;
              drag.current = { id: sh.id, x: e.clientX, moving: false };
              e.currentTarget.setPointerCapture?.(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              if (Math.abs(e.clientX - d.x) > DRAG_PX) d.moving = true;
              if (d.moving) setDrop(placeAt(e.clientX));
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              drag.current = null;
              setDrop(null);
              if (!d?.moving || !actions) return;
              const to = placeAt(e.clientX);
              // The place counts the tab itself, which leaves it.
              const place = to > i ? to - 1 : to;
              if (place !== i) actions.move(d.id, sheets[place]!.id);
            }}
            onPointerCancel={() => {
              drag.current = null;
              setDrop(null);
            }}
          >
            {sh.name}
          </button>
        );
      })}
    </div>
  );
}

/** A tab being named: Enter and leaving keep the name, Escape does not. */
function TabName({
  name,
  done,
}: {
  name: string;
  done(name: string | null): void;
}) {
  const { t } = useStrings();
  const over = useRef(false);
  const end = (value: string | null) => {
    if (over.current) return;
    over.current = true;
    done(value === name ? null : value);
    // A name the workbook refuses stays open.
    over.current = false;
  };
  return (
    <input
      data-testid="sheet-tab-name"
      aria-label={t(FOOTER.sheetName)}
      defaultValue={name}
      size={Math.max(6, name.length)}
      maxLength={31}
      ref={(el) => {
        if (!el || el.dataset.ready) return;
        el.dataset.ready = "1";
        el.focus();
        el.select();
      }}
      style={{ ...chip, cursor: "text" }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          end(e.key === "Enter" ? e.currentTarget.value : null);
        }
      }}
      onBlur={(e) => end(e.currentTarget.value)}
    />
  );
}
