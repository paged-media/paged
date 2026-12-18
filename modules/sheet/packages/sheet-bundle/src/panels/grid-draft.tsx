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

// Direct Layout 31.02 — the grid's ONE draft. The formula bar and the cell
// editor type into the same draft, and the draft belongs to the cell it was
// started on: selecting another cell does not throw it away and does not
// write it, it asks (apply to that cell, discard, or go back to it). A
// refused write keeps the draft where it was.
//
// The draft is the session's one open cell edit (`../cell-edit.ts`): the
// control bar's formula field, the frame surface's and the cell editor over
// the frame type into the same text. The panel keeps only where it shows
// it (in the cell or in its bar).

import { useState, type CSSProperties, type ReactElement } from "react";
import { font, radius, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { GRID as M } from "../messages";
import { columnLabel } from "../session-helpers";

/** An edit in progress: the cell it belongs to and the text typed. */
export interface CellDraft {
  sheet: number;
  row: number;
  col: number;
  value: string;
  /** Typed in the cell editor (shown over the cell) or in the bar. */
  inCell: boolean;
}

/** The session's verbs over its one open cell edit. */
export interface DraftSession {
  cellEditState(): {
    sheet: number;
    row: number;
    col: number;
    text: string;
  } | null;
  beginCellEdit(
    text: string | null,
    mode: "enter" | "edit",
    ask?: "atWrite",
  ): boolean;
  setCellEditText(text: string): boolean;
  cancelCellEdit(): void;
}

/** The panel's view of the session's open edit: the draft (null without
 *  one) and the one way to change it. A new draft opens on the active
 *  cell; a changed one keeps its cell; null drops it (nothing written).
 *  `view` is the session as a render value (react-live), read during
 *  render; `session` takes the writes. */
export function useSharedDraft(
  view: Pick<DraftSession, "cellEditState">,
  session: DraftSession,
): [CellDraft | null, (next: CellDraft | null) => void] {
  const open = view.cellEditState();
  const at = open ? `${open.sheet}:${open.row}:${open.col}` : null;
  // Where the panel shows the draft: in the cell, for the edit it opened
  // there (an edit begun elsewhere shows in the panel's bar).
  const [inCellAt, setInCellAt] = useState<string | null>(null);
  const draft: CellDraft | null = open
    ? {
        sheet: open.sheet,
        row: open.row,
        col: open.col,
        value: open.text,
        inCell: inCellAt !== null && inCellAt === at,
      }
    : null;
  const setDraft = (next: CellDraft | null) => {
    if (!next) {
      setInCellAt(null);
      if (open) session.cancelCellEdit();
      return;
    }
    // Opened as the panel's draft always was, without the protection
    // read: its write (`editCell`) decides.
    if (!open) session.beginCellEdit(next.value, "enter", "atWrite");
    else if (open.text !== next.value) session.setCellEditText(next.value);
    const now = session.cellEditState();
    setInCellAt(
      next.inCell && now ? `${now.sheet}:${now.row}:${now.col}` : null,
    );
  };
  return [draft, setDraft];
}

/** "D2". */
export function draftAddress(d: { row: number; col: number }): string {
  return `${columnLabel(d.col)}${d.row + 1}`;
}

/** Whether the selection has moved off the draft's cell. */
export function isPendingSwitch(
  draft: CellDraft | null,
  sheet: number | null,
  active: { row: number; col: number } | null,
): boolean {
  if (!draft || sheet === null || !active) return false;
  return (
    draft.sheet !== sheet ||
    draft.row !== active.row ||
    draft.col !== active.col
  );
}

const box: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[1],
  padding: "8px 10px",
  border: "1px solid var(--pg-warning-border, var(--pg-border))",
  borderRadius: radius.sm,
  background: "var(--pg-warning-bg, var(--pg-bg))",
  font: `12px/1.45 ${font.sans}`,
  color: "var(--pg-fg)",
};

const button: CSSProperties = {
  font: `12px ${font.sans}`,
  color: "var(--pg-fg)",
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  padding: "2px 8px",
  cursor: "pointer",
};

/** The question a selection change asks while a draft is open. */
export function PendingSwitch(props: {
  draft: CellDraft;
  onApply(): void;
  onDiscard(): void;
  onBack(): void;
}): ReactElement {
  const { t } = useStrings();
  const cell = draftAddress(props.draft);
  return (
    <div
      data-grid-pending
      role="alertdialog"
      aria-label={t(M.pendingTitle, { cell })}
      style={box}
    >
      <strong style={{ fontWeight: 600 }}>{t(M.pendingTitle, { cell })}</strong>
      <span>{t(M.pendingBody, { cell })}</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: space[1] }}>
        <button
          type="button"
          data-grid-pending-apply
          onClick={props.onApply}
          style={button}
        >
          {t(M.applyTo, { cell })}
        </button>
        <button
          type="button"
          data-grid-pending-discard
          onClick={props.onDiscard}
          style={button}
        >
          {t(M.discard)}
        </button>
        <button
          type="button"
          data-grid-pending-back
          onClick={props.onBack}
          style={button}
        >
          {t(M.backTo, { cell })}
        </button>
      </div>
    </div>
  );
}

/** The expanded grid: the same panel, laid over the work area. */
export const EXPANDED: CSSProperties = {
  position: "fixed",
  inset: 24,
  zIndex: 40,
  overflow: "auto",
  background: "var(--pg-panel, var(--pg-bg))",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.md,
  boxShadow: "var(--shadow-floating)",
};

/** The expanded grid's viewport height (pt), from the window's. */
export function expandedViewportHeight(fallback: number): number {
  const h = typeof window !== "undefined" ? window.innerHeight : 0;
  return h > 0 ? Math.max(fallback, Math.floor(h * 0.75 * 0.75)) : fallback * 2;
}
