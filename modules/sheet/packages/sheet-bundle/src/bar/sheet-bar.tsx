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

// The sheet's control bar while a placed frame's cells are edited (Direct
// Layout 09.63, 09.64; sheet ADR 532, amendment of 2026-12-18): controls of
// the `sheet` edit context the host's bar draws, allocates and moves into
// More (extensions ADR 348, amendment 2).
//
//   Back          leave the cells (a cell being typed is entered, as Done)
//   Cell          the sheet, the cell, its formula next to its result and
//                 format, Enter and Cancel. The formula is the session's ONE
//                 open cell edit: the cell editor over the frame, the
//                 surface's own formula field and the Grid panel's formula
//                 bar and cell editor type into the same text, and it stays
//                 bound to its cell while the grid is expanded.
//   Source        where the cells come from: an opened file, a snapshot or a
//                 linked dataset or table (Direct Layout 31.03)
//   Range format  the selection's display format: a kind, a currency and
//                 decimals, written by Format range as one step; values,
//                 formulas and fonts stay
//   View          Expand grid

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
} from "@paged-media/plugin-api";
import { FieldSelect } from "@paged-media/panel-kit";
import { onDidChangeOf, useLive } from "@paged-media/react-live";
import { t, useStrings } from "@paged-media/strings";
import {
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
} from "react";

import { a1OfRange } from "../../../sheet-host-model/src";
import { SOURCE } from "../messages";
import type { FormatTarget, SessionState, WorkbookSession } from "../session";
import { isReadOnlySource, sourceRelationship } from "../source-relationship";
import { formulaShown } from "../surface/formula-shown";
import { requestExpand } from "./expand-request";
import { BAR } from "./messages";
import {
  buildNumberFormat,
  choiceOf,
  CURRENCIES,
  FORMAT_KINDS,
  MAX_DECIMALS,
  readNumberFormat,
  type CurrencyCode,
  type FormatKind,
  type NumberFormatChoice,
} from "./number-format";

/** The edit context the bar belongs to. */
export const SHEET_CONTEXT = "sheet";
const NS = "media.paged.sheet.bar";

/** `D2:D25` as the bar says it: `D2–D25`. */
const rangeWords = (range: string) => range.replace(":", "–");

/** The cells the weight is read over at most (the object model's bound). */
const WEIGHT_CELLS = 256;

/** The choice being made for one range, until it is applied. */
interface RangeForm {
  key: string;
  choice: NumberFormatChoice;
  /** What the last Format range said. */
  note: { text: string; ok: boolean } | null;
}

