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

// One control of the control bar drawn by the host (editor ADR 1254): a
// control with a `property` and no `render` is the inspector's field of
// that property in the bar's form. Same door (`host.objects`), same draft
// key (`fieldDraftKey`: the bar's leading and the inspector's leading over
// the same text share one draft), same standing (inherited, local,
// locked), and a local value offers the inspector's reset
// (`useResetProperty`, the engine's `clearProperty`) where the engine
// can clear it. A `command` control is a button that runs the command.

import type { ControlContribution } from "@paged-media/plugin-api";
import { enumMemberLabel, FieldSelect } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import { NumericField } from "@paged-media/ui";

import { fieldDraftKey, useFieldDraft } from "../../catalog/field-draft";
import { useObjectField } from "../../catalog/object-field";
import type { ShellValueType } from "../../catalog/object-model-types";
import { FIELD } from "../../catalog/messages";
import {
  fieldValueStateOf,
  optionsFor,
} from "../../catalog/property-field-model";
import {
  usePropertyProvenance,
  useResetProperty,
  withProvenance,
} from "../../catalog/property-provenance";
import { useRegistries } from "../../state/registries-context";
import { CONTROL_BAR as M } from "./messages";
import { PROPERTY_PIN } from "./bar-arrangement";
import { BAR_CONTEXT } from "./contexts";

function numberOf(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (
    value &&
    typeof value === "object" &&
    typeof (value as { value?: unknown }).value === "number"
  )
    return (value as { value: number }).value;
  return null;
}

const NUMERIC = new Set(["number", "length", "angle", "percent"]);

/** A path pinned from search has no type of its own: its editor follows
 *  the path's schema row (a switch, a menu, a length, a number in points,
 *  an angle, a percentage; anything else a readout). */
function drawnAs(
  control: ControlContribution,
  type: ShellValueType | undefined,
): ControlContribution {
  if (!control.id.startsWith(PROPERTY_PIN) || !type) return control;
  switch (type.kind) {
    case "bool":
      return { ...control, type: "toggle" };
    case "enum":
      return { ...control, type: "select" };
    case "length":
      return { ...control, type: "length" };
    case "number":
      if (type.unit === "deg") return { ...control, type: "angle" };
      if (type.unit === "percent") return { ...control, type: "percent" };
      return {
        ...control,
        type: "number",
        ...(type.unit === "pt" ? { unitPolicy: "points" as const } : {}),
      };
    default:
      return { ...control, type: "readout" };
  }
}

