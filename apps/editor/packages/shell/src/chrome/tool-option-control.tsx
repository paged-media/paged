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

// A tool's option fields (Concept 1, T8; extensions ADR 348), each bound
// to the tool-settings store (app-state): single-property writes, no
// document mutation. One set of options, read alike (Direct Layout
// 12.12): the rail's double-click popover (ToolOptionsPopover.tsx,
// which loads this on demand), Settings ▸ Tool
// options and the control bar (chrome/control-bar/tool-options.tsx),
// which import it.

import type { ToolOptionPreset } from "@paged-media/plugin-api";
import {
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useStrings } from "@paged-media/strings";
import {
  formatLength,
  KitCheckbox,
  NumberInput,
  NumericField,
  useDocumentUnit,
} from "@paged-media/ui";
import { FieldSelect } from "@paged-media/panel-kit";

import { useToolSettings } from "../state/tool-settings-context";
import {
  shownToolOptions,
  type ToolOptionField,
  type ToolOptionsSpec,
  type ToolSettings,
} from "../tools/tool-options";
import { BarSelect } from "./control-bar/BarSelect";
import { TOOL_OPTIONS } from "./messages";

/** The settings of `toolId`, followed: a field shows what was last
 *  written, and the conditions (`when`) follow the values they read. */
export function useToolOptionValues(toolId: string): ToolSettings {
  const settings = useToolSettings();
  // `get` builds a fresh object; the snapshot is its JSON so an unchanged
  // store reads as unchanged (useSyncExternalStore compares snapshots).
  const json = useSyncExternalStore(
    (onChange) => settings.subscribe(toolId, onChange),
    () => JSON.stringify(settings.get(toolId)),
  );
  return JSON.parse(json) as ToolSettings;
}

/** A spec's fields, each bound to the tool-settings store: the ones whose
 *  condition holds (extensions ADR 348, amendment 2: the star inset only
 *  while Star is on). */
export function ToolOptionsFields({ spec }: { spec: ToolOptionsSpec }) {
  const values = useToolOptionValues(spec.toolId);
  return (
    <>
      {shownToolOptions(spec, values).map((field) =>
        // A switch's row is its own label (a label holds no other).
        field.kind === "toggle" && !field.readout && !field.preset?.length ? (
          <ToolOptionControl
            key={field.key}
            toolId={spec.toolId}
            field={field}
            row
          />
        ) : (
          <label key={field.key} style={rowStyle}>
            <span style={labelStyle}>{field.label}</span>
            <ToolOptionControl toolId={spec.toolId} field={field} />
          </label>
        ),
      )}
    </>
  );
}

/**
 * One option's control, bound to the tool-settings store: a number field,
 * a switch or a list; a READOUT (amendment 2: a value the tool writes) as
 * text the user cannot edit; and a field's PRESETS as a list beside it,
 * which writes every value a preset names at once. The popover, Settings ▸
 * Tool options and the control bar (`chrome/control-bar/tool-options.tsx`)
 * draw the same control.
 */