function createFormStore() {
  let form: RangeForm | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => form,
    set(next: RangeForm | null) {
      form = next;
      for (const l of [...listeners]) l();
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}

const keyOf = (target: FormatTarget) => `${target.sheet}!${target.range}`;

type Engine = NonNullable<SessionState["engine"]>;

/** A cell's shown text and number format; nothing the engine cannot say. */
function cellReads(
  st: Pick<SessionState, "engine" | "activeSheet">,
  at: { row: number; col: number } | null,
): { display: string; numFmt: string | null } {
  const engine = st.engine;
  if (!engine || st.activeSheet === null || !at)
    return { display: "", numFmt: null };
  try {
    return {
      display:
        engine.getRangeValues(
          st.activeSheet,
          a1OfRange(at.row, at.col),
        )[0]?.[0] ?? "",
      numFmt: engine.getStyle?.(st.activeSheet, at.row, at.col).numFmt ?? null,
    };
  } catch {
    return { display: "", numFmt: null };
  }
}

/** The weight of a range's cells (up to WEIGHT_CELLS): one, or mixed. */
function weightOf(
  engine: Engine,
  target: FormatTarget,
): "regular" | "bold" | "mixed" | null {
  const getStyle = engine.getStyle;
  if (!getStyle) return null;
  let seen: boolean | null = null;
  let count = 0;
  for (let r = target.top; r <= target.bottom; r++) {
    for (let c = target.left; c <= target.right; c++) {
      if (++count > WEIGHT_CELLS) return seen ? "bold" : "regular";
      const b = getStyle.call(engine, target.sheet, r, c).bold === true;
      if (seen === null) seen = b;
      else if (seen !== b) return "mixed";
    }
  }
  return seen === null ? null : seen ? "bold" : "regular";
}

/** A range's first cell's number format and its weight. */
function rangeReads(
  st: Pick<SessionState, "engine">,
  target: FormatTarget | null,
): { first: string | null; bold: "regular" | "bold" | "mixed" | null } {
  const engine = st.engine;
  if (!target || !engine?.getStyle) return { first: null, bold: null };
  try {
    return {
      first:
        engine.getStyle(target.sheet, target.top, target.left).numFmt ?? null,
      bold: weightOf(engine, target),
    };
  } catch {
    return { first: null, bold: null };
  }
}

export function makeSheetBar(
  host: BundleHost,
  session: WorkbookSession,
  gridPanelId: string,
): {
  groups: ControlGroupContribution[];
  controls: ControlContribution[];
} {
  const forms = createFormStore();

  /** The cell the bar is about: the open edit's, else the active one. */
  function useCell() {
    const live = useLive(session, onDidChangeOf);
    const st = live.state();
    const edit = live.cellEditState();
    const active = live.activeCell();
    const at = edit ?? active;
    const a1 = at ? a1OfRange(at.row, at.col) : null;
    const { display, numFmt } = cellReads(st, at);
    return {
      live,
      st,
      edit,
      at,
      a1,
      display,
      numFmt,
      readOnly: isReadOnlySource(st.dataSource) || !st.engine,
      // The open edit's own sheet (it stays on it, 31.02), else the active.
      sheetName:
        live.sheets().find((s) => s.id === (edit?.sheet ?? st.activeSheet))
          ?.name ?? null,
    };
  }

  function Back(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    return (
      <button
        type="button"
        data-sheet-bar-back
        title={tr(BAR.backTitle)}
        style={button}
        disabled={!host.supports("shell.exitEditContext@1")}
        onClick={() => {
          // Done is no cancel: a cell still being typed is entered first.
          if (session.isCellEditing()) session.commitCellEdit();
          void host.shell.exitEditContext({ commit: true });
        }}
      >
        {tr(BAR.frame)}
      </button>
    );
  }

  function SheetName(_props: ControlProps): ReactElement {
    const { sheetName } = useCell();
    return (
      <span data-sheet-bar-sheet style={readout}>
        {sheetName ?? "—"}
      </span>
    );
  }

  function CellAddress(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { a1, edit } = useCell();
    return (
      <span
        data-sheet-bar-cell={a1 ?? ""}
        data-sheet-bar-draft={edit ? "" : undefined}
        style={{ ...readout, fontWeight: 600 }}
      >
        {a1 ?? tr(BAR.noCell)}
      </span>
    );
  }

  function Formula(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const cell = useCell();
    const shown = cell.edit
      ? cell.edit.text
      : cell.at
        ? formulaShown(session, cell.at.row, cell.at.col)
        : "";
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
      // The field owns its keys: the canvas and the host see none of them.
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        session.commitCellEdit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        session.cancelCellEdit();
      }
    };
    return (
      <input
        data-sheet-bar-formula
        data-formula-draft={cell.edit && cell.a1 ? cell.a1 : undefined}
        aria-label={
          cell.a1 ? tr(BAR.formulaFor, { cell: cell.a1 }) : tr(BAR.formula)
        }
        spellCheck={false}
        disabled={!cell.at || cell.readOnly}
        value={shown}
        onChange={(e) => void session.setCellEditText(e.currentTarget.value)}
        onKeyDown={onKeyDown}
        style={{
          ...field,
          width: 200,
          fontFamily: "var(--font-mono, monospace)",
        }}
      />
    );
  }

  function Result(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { display, a1 } = useCell();
    return (
      <span
        data-sheet-bar-result
        title={a1 ? tr(BAR.resultTitle, { cell: a1 }) : undefined}
        style={readout}
      >
        {display === "" ? "—" : display}
      </span>
    );
  }

  function Format(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { numFmt, at } = useCell();
    const read = readNumberFormat(numFmt);
    const words =
      read.kind === "currency"
        ? (read.currency ?? tr(BAR.currency))
        : tr(BAR[read.kind]);
    return (
      <span
        data-sheet-bar-format={read.kind}
        title={numFmt ?? ""}
        style={readout}
      >
        {at ? words : "—"}
      </span>
    );
  }

  function Input(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { edit, a1 } = useCell();
    const cell = a1 ?? "";
    return (
      <span style={row}>
        <button
          type="button"
          data-sheet-bar-enter
          aria-label={tr(BAR.enter)}
          title={tr(BAR.enterTitle, { cell })}
          disabled={!edit}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void session.commitCellEdit()}
          style={iconButton}
        >
          ✓
        </button>
        <button
          type="button"
          data-sheet-bar-cancel
          aria-label={tr(BAR.cancel)}
          title={tr(BAR.cancelTitle, { cell })}
          disabled={!edit}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => session.cancelCellEdit()}
          style={iconButton}
        >
          ✕
        </button>
      </span>
    );
  }

  function Source(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const live = useLive(session, onDidChangeOf);
    const rel = sourceRelationship(live.state());
    const words =
      rel.kind === "none"
        ? tr(BAR.noSource)
        : rel.kind === "file"
          ? tr(BAR.file)
          : rel.kind === "snapshot"
            ? tr(BAR.snapshot)
            : rel.kind === "live"
              ? tr(BAR.linked)
              : rel.writable
                ? tr(BAR.sourceTable)
                : tr(BAR.query);
    const detail =
      rel.kind === "none"
        ? undefined
        : rel.kind === "file"
          ? tr(SOURCE.file, { name: rel.name })
          : rel.kind === "snapshot"
            ? tr(SOURCE.snapshot, { name: rel.name, revision: rel.revision })
            : rel.kind === "live"
              ? tr(SOURCE.live, { name: rel.name, revision: rel.revision })
              : rel.writable
                ? tr(SOURCE.table, { name: rel.name })
                : tr(SOURCE.query, { name: rel.name });
    return (
      <span data-sheet-bar-source={rel.kind} title={detail} style={readout}>
        {words}
      </span>
    );
  }

  function Expand(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    return (
      <button
        type="button"
        data-sheet-bar-expand
        title={tr(BAR.expandTitle)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          // The surface showing the grid takes it full screen; without one
          // the Grid panel opens, its own Expand a click away.
          if (!requestExpand(session)) host.shell.openPanel(gridPanelId);
        }}
        style={button}
      >
        {tr(BAR.expand)}
      </button>
    );
  }

  /** The range the format group acts on and the choice made for it. */
  function useRange() {
    const live = useLive(session, onDidChangeOf);
    const form = useSyncExternalStore(forms.subscribe, forms.get, forms.get);
    const target = live.formatTarget();
    const { first, bold } = rangeReads(live.state(), target);
    const key = target ? keyOf(target) : null;
    const own = form && key !== null && form.key === key ? form : null;
    const choice = own?.choice ?? choiceOf(first);
    const set = (patch: Partial<NumberFormatChoice>) => {
      if (key !== null)
        forms.set({ key, choice: { ...choice, ...patch }, note: null });
    };
    return { target, choice, set, bold, note: own?.note ?? null, key };
  }

  function RangeReadout(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { target } = useRange();
    const count = target
      ? (target.bottom - target.top + 1) * (target.right - target.left + 1)
      : 0;
    return (
      <span data-sheet-bar-range={target?.range ?? ""} style={readout}>
        {target
          ? tr(BAR.rangeCells, { range: rangeWords(target.range), count })
          : tr(BAR.noCell)}
      </span>
    );
  }

  function FormatKindSelect(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { target, choice, set } = useRange();
    return (
      <FieldSelect
        data-sheet-bar-format-kind
        aria-label={tr(BAR.format)}
        value={choice.kind}
        disabled={!target}
        onChange={(e) => set({ kind: e.currentTarget.value as FormatKind })}
        onKeyDown={(e) => e.stopPropagation()}
        style={field}
      >
        {FORMAT_KINDS.map((k) => (
          <option key={k} value={k}>
            {tr(BAR[k])}
          </option>
        ))}
      </FieldSelect>
    );
  }

  function CurrencySelect(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { target, choice, set } = useRange();
    return (
      <FieldSelect
        data-sheet-bar-currency
        aria-label={tr(BAR.currency)}
        value={choice.currency}
        disabled={!target || choice.kind !== "currency"}
        onChange={(e) =>
          set({ currency: e.currentTarget.value as CurrencyCode })
        }
        onKeyDown={(e) => e.stopPropagation()}
        style={field}
      >
        {CURRENCIES.map((c) => (
          <option key={c.code} value={c.code}>
            {c.code}
          </option>
        ))}
      </FieldSelect>
    );
  }

  function Decimals(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { target, choice, set } = useRange();
    const NumericField = host.widgets.NumericField;
    return (
      <span data-sheet-bar-decimals={choice.decimals}>
        <NumericField
          value={choice.kind === "general" ? null : choice.decimals}
          min={0}
          max={MAX_DECIMALS}
          step={1}
          precision={0}
          disabled={!target || choice.kind === "general"}
          ariaLabel={tr(BAR.decimals)}
          onCommit={(n) => set({ decimals: Math.round(n) })}
        />
      </span>
    );
  }

  function Weight(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { bold } = useRange();
    return (
      <span data-sheet-bar-weight={bold ?? ""} style={readout}>
        {bold === null ? "—" : tr(BAR[bold])}
      </span>
    );
  }

  function Apply(_props: ControlProps): ReactElement {
    const { t: tr } = useStrings();
    const { target, choice, note, key } = useRange();
    const words = target ? rangeWords(target.range) : "";
    return (
      <span style={row}>
        <button
          type="button"
          data-sheet-bar-format-range
          title={tr(BAR.formatRangeTitle, { range: words })}
          disabled={!target}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (!target || key === null) return;
            // One write of the display format: values, formulas and fonts
            // are not part of the patch.
            const out = session.setStyle({ numFmt: buildNumberFormat(choice) });
            forms.set({
              key,
              choice,
              note: out.ok
                ? { text: tr(BAR.formatted, { range: words }), ok: true }
                : { text: out.message, ok: false },
            });
          }}
          style={button}
        >
          {tr(BAR.formatRange)}
        </button>
        {note ? (
          <span
            role="status"
            data-sheet-bar-format-note={note.ok ? "ok" : "refused"}
            style={{
              ...readout,
              color: note.ok ? "var(--pg-muted-fg)" : "var(--pg-danger)",
            }}
          >
            {note.text}
          </span>
        ) : null}
      </span>
    );
  }

  const ctx = [SHEET_CONTEXT];
  const group = (
    id: string,
    label: string,
    order: number,
    rest: Partial<ControlGroupContribution> = {},
  ): ControlGroupContribution => ({
    id: `${NS}.${id}`,
    label,
    contexts: ctx,
    order,
    ...rest,
  });
  const control = (
    groupId: string,
    id: string,
    label: string,
    render: ControlContribution["render"],
    rest: Partial<ControlContribution> = {},
  ): ControlContribution => ({
    id: `${NS}.${groupId}.${id}`,
    label,
    contexts: ctx,
    group: `${NS}.${groupId}`,
    type: "custom",
    render,
    ...rest,
  });
  return {
    groups: [
      group("back", t(BAR.back), 1, { priority: 95, collapse: "never" }),
      group("cell", t(BAR.cell), 10, {
        priority: 90,
        collapse: "never",
        compact: { hides: [`${NS}.cell.sheet`, `${NS}.cell.format`] },
      }),
      group("range", t(BAR.rangeFormat), 20, {
        priority: 60,
        collapse: "label",
        detail: {
          panel: "media.paged.sheet.panel.properties",
          section: "range",
        },
      }),
      group("source", t(BAR.source), 30, { priority: 40 }),
      group("view", t(BAR.view), 90, { priority: 30 }),
    ],
    controls: [
      control("back", "frame", t(BAR.back), Back, { minWidth: 64 }),
      control("cell", "sheet", t(BAR.sheet), SheetName, { minWidth: 64 }),
      control("cell", "address", t(BAR.cell), CellAddress, { minWidth: 40 }),
      control("cell", "formula", t(BAR.formula), Formula, {
        minWidth: 200,
        priority: 95,
      }),
      control("cell", "result", t(BAR.result), Result, { minWidth: 64 }),
      control("cell", "format", t(BAR.format), Format, { minWidth: 48 }),
      control("cell", "input", t(BAR.input), Input, { minWidth: 60 }),
      control("range", "range", t(BAR.range), RangeReadout, { minWidth: 110 }),
      control("range", "format", t(BAR.format), FormatKindSelect, {
        minWidth: 96,
      }),
      control("range", "currency", t(BAR.currency), CurrencySelect, {
        minWidth: 64,
      }),
      control("range", "decimals", t(BAR.decimals), Decimals, { minWidth: 64 }),
      control("range", "weight", t(BAR.weight), Weight, { minWidth: 56 }),
      control("range", "apply", t(BAR.apply), Apply, { minWidth: 96 }),
      control("source", "kind", t(BAR.source), Source, { minWidth: 80 }),
      control("view", "expand", t(BAR.view), Expand, { minWidth: 88 }),
    ],
  };
}

/** Register the bar where the host draws controls; the teardown. */
export function contributeSheetBar(
  host: BundleHost,
  session: WorkbookSession,
  gridPanelId: string,
): () => void {
  if (!host.supports("contribute.control@1")) return () => {};
  const { groups, controls } = makeSheetBar(host, session, gridPanelId);
  const disposables = [
    ...groups.map((g) => host.contribute.controlGroup(g)),
    ...controls.map((c) => host.contribute.control(c)),
  ];
  return () => {
    for (const d of disposables) d.dispose();
  };
}

const row: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
};

const readout: CSSProperties = {
  fontSize: 14,
  color: "var(--pg-text-primary)",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};

const field: CSSProperties = {
  height: "var(--bar-control-h, 32px)",
  padding: "0 6px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 14,
};

const button: CSSProperties = {
  height: "var(--bar-control-h, 32px)",
  padding: "0 10px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontSize: 14,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const iconButton: CSSProperties = { ...button, width: 26, padding: 0 };