/** A property control as the bar draws it. */
export function BarPropertyField({
  control: contributed,
  context,
  placement,
}: {
  control: ControlContribution;
  context: string;
  placement: "bar" | "more";
}) {
  const strings = useStrings();
  const path = contributed.property!;
  const scope =
    context === BAR_CONTEXT.text || context === BAR_CONTEXT.cell
      ? "content"
      : "element";
  const field = useObjectField({ path, scope });
  const control = drawnAs(contributed, field.row?.type);
  const provenance = usePropertyProvenance(path, {
    addresses: field.addresses,
    scope,
  });
  const reset = useResetProperty(provenance);
  const draftKey =
    field.addresses.length > 0 ? fieldDraftKey(path, field.addresses) : null;
  const { draft, setText } = useFieldDraft(draftKey, `bar.${placement}`);
  const s = field.state;
  const value = "value" in s ? s.value : null;
  const standing = fieldValueStateOf(withProvenance(s, provenance), (v) =>
    String(numberOf(v) ?? v),
  );
  const commit = field.commit;
  const testId = { "data-control-id": control.id, "data-property": path };

  if (NUMERIC.has(control.type)) {
    const unit =
      control.unitPolicy ??
      (control.type === "length"
        ? "document"
        : control.type === "angle" || control.type === "percent"
          ? "fixed"
          : "none");
    const n = numberOf(value);
    const local = standing?.state === "local";
    return (
      <span
        {...testId}
        data-field-standing={standing?.state ?? s.state}
        style={{ display: "inline-flex", alignItems: "center", gap: 2 }}
      >
        <NumericField
          variant="bar"
          aria-label={control.label}
          title={
            field.error ? `${control.label} — ${field.error}` : control.label
          }
          value={n}
          mixed={s.state === "mixed"}
          length={unit === "document"}
          suffix={
            control.type === "angle"
              ? "°"
              : control.type === "percent"
                ? "%"
                : unit === "points"
                  ? "pt"
                  : undefined
          }
          readOnly={!commit}
          onCommit={commit ? (v) => void commit(v) : undefined}
          draft={draft?.text ?? null}
          onDraft={setText}
          // The standing as every surface gives it, a mixed one with its
          // count ("Mixed: 2 different values").
          {...(standing ? { state: standing } : {})}
          {...(reset && local ? { onReset: () => void reset() } : {})}
          dataAttributes={{ "data-control-field": control.id }}
        />
        {local && !reset ? (
          <span
            data-reset-unavailable=""
            role="note"
            title={strings.t(M.resetUnavailable)}
            aria-label={strings.t(M.resetUnavailable)}
            style={{ width: 6 }}
          />
        ) : null}
      </span>
    );
  }

  if (control.type === "toggle") {
    const on = value === true;
    return (
      <button
        type="button"
        {...testId}
        aria-pressed={on}
        aria-label={control.label}
        title={control.label}
        disabled={!commit}
        onClick={() => void commit?.(!on)}
        style={{
          ...buttonStyle,
          background: on ? "var(--pg-selected-ref)" : "transparent",
          color: on ? "var(--pg-link)" : "var(--pg-fg)",
        }}
      >
        {control.label.slice(0, 2)}
      </button>
    );
  }

  if (control.type === "select") {
    // The inspector's options: an enum's members in words, never the
    // engine's identifiers, and Mixed over targets that differ (11.05).
    const type = field.row?.type;
    const options = type?.kind === "enum" ? optionsFor(type) : [];
    const current = typeof value === "string" ? value : "";
    return (
      <FieldSelect
        {...testId}
        aria-label={control.label}
        title={control.label}
        value={s.state === "value" ? current : ""}
        disabled={!commit}
        onChange={(e) => {
          if (e.target.value !== "") void commit?.(e.target.value);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        style={selectStyle}
      >
        {s.state !== "value" ? (
          <option value="" disabled>
            {s.state === "mixed" ? strings.t(FIELD.mixed) : "—"}
          </option>
        ) : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {current && !options.some((o) => o.value === current) ? (
          <option value={current}>{enumMemberLabel(current)}</option>
        ) : null}
      </FieldSelect>
    );
  }

  // readout and swatch: the value as words.
  return (
    <span {...testId} style={readoutStyle} title={control.label}>
      {s.state === "mixed"
        ? "—"
        : value === null
          ? "—"
          : String(numberOf(value) ?? value)}
    </span>
  );
}

/** A command control: a button that runs it. */
export function BarCommandButton({
  control,
}: {
  control: ControlContribution;
}) {
  const registries = useRegistries();
  return (
    <button
      type="button"
      data-control-id={control.id}
      data-command={control.command}
      aria-label={control.label}
      title={control.label}
      onClick={() => void registries.commands.invoke(control.command!)}
      style={buttonStyle}
    >
      {control.label}
    </button>
  );
}

const buttonStyle: React.CSSProperties = {
  height: 26,
  minWidth: 26,
  padding: "0 6px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const selectStyle: React.CSSProperties = {
  height: 26,
  maxWidth: 180,
  padding: "0 4px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "var(--pg-muted)",
  color: "var(--pg-fg)",
  fontSize: 12,
};

const readoutStyle: React.CSSProperties = {
  fontVariantNumeric: "tabular-nums",
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
};
