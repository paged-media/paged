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

// What sits on cells: filter buttons, the list of a cell, its message.

import type { CSSProperties } from "react";

import { useStrings } from "@paged-media/strings";

import type { GridScene } from "../../../sheet-host-model/src";
import { cellRect } from "./grid-geometry";
import { SURFACE } from "../messages";
import { type FrameSurfaceSession, EDITOR_FONT_PT } from "./surface-link";

/** A small funnel / arrow, drawn in the button's own pt box. */
function FilterGlyph({ filtered }: { filtered: boolean }) {
  return (
    <svg viewBox="0 0 10 10" width="100%" height="100%" aria-hidden="true">
      {filtered ? (
        <path d="M1 2h8L6 5.5V9L4 8V5.5z" fill="#2b6cb0" />
      ) : (
        <path d="M2 3.5h6L5 7z" fill="#3a3a38" />
      )}
    </svg>
  );
}

/** What sits on cells, in frame points (sheet ADR 517): the AutoFilter's
 *  header buttons, the active cell's list button and list, and its input
 *  message. */
export function CellChrome({
  session,
  scene,
  headW,
  headH,
  active,
  editing,
  prompt,
  listOpen,
  listIndex,
  filter,
  drawn = false,
  onListOpen,
  focusEditor,
}: {
  session: FrameSurfaceSession;
  scene: GridScene | null;
  headW: number;
  headH: number;
  active: { row: number; col: number } | null;
  editing: boolean;
  prompt: ReturnType<FrameSurfaceSession["cellPrompt"]>;
  listOpen: boolean;
  listIndex: number;
  filter: ReturnType<FrameSurfaceSession["filterButtons"]>;
  /** The filter buttons are drawn with the cells: here they are pressed. */
  drawn?: boolean;
  onListOpen: () => void;
  focusEditor: () => void;
}) {
  const { t } = useStrings();
  if (!scene) return null;
  const stop = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const buttons: { col: number; box: [number, number, number, number] }[] = [];
  if (filter) {
    for (let col = filter.left; col <= filter.right; col++) {
      const box = cellRect(scene, filter.row, col);
      if (box) buttons.push({ col, box });
    }
  }
  const rect = active ? cellRect(scene, active.row, active.col) : null;
  const items = prompt?.items ?? null;
  const onHeader =
    !!filter &&
    !!active &&
    active.row === filter.row &&
    active.col >= filter.left &&
    active.col <= filter.right;
  const btn: CSSProperties = {
    position: "absolute",
    padding: 0,
    margin: 0,
    border: "1px solid #a8a8a4",
    borderRadius: 1,
    background: "#f3f3f1",
    cursor: "pointer",
    boxSizing: "border-box",
    zIndex: 1,
  };
  return (
    <>
      {buttons.map(({ col, box }) => {
        const size = Math.min(12, Math.max(6, box[3] - box[1] - 2));
        const filtered = filter!.filtered.includes(col);
        return (
          <button
            key={col}
            type="button"
            data-testid="sheet-filter-button"
            data-col={col}
            aria-label={t(filtered ? SURFACE.filtered : SURFACE.filter)}
            tabIndex={-1}
            style={{
              ...btn,
              left: headW + box[2] - size - 1,
              top: headH + box[3] - size - 1,
              width: size,
              height: size,
              ...(drawn ? { opacity: 0 } : {}),
            }}
            onPointerDown={stop}
            onClick={() => {
              session.openDataCard({ kind: "filter", col });
            }}
          >
            <FilterGlyph filtered={filtered} />
          </button>
        );
      })}
      {rect && items && !onHeader ? (
        <button
          type="button"
          data-testid="sheet-list-button"
          aria-label={t(SURFACE.chooseFromList)}
          aria-expanded={listOpen}
          tabIndex={-1}
          style={{
            ...btn,
            left: headW + rect[2] + 1,
            top: headH + rect[1],
            width: Math.min(14, rect[3] - rect[1]),
            height: rect[3] - rect[1],
          }}
          onPointerDown={stop}
          onClick={() => {
            if (editing) session.commitCellEdit();
            if (!listOpen) onListOpen();
            session.openCellDropdown(!listOpen);
            focusEditor();
          }}
        >
          <FilterGlyph filtered={false} />
        </button>
      ) : null}
      {rect && items && listOpen ? (
        <ul
          data-testid="sheet-list"
          role="listbox"
          style={{
            position: "absolute",
            left: headW + rect[0],
            top: headH + rect[3] + 1,
            minWidth: rect[2] - rect[0] + 14,
            maxHeight: 8 * 13,
            overflowY: "auto",
            margin: 0,
            padding: 1,
            listStyle: "none",
            background: "#ffffff",
            border: "1px solid #a8a8a4",
            boxShadow: "0 2px 6px rgba(0,0,0,0.18)",
            font: `${EDITOR_FONT_PT - 1}px sans-serif`,
            color: "#1a1a1a",
            zIndex: 2,
          }}
        >
          {items.map((it, i) => (
            <li
              key={`${i}:${it}`}
              role="option"
              aria-selected={i === listIndex}
              style={{
                padding: "1px 4px",
                whiteSpace: "nowrap",
                background: i === listIndex ? "#dfe7f1" : "transparent",
              }}
              onPointerDown={(e) => {
                stop(e);
                session.chooseListItem(it);
                focusEditor();
              }}
            >
              {it === "" ? "\u00a0" : it}
            </li>
          ))}
        </ul>
      ) : null}
      {rect && prompt && (prompt.title || prompt.message) && !listOpen ? (
        <div
          data-testid="sheet-input-message"
          role="note"
          style={{
            position: "absolute",
            left: headW + rect[2] + (items ? 16 : 4),
            top: headH + rect[3] + 2,
            maxWidth: 160,
            padding: "3px 5px",
            background: "#ffffe1",
            border: "1px solid #a8a8a4",
            boxShadow: "0 1px 3px rgba(0,0,0,0.15)",
            font: `${EDITOR_FONT_PT - 1}px sans-serif`,
            color: "#1a1a1a",
            whiteSpace: "pre-wrap",
            pointerEvents: "none",
            zIndex: 1,
          }}
        >
          {prompt.title ? <strong>{prompt.title}</strong> : null}
          {prompt.title && prompt.message ? <br /> : null}
          {prompt.message}
        </div>
      ) : null}
    </>
  );
}
