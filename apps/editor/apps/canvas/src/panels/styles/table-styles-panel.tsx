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

// SDK Phase 5 / gallery pixel-parity — Table Styles panel (deep1
// `TableStyles` card): the REAL table styles, each with its options and
// Delete through the typed core commands.
//
// Direct Layout, the Styles browser (the brief's 16.07): with a table
// cell selected the panel starts from that table: its style and its
// header, body and footer rows as the model counts them, and a row
// assigns its style to the table (`appliedTableStyle`, one undo step).
// New style makes a style and assigns nothing. The fake disabled
// applied-style select, the fixed "Footer · notes" row and the part chips
// are gone (ADR 1248, DL-D6). A preview with the table's own cell content
// waits: the engine's table read names no cell text.
//
// Amended 2026-12-18 (Direct Layout 16.07): with protocol 92's table read
// the panel assigns a style to several tables at once and lists their
// local exceptions (`table-style-apply`): one batch, one undo step.

import {
  displayName,
  useCollectionRead,
  useObjectField,
  useOptionalTableSelection,
} from "@paged-media/shell";
import { LoadFailed } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";
import type { TableStyleSummary, Value } from "@paged-media/client";

import { useAddressOfElement } from "../../document/object-model";
import { CoreCommandButton } from "../../commands/core-command-dialog";
import { StyleOptionsButton } from "./style-options-panel";
import { StylesBrowserTabs } from "./styles-browser";
import { TableStyleApply } from "./table-style-apply";

const M = defineMessages("app.tableStylesPanel", {
  loading: "Loading table styles…",
  newStyleButton: "New table style…",
  newStyle: "New table style",
  empty: "No table styles.",
  delete: "Delete",
  readFailed: "The table styles could not be read.",
  noTable: "Select a table cell to assign a table style to its table.",
  table: "This table",
  source: "Style: {style}",
  noStyle: "[None]",
  regions:
    "{header, plural, one {# header row} other {# header rows}} · {body, plural, one {# body row} other {# body rows}} · {footer, plural, one {# footer row} other {# footer rows}}",
  unknownRegions: "Row counts: Unknown",
  assign: "Assign",
  assigned: "Assigned",
});

const countOf = (v: Value | null): number | null =>
  v &&
  (v.type === "length" || v.type === "number") &&
  typeof v.value === "number"
    ? Math.round(v.value)
    : null;

export function TableStylesPanel() {
  const strings = useStrings();
  const addressOf = useAddressOfElement();
  const read = useCollectionRead<TableStyleSummary>("tableStyles");
  const cell = useOptionalTableSelection()?.cell ?? null;
  // The table's address, remembered with its story (the cell's id).
  const address = cell
    ? addressOf({
        kind: "table",
        id: { story_id: cell.storyId, table_id: cell.tableId },
      })
    : null;
  const at = { targets: address ? [address] : [] };
  const applied = useObjectField({ path: "appliedTableStyle", ...at });
  const rows = countOf(useObjectField({ path: "tableRowCount", ...at }).value);
  const header = countOf(
    useObjectField({ path: "tableHeaderRowCount", ...at }).value,
  );
  const footer = countOf(
    useObjectField({ path: "tableFooterRowCount", ...at }).value,
  );
  const appliedId =
    applied.value?.type === "text" ? (applied.value.value as string) : "";
  const items = read.items;
  if (items === null && read.error === null) {
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        data-table-styles-panel="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  }
  const names = new Map((items ?? []).map((s) => [s.selfId, s.name]));
  const counted = rows !== null && header !== null && footer !== null;
  return (
    <div className="p-0" data-table-styles-panel="ready">
      <StylesBrowserTabs family="table" />
      <div className="p-3">
        {/* ADR 323 §4 — create / delete through the typed core commands
            (core.createTableStyle / core.deleteTableStyle), one undo step. */}
        <div className="mb-2 flex gap-[5px]" data-table-style-actions="">
          <CoreCommandButton
            op="createTableStyle"
            label={strings.t(M.newStyleButton)}
            testId="table-style-new"
            prefill={() => ({
              selfId: `TableStyle/u${Date.now().toString(36)}`,
              name: strings.t(M.newStyle),
            })}
          />
        </div>
        <section
          className="mb-2 flex flex-col gap-1 text-[11px]"
          data-table-style-target={address ?? ""}
        >
          {address ? (
            <>
              <div className="pg-label">{strings.t(M.table)}</div>
              <div data-table-style-source={appliedId}>
                {strings.t(M.source, {
                  style: appliedId
                    ? displayName(names.get(appliedId) ?? appliedId)
                    : strings.t(M.noStyle),
                })}
              </div>
              <div
                data-table-regions={
                  counted
                    ? `${header}/${rows! - header! - footer!}/${footer}`
                    : ""
                }
              >
                {counted
                  ? strings.t(M.regions, {
                      header: header!,
                      body: rows! - header! - footer!,
                      footer: footer!,
                    })
                  : strings.t(M.unknownRegions)}
              </div>
            </>
          ) : (
            <div style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(M.noTable)}
            </div>
          )}
        </section>
        {items && items.length > 0 ? (
          <TableStyleApply
            styles={items}
            selectedTable={cell ? cell.tableId : null}
          />
        ) : null}
        {read.error !== null ? (
          <LoadFailed
            message={strings.t(M.readFailed)}
            detail={read.error}
            onRetry={read.retry}
            attr="data-table-styles-failed"
          />
        ) : !items || items.length === 0 ? (
          <div
            className="text-xs text-muted-foreground"
            data-empty-table-styles
          >
            {strings.t(M.empty)}
          </div>
        ) : (
          <div
            className="overflow-hidden rounded-[8px] border border-input"
            data-table-style-list
          >
            {items.map((s, i) => {
              const on = address !== null && s.selfId === appliedId;
              return (
                <div
                  key={s.selfId}
                  data-style-id={s.selfId}
                  data-applied={on ? "true" : undefined}
                  className="flex items-center px-[10px] py-[6px] text-[11px]"
                  style={{
                    borderTop: i ? "1px solid var(--pg-border)" : "none",
                    color: "var(--pg-fg)",
                  }}
                >
                  <span className="flex-1">{displayName(s.name)}</span>
                  {address && applied.onCommit && (
                    <button
                      type="button"
                      data-apply-table-style={s.selfId}
                      aria-pressed={on}
                      onClick={() =>
                        applied.onCommit?.({
                          type: "text",
                          value: s.selfId,
                        } as Value)
                      }
                      className="shrink-0 rounded-[4px] px-1.5 text-[10px] hover:bg-[var(--pg-muted)]"
                    >
                      {strings.t(on ? M.assigned : M.assign)}
                    </button>
                  )}
                  <StyleOptionsButton family="table" selfId={s.selfId} />
                  <CoreCommandButton
                    op="deleteTableStyle"
                    label={strings.t(M.delete)}
                    testId="table-style-delete"
                    args={{ styleId: `style:table/${s.selfId}` }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
