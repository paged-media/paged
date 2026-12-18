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

import { useSyncExternalStore, type CSSProperties } from "react";
import { useStrings } from "@paged-media/strings";
import { NumberInput } from "@paged-media/ui";

import { useToolSettings } from "../state/tool-settings-context";
import type { ToolOptionField, ToolOptionsSpec } from "../tools/tool-options";
import { TOOL_OPTIONS } from "./messages";

// Concept 1 (T8) — the double-click tool-options popover. Renders a
// spec's fields against the tool-settings store (app-state). Single-
// property writes; no document mutation. The same fields are the
// contextual bar's (`ToolOptionsInline`) and Settings ▸ Tool options'
// (`ToolOptionsFields`): one set of options, read alike (Direct Layout
// 12.12).

export function ToolOptionsPopover({
  spec,
  style,
}: {
  spec: ToolOptionsSpec;
  style?: CSSProperties;
}) {
  const strings = useStrings();
  return (
    <div
      style={{ ...popoverStyle, ...style }}
      role="dialog"
      aria-label={strings.t(TOOL_OPTIONS.label)}
      data-tool-options={spec.toolId}
    >
      <ToolOptionsFields spec={spec} />
    </div>
  );
}

/** A spec's fields, each bound to the tool-settings store. */
export function ToolOptionsFields({ spec }: { spec: ToolOptionsSpec }) {
  return (
    <>
      {spec.fields.map((field) => (
        <Field key={field.key} toolId={spec.toolId} field={field} />
      ))}
    </>
  );
}

/** The same fields in a row, for the context toolbar: the tool in hand's
 *  options where the work is (image ADR 487, UX audit F-43). */
export function ToolOptionsInline({ spec }: { spec: ToolOptionsSpec }) {
  const strings = useStrings();
  return (
    <span
      role="group"
      aria-label={strings.t(TOOL_OPTIONS.label)}
      data-tool-options-inline={spec.toolId}
      style={inlineStyle}
    >
      <ToolOptionsFields spec={spec} />
    </span>
  );
}

function Field({ toolId, field }: { toolId: string; field: ToolOptionField }) {
  const settings = useToolSettings();
  // The store's accessors are stable while its values change, so the value
  // is read through a subscription: a field shows what was last written,
  // and a memo over it (the React Compiler's, ADR 229) follows.
  const current = useSyncExternalStore(
    (onChange) => settings.subscribe(toolId, onChange),
    () => settings.getValue(toolId, field.key),
  );

  if (field.kind === "number") {
    const value = typeof current === "number" ? current : (field.min ?? 0);
    return (
      <label style={rowStyle}>
        <span style={labelStyle}>{field.label}</span>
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
            onChange={(n) => settings.set(toolId, field.key, n)}
          />
          {field.unit && <span style={unitStyle}>{field.unit}</span>}
        </span>
      </label>
    );
  }

  if (field.kind === "toggle") {
    const value = typeof current === "boolean" ? current : false;
    return (
      <label style={rowStyle}>
        <span style={labelStyle}>{field.label}</span>
        <input
          type="checkbox"
          checked={value}
          onChange={(e) => settings.set(toolId, field.key, e.target.checked)}
          data-tool-option={field.key}
        />
      </label>
    );
  }

  // select
  const value =
    typeof current === "string" ? current : (field.options[0]?.value ?? "");
  return (
    <label style={rowStyle}>
      <span style={labelStyle}>{field.label}</span>
      <select
        value={value}
        onChange={(e) => settings.set(toolId, field.key, e.target.value)}
        style={inputStyle}
        data-tool-option={field.key}
      >
        {field.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Decimal places a step shows: 0.5 → 1, 1 → 0 (at most 4). */
function stepDigits(step: number | undefined): number {
  if (!step || Number.isInteger(step)) return 0;
  const text = String(step);
  return Math.min(4, text.length - text.indexOf(".") - 1);
}

const inlineStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 10,
  fontSize: 12,
  minWidth: 0,
  overflow: "hidden",
};

const popoverStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  minWidth: 220,
  padding: 12,
  borderRadius: 6,
  border: "1px solid var(--chrome-divider)",
  background: "var(--elevated)",
  boxShadow: "var(--shadow-pop)",
  fontSize: 12,
  color: "var(--chrome-menu-text)",
};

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
  fontSize: 12,
};

const unitStyle: CSSProperties = { opacity: 0.6 };
