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

// The formula of the active cell, in the bar above a placed sheet and above
// a worksheet: ✕ and ✓ while an entry is open, and its one text field.

import { useEffect, useRef, type CSSProperties } from "react";

import { useStrings } from "@paged-media/strings";

import { a1OfRange } from "../../../sheet-host-model/src";
import { SURFACE } from "../messages";
import { formulaShown } from "./formula-shown";
import type { FrameSurfaceSession } from "./surface-link";

/** The entry of the active cell, and the address of what is selected. */
export function entryOf(session: FrameSurfaceSession) {
  const edit = session.cellEditState();
  const active = session.activeCell();
  const sel = session.state().gridSelection;
  return {
    edit,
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
  };
}

export function FormulaField({
  session,
  entry,
  box,
  button,
  focusGrid,
}: {
  session: FrameSurfaceSession;
  entry: Pick<ReturnType<typeof entryOf>, "edit" | "input">;
  box: CSSProperties;
  button: CSSProperties;
  focusGrid: () => void;
}) {
  const { t } = useStrings();
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const el = inputRef.current;
    if (el && document.activeElement !== el && el.value !== entry.input)
      el.value = entry.input;
  }, [entry.input]);
  return (
    <>
      {entry.edit ? (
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
        aria-hidden="true"
        style={{ color: "var(--pg-muted-fg, #5b5b57)", fontStyle: "italic" }}
      >
        fx
      </span>
      <input
        ref={inputRef}
        data-testid="sheet-bar-formula"
        aria-label={t(SURFACE.formula)}
        spellCheck={false}
        defaultValue={entry.input}
        style={{ ...box, flex: 1, minWidth: 180 }}
        onFocus={() => {
          if (!session.cellEditState()) session.beginCellEdit(null, "edit");
        }}
        onInput={(e) => session.setCellEditText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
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
    </>
  );
}
