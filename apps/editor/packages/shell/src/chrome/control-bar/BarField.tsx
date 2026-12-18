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
//
// Three readings a numeric field keeps apart (study 09.18): Mixed (the
// targets differ, with how many values), Auto (the value is unset and
// computed: leading), and UNRESOLVED (the field cannot say yet: the
// selection's story range or its value is still being read, or the read
// failed). An unresolved field shows "…", is not editable and writes
// nothing; leaving any of them untouched writes nothing either.
//
// The Local badge (09.17) is the word "Local" beside the value, and it is
// the reset: pressing it takes that one override off (`clearProperty` on
// that one path, one undo step); the other properties of the text keep
// theirs.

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
import { useOptionalContentSelection } from "../../state/content-selection-context";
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

/** The field cannot say its value yet (study 09.18): a text selection
 *  whose story range is not read, targets whose values are not read, or a
 *  read that failed. */
export function isUnresolved(
  field: {
    state: { state: string; code?: string };
    addresses: readonly string[];
    targets: readonly { address: string }[];
  },
  textSelected: boolean,
): boolean {
  if (field.state.state === "refused" && field.state.code === "failed")
    return true;
  if (field.addresses.length === 0) return textSelected;
  return (
    field.targets.length !== field.addresses.length ||
    field.targets.some((t, i) => t.address !== field.addresses[i])
  );
}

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
  const contentSelection = useOptionalContentSelection()?.contentSelection;
  const textSelected = scope === "content" && !!contentSelection;
  const unresolved = isUnresolved(field, textSelected);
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
    // Unset: the schema's default where it has one (tracking 0), else
    // the value is computed and reads Auto (leading).
    const fallback =
      typeof field.row?.default === "number" ? field.row.default : null;
    const n = numberOf(value) ?? fallback;
    // Mixed by the field's read or by the provenance read (a range whose
    // runs differ reads null from the engine, its provenance mixed).
    const mixed =
      !unresolved && (s.state === "mixed" || standing?.state === "mixed");
    const auto =
      !unresolved &&
      !mixed &&
      "value" in s &&
      numberOf(value) === null &&
      n === null;
    const local = !unresolved && standing?.state === "local";
    const resetTo =
      standing?.state === "local" && standing.inherited !== undefined
        ? strings.t(M.resetNameTo, {
            name: control.label,
            value:
              unit === "points" && /^-?[\d.]+$/.test(standing.inherited)
                ? `${standing.inherited} pt`
                : standing.inherited,
          })
        : strings.t(M.reset, { name: control.label });
    return (
      <span
        {...testId}
        data-field-standing={
          unresolved
            ? "unresolved"
            : auto
              ? "auto"
              : (standing?.state ?? s.state)
        }
        style={{ display: "inline-flex", alignItems: "center", gap: 2 }}
      >
        <NumericField
          variant="bar"
          aria-label={control.label}
          title={
            unresolved
              ? strings.t(M.unresolvedTitle, { name: control.label })
              : field.error
                ? `${control.label} — ${field.error}`
                : control.label
          }
          value={unresolved || mixed ? null : n}
          mixed={mixed}
          {...(unresolved ? { displayText: "…" } : {})}
          {...(auto ? { unsetText: strings.t(M.auto) } : {})}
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
          readOnly={!commit || unresolved}
          onCommit={commit && !unresolved ? (v) => void commit(v) : undefined}
          draft={draft?.text ?? null}
          onDraft={setText}
          // The standing as every surface gives it, a mixed one with its
          // count ("Mixed: 2 different values"); its reset is the Local
          // badge below.
          {...(standing && !unresolved ? { state: standing } : {})}
          dataAttributes={{ "data-control-field": control.id }}
        />
        {unresolved ? (
          <span data-field-unresolved="" className="sr-only">
            {strings.t(M.unresolved)}
          </span>
        ) : null}
        {local && reset ? (
          <button
            type="button"
            data-local-reset={control.id}
            aria-label={resetTo}
            title={resetTo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void reset()}
            style={localBadge}
          >
            {strings.t(M.local)}
          </button>
        ) : null}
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
        value={s.state === "value" && !unresolved ? current : ""}
        disabled={!commit || unresolved}
        data-field-standing={unresolved ? "unresolved" : s.state}
        onChange={(e) => {
          if (e.target.value !== "") void commit?.(e.target.value);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        style={selectStyle}
      >
        {s.state !== "value" || unresolved ? (
          <option value="" disabled>
            {unresolved
              ? "…"
              : s.state === "mixed"
                ? strings.t(FIELD.mixed)
                : "—"}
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
    <span
      {...testId}
      data-field-standing={unresolved ? "unresolved" : s.state}
      style={readoutStyle}
      title={control.label}
    >
      {unresolved
        ? "…"
        : s.state === "mixed"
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

const localBadge: React.CSSProperties = {
  height: 18,
  padding: "0 5px",
  border: "1px solid var(--pg-primary)",
  borderRadius: 9,
  background: "transparent",
  color: "var(--pg-primary)",
  font: "inherit",
  fontSize: 10.5,
  fontWeight: 600,
  lineHeight: "16px",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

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
