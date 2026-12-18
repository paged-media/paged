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

// The control bar's field primitives (editor ADR 1254): one numeric field,
// one property select and the readers behind them, drawn by the current
// cockpit's bar (`cockpit/control-bar.tsx`) and by the host's controls in
// the Direct Layout bar (`./contributions.tsx`) alike. One implementation:
// a field the two bars both show is the same component over the same door.

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { onDocumentChange } from "@paged-media/client";
import { FieldSelect } from "@paged-media/panel-kit";
import { useCanvasClient, useObjectProperty } from "@paged-media/shell";
import {
  NumericField,
  useDocumentUnit,
  type NumericCommitMeta,
} from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.controlBarFields", {
  mixed: "— mixed —",
});

export type Prop = ReturnType<typeof useObjectProperty>;

/** A numeric property's value, its schema default where it is unset on a
 *  writable target, "mixed", or null. */
export function readNumber(field: Prop): number | null | "mixed" {
  const s = field.state;
  if (s.state === "mixed") return "mixed";
  // Unset on a writable target reads as the schema's default (an
  // untouched frame's opacity is 100, not blank).
  if (
    s.state === "absent" &&
    field.commit &&
    typeof field.row?.default === "number"
  ) {
    return field.row.default;
  }
  if (s.state !== "value") return null;
  const v = s.value as unknown;
  // Inherited (the run sets nothing): the schema default when it has one.
  if (v === null && typeof field.row?.default === "number")
    return field.row.default;
  if (typeof v === "number") return v;
  if (
    v &&
    typeof v === "object" &&
    typeof (v as { value?: unknown }).value === "number"
  )
    return (v as { value: number }).value;
  return null;
}

export interface NumFieldProps {
  label: string;
  title: string;
  value: number | null | "mixed";
  unit: string;
  onCommit: ((n: number, meta: NumericCommitMeta) => void) | null;
  min?: number;
  max?: number;
  step?: number;
  digits?: number;
  testId: string;
  /** The object-model read verdict, stamped for scripts and specs. */
  fieldState?: string;
  placeholder?: string;
  /** Relative write for a step (a move by `delta`), where an absolute
   *  commit would be computed against a position not yet re-read. */
  onStep?: (delta: number, meta: NumericCommitMeta) => void;
  /** A scrub's live value (its writes share `meta.coalesceKey`: one undo
   *  step), and its cancel (put back what was there). */
  onPreview?: (n: number, meta: NumericCommitMeta) => void;
  onCancelPreview?: (meta: NumericCommitMeta) => void;
  /** With `bareLabel`, a glyph that is the field's scrub handle (the bar
   *  draws the label above the field, the handle stays beside it). */
  scrubIcon?: string;
  /** A geometry length: shown and stepped in the document unit (ADR 245);
   *  `value`, `min` and the commits stay in points. */
  length?: boolean;
  /** The draft this field shares with the other views of the same
   *  property (catalog/field-draft.ts): the inspector shows what is typed
   *  here, and the other way round. */
  draft?: string | null;
  onDraft?: (text: string | null) => void;
  /** Hide the label (the Direct Layout bar draws it over the field). */
  bareLabel?: boolean;
}

/** A compact numeric field: label · value · unit on one line — the one
 *  numeric field's `bar` variant: expressions and units ("10mm + 2pt",
 *  "+=5"), Enter or blur commits, Escape reverts, ↑/↓ steps (⇧ ×10), the
 *  label scrubs (one commit on release), a mixed selection reads "Mixed".
 *  Read-only (no commit) renders muted. */
export function NumField(p: NumFieldProps) {
  const docUnit = useDocumentUnit();
  const title = p.length ? p.title.replace("(pt)", `(${docUnit})`) : p.title;
  const commit = p.onCommit;
  return (
    <NumericField
      variant="bar"
      label={p.bareLabel ? undefined : p.label}
      icon={p.bareLabel ? p.scrubIcon : undefined}
      title={title}
      aria-label={title}
      value={p.value === "mixed" ? null : p.value}
      mixed={p.value === "mixed"}
      length={p.length}
      suffix={p.length ? undefined : p.unit}
      precision={p.length ? undefined : (p.digits ?? 1)}
      min={p.min}
      max={p.max}
      step={p.step ?? 1}
      placeholder={p.placeholder}
      readOnly={!commit || (p.value === null && !p.placeholder)}
      onCommit={commit ? (n, meta) => commit(n, meta) : undefined}
      onStep={p.onStep}
      onPreview={commit ? p.onPreview : undefined}
      onCancelPreview={commit ? p.onCancelPreview : undefined}
      draft={p.onDraft ? (p.draft ?? null) : undefined}
      onDraft={p.onDraft}
      dataAttributes={{
        "data-control-field": p.testId,
        ...(p.fieldState ? { "data-field-state": p.fieldState } : {}),
      }}
    />
  );
}