export function ToolOptionControl({
  toolId,
  field,
  bare = false,
  row = false,
}: {
  toolId: string;
  field: ToolOptionField;
  /** The bar draws the label above; the control names itself only for
   *  assistive technology. */
  bare?: boolean;
  /** A switch draws its whole row, its label first (the fields' list). */
  row?: boolean;
}) {
  const strings = useStrings();
  const settings = useToolSettings();
  const values = useToolOptionValues(toolId);
  const unit = useDocumentUnit();
  const current = values[field.key];
  const presets = field.preset ?? [];
  const Menu = bare ? BarSelect : RowSelect;

  if (field.readout) {
    // A length the tool reads in points is shown in the document's unit
    // (editor ADR 245), its sign kept (the measure's Across and Down).
    const length = field.kind === "number" && field.unit === "pt";
    const text =
      current === undefined
        ? "—"
        : typeof current === "number"
          ? length
            ? formatLength(current, unit)
            : `${formatReadout(current, field)}${unitSuffix(field)}`
          : String(current);
    return (
      <output
        aria-label={field.label}
        data-tool-option={field.key}
        data-tool-option-readout=""
        className={bare ? "pg-bar-readout" : "pg-value"}
        style={bare ? undefined : readoutStyle}
      >
        {text}
      </output>
    );
  }

  const presetList =
    presets.length > 0 ? (
      <Menu
        aria-label={strings.t(TOOL_OPTIONS.preset, { field: field.label })}
        data-tool-option-preset={field.key}
        value={presetNow(presets, values)}
        onChange={(e) => {
          const preset = presets[Number(e.target.value)];
          if (!preset) return;
          for (const [key, value] of Object.entries(preset.values))
            settings.set(toolId, key, value);
        }}
      >
        <option value="" disabled>
          {strings.t(TOOL_OPTIONS.custom)}
        </option>
        {presets.map((p, i) => (
          <option key={p.label} value={String(i)}>
            {p.label}
          </option>
        ))}
      </Menu>
    ) : null;

  let control: ReactNode;
  if (field.kind === "number") {
    // Unset, the field shows what the tool reads: its default.
    const value =
      typeof current === "number" ? current : (field.default ?? field.min ?? 0);
    const onNumber = (n: number) => settings.set(toolId, field.key, n);
    control = bare ? (
      <NumericField
        variant="bar"
        value={value}
        min={field.min}
        max={field.max}
        step={field.step ?? 1}
        precision={stepDigits(field.step)}
        suffix={field.unit}
        aria-label={field.label}
        inputAttributes={{ "data-tool-option": field.key }}
        onChange={onNumber}
      />
    ) : (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
        <NumberInput
          value={value}
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          precision={stepDigits(field.step)}
          aria-label={field.label}
          className="w-[72px]"
          inputAttributes={{ "data-tool-option": field.key }}
          onChange={onNumber}
        />
        {field.unit && <span style={unitStyle}>{field.unit}</span>}
      </span>
    );
  } else if (field.kind === "toggle") {
    const value =
      typeof current === "boolean" ? current : (field.default ?? false);
    control = row ? (
      <KitCheckbox
        boxAfter
        labelProps={{ style: rowStyle }}
        checked={value}
        onChange={(e) => settings.set(toolId, field.key, e.target.checked)}
        data-tool-option={field.key}
      >
        <span style={labelStyle}>{field.label}</span>
      </KitCheckbox>
    ) : (
      <KitCheckbox
        aria-label={bare ? field.label : undefined}
        checked={value}
        onChange={(e) => settings.set(toolId, field.key, e.target.checked)}
        data-tool-option={field.key}
      />
    );
  } else {
    const value =
      typeof current === "string"
        ? current
        : (field.default ?? field.options[0]?.value ?? "");
    control = (
      <Menu
        aria-label={bare ? field.label : undefined}
        value={value}
        onChange={(e) => settings.set(toolId, field.key, e.target.value)}
        data-tool-option={field.key}
      >
        {field.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Menu>
    );
  }
  if (!presetList) return control;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      {presetList}
      {control}
    </span>
  );
}

/** The popover's and Settings' own list, beside its label. */
const RowSelect = (props: ComponentProps<typeof FieldSelect>) => (
  <FieldSelect {...props} style={inputStyle} />
);

/** The preset whose every value the store holds now (its index), or ""
 *  when the values are the user's own. */
function presetNow(
  presets: readonly ToolOptionPreset[],
  values: Readonly<ToolSettings>,
): string {
  const at = presets.findIndex((p) =>
    Object.entries(p.values).every(([k, v]) => values[k] === v),
  );
  return at < 0 ? "" : String(at);
}

/** A readout's unit after its number: "12 px", but "90°". */
function unitSuffix(field: ToolOptionField): string {
  if (field.kind !== "number" || !field.unit) return "";
  return field.unit === "°" ? "°" : ` ${field.unit}`;
}

/** A readout's number: at the field's step's precision, else two places
 *  without trailing zeros. */
function formatReadout(n: number, field: ToolOptionField): string {
  const digits =
    field.kind === "number" && field.step !== undefined
      ? stepDigits(field.step)
      : 2;
  return String(Number(n.toFixed(digits)));
}

/** Decimal places a step shows: 0.5 → 1, 1 → 0 (at most 4). */
function stepDigits(step: number | undefined): number {
  if (!step || Number.isInteger(step)) return 0;
  const text = String(step);
  return Math.min(4, text.length - text.indexOf(".") - 1);
}

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 12,
};

const labelStyle: CSSProperties = { flex: 1 };

const inputStyle: CSSProperties = {
  width: 72,
  padding: "2px 4px",
  border: "1px solid var(--pg-control-border)",
  borderRadius: 4,
  fontSize: "var(--dock-text)",
};

const unitStyle: CSSProperties = { color: "var(--pg-text-secondary)" };

const readoutStyle: CSSProperties = {
  minWidth: 48,
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
};
