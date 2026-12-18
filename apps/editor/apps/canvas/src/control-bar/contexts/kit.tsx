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

// What the object and selection contexts' controls are drawn with (CB-2a):
// a readout, a button, a choice, and the paint control, a swatch chip that
// opens the shell's swatch chooser over one object-model colour path (the
// selection's fill, the new objects' default fill). One door per control:
// a value is read and written through `host.objects`, so a write is one
// undo step and a refusal is reported where every field reports one.

import type { SwatchSummary } from "@paged-media/client";
import {
  SwatchChooser,
  useChipPaint,
  useCollection,
  useEscapeHandler,
  type useObjectProperty,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";
import { useState, type CSSProperties, type ReactNode } from "react";

import { OB } from "./messages";

type Prop = ReturnType<typeof useObjectProperty>;

/** A value the user reads, never edits. */
export function BarReadout({
  testId,
  title,
  children,
}: {
  testId: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      data-control-field={testId}
      role="status"
      title={title}
      style={readoutStyle}
    >
      {children}
    </span>
  );
}

/** A button of the bar. */
export function BarButton({
  testId,
  title,
  onClick,
  disabled,
  pressed,
  keys,
  children,
}: {
  testId: string;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  /** `aria-keyshortcuts`, said with the button. */
  keys?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-control-field={testId}
      title={title}
      aria-pressed={pressed}
      aria-keyshortcuts={keys}
      disabled={disabled}
      onClick={onClick}
      style={{
        ...buttonStyle,
        ...(pressed
          ? { background: "var(--pg-selected-ref)", color: "var(--pg-link)" }
          : {}),
        ...(disabled ? { opacity: 0.5, cursor: "default" } : {}),
      }}
    >
      {children}
    </button>
  );
}

/** A choice from a short list. */
export function BarChoice<V extends string>({
  testId,
  label,
  value,
  options,
  onChange,
  disabled,
  placeholder,
}: {
  testId: string;
  label: string;
  value: V | null;
  options: ReadonlyArray<readonly [V, string]>;
  onChange: (value: V) => void;
  disabled?: boolean;
  /** Shown while `value` is none of the options. */
  placeholder?: string;
}) {
  const known = value !== null && options.some(([v]) => v === value);
  return (
    <select
      data-control-field={testId}
      aria-label={label}
      title={label}
      value={known ? value : ""}
      disabled={disabled}
      onChange={(e) => {
        if (e.target.value !== "") onChange(e.target.value as V);
      }}
      onKeyDown={(e) => e.stopPropagation()}
      style={selectStyle}
    >
      {!known ? (
        <option value="" disabled>
          {placeholder ?? "—"}
        </option>
      ) : null}
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
}

/** What a colour path holds: a swatch, None, Mixed or nothing read. */
export type PaintState =
  | { kind: "swatch"; ref: string }
  | { kind: "none" }
  | { kind: "mixed" }
  | { kind: "unread" };

const NONE_REFS = new Set(["Swatch/None", "None", ""]);

/** The paint a colour field holds. None and Mixed are distinct states. */
export function paintOf(field: Pick<Prop, "state">): PaintState {
  const s = field.state;
  if (s.state === "mixed") return { kind: "mixed" };
  if (s.state !== "value") return { kind: "unread" };
  const v = s.value;
  if (v === null || (typeof v === "string" && NONE_REFS.has(v)))
    return { kind: "none" };
  return typeof v === "string"
    ? { kind: "swatch", ref: v }
    : { kind: "unread" };
}

/** A colour path as a chip that opens the swatch chooser: the swatch's
 *  name, None or Mixed; a pick is one write. */
export function PaintControl({
  field,
  testId,
  label,
}: {
  field: Prop;
  testId: string;
  label: string;
}) {
  const strings = useStrings();
  const swatches = useCollection<SwatchSummary>("swatches") ?? [];
  const [open, setOpen] = useState(false);
  const paint = paintOf(field);
  const ref = paint.kind === "swatch" ? paint.ref : null;
  const { previews } = useChipPaint(ref ? [ref] : []);
  const hex = ref ? (previews.get(ref)?.rgbHex ?? null) : null;
  const name =
    paint.kind === "mixed"
      ? strings.t(OB.mixed)
      : paint.kind === "none"
        ? strings.t(OB.none)
        : paint.kind === "swatch"
          ? (swatches.find((w) => w.selfId === paint.ref)?.name ?? paint.ref)
          : "—";
  const commit = field.commit;
  useEscapeHandler({
    id: `paged.objectBar.paint.${testId}`,
    tier: "menu",
    isActive: () => open,
    resolve: () => setOpen(false),
  });
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        data-control-field={testId}
        data-paint={paint.kind}
        data-paint-ref={ref ?? undefined}
        aria-label={`${label}: ${name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={field.error ? `${label} — ${field.error}` : label}
        disabled={!commit}
        onClick={() => setOpen(!open)}
        style={buttonStyle}
      >
        <span
          aria-hidden="true"
          style={{
            ...chipStyle,
            background:
              paint.kind === "swatch"
                ? (hex ?? "var(--pg-muted)")
                : "transparent",
            backgroundImage:
              paint.kind === "none"
                ? "linear-gradient(135deg, transparent 45%, var(--status-error, #c33) 45% 55%, transparent 55%)"
                : undefined,
          }}
        />
        <span
          style={{ maxWidth: 96, overflow: "hidden", textOverflow: "ellipsis" }}
        >
          {name}
        </span>
      </button>
      {open && commit ? (
        <div
          role="dialog"
          aria-label={label}
          data-paint-popover={testId}
          style={popoverStyle}
        >
          <SwatchChooser
            swatches={swatches}
            view="list"
            none
            current={ref}
            label={strings.t(OB.chooseSwatch)}
            onPick={(id) => {
              setOpen(false);
              void commit(id);
            }}
          />
        </div>
      ) : null}
    </span>
  );
}

export const readoutStyle: CSSProperties = {
  fontFamily: "var(--font-value, var(--font-sans))",
  fontVariantNumeric: "tabular-nums",
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
  lineHeight: "26px",
};

export const buttonStyle: CSSProperties = {
  height: 26,
  minWidth: 26,
  padding: "0 8px",
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const selectStyle: CSSProperties = {
  height: 26,
  maxWidth: 180,
  padding: "0 4px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "var(--pg-muted)",
  color: "var(--pg-fg)",
  fontSize: 12,
};

const chipStyle: CSSProperties = {
  width: 14,
  height: 14,
  borderRadius: 2,
  border: "1px solid var(--chrome-divider)",
  flexShrink: 0,
};

const popoverStyle: CSSProperties = {
  position: "absolute",
  top: "100%",
  left: 0,
  zIndex: 40,
  marginTop: 4,
  width: 240,
  maxHeight: 320,
  overflow: "auto",
  padding: 6,
  background: "var(--pg-panel, var(--pg-bg))",
  border: "1px solid var(--chrome-border)",
  borderRadius: "var(--radius-md)",
  boxShadow: "var(--shadow-floating)",
};