/** A numeric object-model property as a bar field. */
export function PropertyNum(p: {
  label: string;
  title: string;
  field: Prop;
  unit: string;
  min?: number;
  max?: number;
  step?: number;
  digits?: number;
  testId: string;
  /** Shown when the value is inherited and has no default ("Auto"). */
  placeholder?: string;
  draft?: string | null;
  onDraft?: (text: string | null) => void;
  bareLabel?: boolean;
}) {
  const commit = p.field.commit;
  return (
    <NumField
      label={p.label}
      title={p.field.error ? `${p.title} — ${p.field.error}` : p.title}
      value={readNumber(p.field)}
      unit={p.unit}
      min={p.min}
      max={p.max}
      step={p.step}
      digits={p.digits}
      onCommit={commit ? (n) => void commit(n) : null}
      testId={p.testId}
      fieldState={p.field.state.state}
      placeholder={p.placeholder}
      draft={p.draft}
      onDraft={p.onDraft}
      bareLabel={p.bareLabel}
    />
  );
}

/** `$ID/[No paragraph style]` → `[No paragraph style]`; `Body/Lead` keeps its group. */
export function cleanStyleName(name: string): string {
  return name.replace(/^\$ID\//, "");
}

/** A property chosen from a list, as a bar select. */
export function PropertySelect(p: {
  title: string;
  field: Prop;
  options: ReadonlyArray<readonly [string, string]>;
  width: number;
  testId: string;
}) {
  const strings = useStrings();
  const s = p.field.state;
  const value = s.state === "value" ? String(s.value ?? "") : "";
  const known = p.options.some(([v]) => v === value);
  return (
    <FieldSelect
      title={p.field.error ? `${p.title} — ${p.field.error}` : p.title}
      aria-label={p.title}
      data-control-field={p.testId}
      value={s.state === "value" ? value : "__none__"}
      disabled={!p.field.commit}
      onChange={(e) => {
        if (e.target.value !== "__none__")
          void p.field.commit?.(e.target.value);
      }}
      onKeyDown={(e) => e.stopPropagation()}
      style={{ ...selectBox, width: p.width }}
    >
      {s.state !== "value" && (
        <option value="__none__" disabled>
          {s.state === "mixed" ? strings.t(M.mixed) : p.title}
        </option>
      )}
      {p.options.map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
      {s.state === "value" && !known && value !== "" && (
        <option value={value}>{cleanStyleName(value)}</option>
      )}
    </FieldSelect>
  );
}

interface StyleRow {
  selfId: string;
  name: string;
}

/** A style collection, re-read whenever the document changes. */
export function useStyleRows(
  collection: "paragraphStyles" | "characterStyles",
): StyleRow[] {
  const client = useCanvasClient();
  const [rows, setRows] = useState<StyleRow[]>([]);
  useEffect(() => {
    let live = true;
    const refresh = () =>
      void client
        .collection<StyleRow>(collection)
        .then((r) => live && setRows([...r]))
        .catch(() => live && setRows([]));
    refresh();
    const off = onDocumentChange(client, refresh);
    return () => {
      live = false;
      off();
    };
  }, [client, collection]);
  return rows;
}

export function Label({ children }: { children: ReactNode }) {
  return (
    <span
      className="pg-ui-xs"
      style={{ color: "var(--pg-muted-fg)", paddingLeft: 4 }}
    >
      {children}
    </span>
  );
}

export const valueText: CSSProperties = {
  fontFamily: "var(--font-value, var(--font-sans))",
  fontVariantNumeric: "tabular-nums",
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
};

const selectBox: CSSProperties = {
  height: 28,
  padding: "0 6px",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--chrome-divider)",
  background: "var(--pg-muted)",
  color: "var(--pg-fg)",
  fontFamily: "var(--font-sans)",
  fontSize: 12,
  flexShrink: 0,
};
