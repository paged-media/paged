/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Insert ▸ Table… (the Direct Layout brief's 08.03 and chapter 33: "Ask
// for dimensions"): rows and columns, then the insert command runs with
// them (`paged.insert.table` with `{ rows, cols }`): at the caret in a
// story, else in a new text frame, one undo step either way.

import { color, radius } from "@paged-media/panel-kit";
import {
  createValueStore,
  ModalDialog,
  ModalDialogTitle,
  placed,
  scoped,
  scopeOf,
  useEscapeHandler,
  useRegistries,
  useScoped,
  type CommandContribution,
  type EditorScope,
  type RouteContribution,
} from "@paged-media/shell";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { useState, useSyncExternalStore, type CSSProperties } from "react";

import { insertApplies } from "./guards";
import { PAGED_INSERT_TABLE } from "./ids";
import { DEFAULT_TABLE_SIZE, MAX_TABLE_COLS, MAX_TABLE_ROWS } from "./table";

const M = defineMessages("app.insertTableDialog", {
  command: "Insert table…",
  title: "Insert table",
  rows: "Rows",
  cols: "Columns",
  insert: "Insert",
  cancel: "Cancel",
});

export const PAGED_INSERT_TABLE_DIALOG = "paged.insert.tableDialog";

const OPEN = scoped("insertTableDialog", () => createValueStore(false));

export function openInsertTable(scope: EditorScope): void {
  scope.get(OPEN).set(true);
}

/** Whether the Insert table dialog is open. */
export function insertTableOpen(scope: EditorScope): boolean {
  return scope.get(OPEN).get();
}

export const INSERT_TABLE_DIALOG_COMMANDS: CommandContribution[] = [
  {
    id: PAGED_INSERT_TABLE_DIALOG,
    get title() {
      return t(M.command);
    },
    category: "Insert",
    when: insertApplies,
    handler: (paged) => openInsertTable(scopeOf(paged)),
  },
];

export const INSERT_TABLE_DIALOG_MENU_ITEMS: RouteContribution[] = [
  placed(PAGED_INSERT_TABLE_DIALOG, { when: insertApplies }),
];

export function InsertTableDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  return open ? <InsertTableForm close={() => store.set(false)} /> : null;
}

/** A whole number in 1…max, or null. */
export function countOf(text: string, max: number): number | null {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

function InsertTableForm({ close }: { close: () => void }) {
  const strings = useStrings();
  const registries = useRegistries();
  const [rows, setRows] = useState(String(DEFAULT_TABLE_SIZE.rows));
  const [cols, setCols] = useState(String(DEFAULT_TABLE_SIZE.cols));
  useEscapeHandler({
    id: "paged.insertTableDialog",
    tier: "modal",
    isActive: () => true,
    resolve: () => close(),
  });
  const r = countOf(rows, MAX_TABLE_ROWS);
  const c = countOf(cols, MAX_TABLE_COLS);
  const insert = () => {
    if (r === null || c === null) return;
    close();
    void registries.commands.invoke(PAGED_INSERT_TABLE, { rows: r, cols: c });
  };
  return (
    <ModalDialog
      onClose={close}
      dismissOnOutside
      data-insert-table-dialog=""
      style={dialogStyle}
    >
      <ModalDialogTitle id="insert-table-title" style={titleStyle}>
        {strings.t(M.title)}
      </ModalDialogTitle>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          insert();
        }}
      >
        <div style={{ display: "flex", gap: 12 }}>
          <label style={labelStyle}>
            {strings.t(M.rows)}
            <input
              data-insert-table-rows=""
              inputMode="numeric"
              value={rows}
              aria-invalid={r === null}
              onChange={(e) => setRows(e.currentTarget.value)}
              style={fieldStyle}
            />
          </label>
          <label style={labelStyle}>
            {strings.t(M.cols)}
            <input
              data-insert-table-cols=""
              inputMode="numeric"
              value={cols}
              aria-invalid={c === null}
              onChange={(e) => setCols(e.currentTarget.value)}
              style={fieldStyle}
            />
          </label>
        </div>
        <div style={footerStyle}>
          <button type="button" onClick={close} style={secondaryButton}>
            {strings.t(M.cancel)}
          </button>
          <button
            type="submit"
            data-insert-table-ok=""
            disabled={r === null || c === null}
            style={primaryButton}
          >
            {strings.t(M.insert)}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

const dialogStyle: CSSProperties = {
  width: "min(300px, 92vw)",
  padding: 16,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
  boxShadow: "0 16px 48px rgba(0,0,0,0.5)",
};

const titleStyle: CSSProperties = {
  margin: "0 0 12px",
  fontSize: 14,
  fontWeight: 600,
};

const labelStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  flex: 1,
  fontSize: 12,
};

const fieldStyle: CSSProperties = {
  font: "inherit",
  padding: "5px 8px",
  borderRadius: radius.sm,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
};

const footerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
  marginTop: 14,
};

const secondaryButton: CSSProperties = {
  padding: "6px 14px",
  borderRadius: 7,
  fontSize: 12,
  cursor: "pointer",
  border: `1px solid ${color.border}`,
  background: "transparent",
  color: color.fg,
};

const primaryButton: CSSProperties = {
  ...secondaryButton,
  background: color.primary,
  color: color.primaryFg,
};
