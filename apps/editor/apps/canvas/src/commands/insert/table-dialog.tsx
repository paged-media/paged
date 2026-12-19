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
// story, else in a new text frame, one undo step either way. The command
// and the open state load with the editor, the form (`table-form.tsx`) the
// first time it opens.

import {
  type CommandContribution,
  createValueStore,
  Deferred,
  type EditorScope,
  lazyPart,
  placed,
  documentScoped,
  type RouteContribution,
  scopeOf,
  useScoped,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";
import { useSyncExternalStore } from "react";

import { insertApplies } from "./guards";

export const M = defineMessages("app.insertTableDialog", {
  command: "Insert table…",
  title: "Insert table",
  rows: "Rows",
  cols: "Columns",
  insert: "Insert",
  cancel: "Cancel",
});

export const PAGED_INSERT_TABLE_DIALOG = "paged.insert.tableDialog";

const OPEN = documentScoped("insertTableDialog", () => createValueStore(false));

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

const InsertTableForm = lazyPart(() =>
  import("./table-form").then((m) => ({ default: m.InsertTableForm })),
);

export function InsertTableDialog() {
  const store = useScoped(OPEN);
  const open = useSyncExternalStore(store.subscribe, store.get, store.get);
  return open ? (
    <Deferred onFailed={() => store.set(false)}>
      <InsertTableForm close={() => store.set(false)} />
    </Deferred>
  ) : null;
}

/** A whole number in 1…max, or null. */
export function countOf(text: string, max: number): number | null {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}
