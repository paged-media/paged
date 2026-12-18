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

// Property rows the renderer v2 presents beyond the one PropertyField
// (plugin-api schema v1.3). Each still reads and writes through the same
// object field (`useObjectField` over `host.objects`: one batch, one undo
// step, "Bind to data…" in the frame); only the control differs:
//
//   · `readOnly` — the value as words, never a control (a derived
//     summary, a matching index kept in Details);
//   · `time` — a duration stored in one unit and shown in another:
//     milliseconds shown as seconds keep every millisecond ("0.755 s");
//   · `never` — a nullable value whose null means never: a switch turns it
//     on and off, off writes null and the field reads "Never", which is
//     not 0;
//   · `style: "thumbnails"` — named pictures to choose from, offered by a
//     published list (a slide's layouts, with the placeholders each holds).

import type { Value } from "@paged-media/client";
import { NumericField } from "@paged-media/ui";
import { useStrings } from "@paged-media/strings";

import { LeafRow, ToggleSwitchLeaf } from "./leaves";
import { SCHEMA, SECTION } from "./messages";
import { ObjectFieldFrame, useObjectField } from "./object-field";
import { useFieldTargets } from "./object-property-field";
import { humanizePath } from "./property-field";
import { formatValue, optionsFor } from "./property-field-model";
import type {
  BindingsSurface,
  PanelSchemaPropertyRow,
  SchemaChoice,
} from "./schema-panel-types";

/** Whether a property row needs this presentation, not PropertyField's. */
export function isV2PropertyRow(row: PanelSchemaPropertyRow): boolean {
  return (
    row.readOnly === true ||
    row.time !== undefined ||
    row.never !== undefined ||
    row.style === "thumbnails"
  );
}

/** `value` in `from` units, in `to` units. */
function convert(value: number, from: "ms" | "s", to: "ms" | "s"): number {
  if (from === to) return value;
  return from === "ms" ? value / 1000 : value * 1000;
}

function choicesOf(v: unknown): SchemaChoice[] {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (c): c is SchemaChoice =>
      !!c &&
      typeof c === "object" &&
      typeof (c as SchemaChoice).value === "string" &&
      typeof (c as SchemaChoice).label === "string",
  );
}

export function SchemaPropertyRowV2({
  row,
  bindings,
  disabled,
}: {
  row: PanelSchemaPropertyRow;
  bindings: BindingsSurface;
  disabled?: boolean;
}) {
  const strings = useStrings();
  const { targets, bindScope } = useFieldTargets(
    row.address,
    row.kind,
    bindings,
  );
  const field = useObjectField({
    path: row.path,
    targets,
    schemaKind: row.kind,
  });
  // An explicit address that resolves to nothing has nothing to show (the
  // rule ObjectPropertyField keeps).
  if (targets !== undefined && targets.length === 0) return null;
  const type = field.row?.type ?? { kind: "text" as const };
  const label = row.label ?? field.row?.title ?? humanizePath(row.path);
  const s = field.state;
  const value = s.state === "value" ? s.value : null;
  const write =
    !disabled && !row.readOnly && field.commit ? field.commit : null;

  let control: React.ReactNode;
  if (row.readOnly) {
    // Words, as the option labels and units say them.
    const options = optionsFor(
      type,
      { options: row.options },
      field.row?.nullable === true,
    );
    const shown =
      s.state === "mixed"
        ? strings.t(SECTION.mixed)
        : value === null
          ? "—"
          : (options.find((o) => o.value === String(value))?.label ??
            (typeof value === "number" && row.time
              ? `${convert(value, row.time.stored, row.time.shown)} ${row.time.shown}`
              : type.kind === "length" && typeof value === "number"
                ? `${formatValue(type, value)} pt`
                : Array.isArray(value) &&
                    value.every((v) => typeof v === "string")
                  ? value.join(", ")
                  : formatValue(type, value)));
    control = (
      <LeafRow label={label}>
        <span
          className="pg-value block truncate text-xs"
          data-readout=""
          aria-readonly="true"
        >
          {shown}
        </span>
      </LeafRow>
    );
  } else if (row.style === "thumbnails") {
    const choices = choicesOf(
      row.choices ? bindings.get(row.choices.bind) : undefined,
    );
    control = (
      <LeafRow label={label} stack>
        <div
          role="radiogroup"
          aria-label={label}
          className="grid grid-cols-2 gap-[6px]"
          data-thumbnails={row.path}
        >
          {choices.length === 0 && (
            <span className="pg-ui-xs" style={{ color: "var(--pg-muted-fg)" }}>
              {strings.t(SCHEMA.noChoices)}
            </span>
          )}
          {choices.map((c) => {
            const on = value !== null && String(value) === c.value;
            return (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!write}
                data-choice={c.value}
                className="flex cursor-pointer flex-col items-stretch gap-[3px] rounded-[7px] border p-[5px] text-left disabled:cursor-default"
                style={{
                  borderColor: on ? "var(--pg-primary)" : "var(--pg-border)",
                  background: on ? "var(--selected-bg)" : "var(--pg-bg)",
                }}
                onClick={() => {
                  if (!on) void write?.(c.value);
                }}
              >
                {c.image ? (
                  <img
                    src={c.image}
                    alt=""
                    className="aspect-[4/3] w-full rounded-[4px] object-cover"
                  />
                ) : null}
                <span className="truncate text-[11.5px]">{c.label}</span>
                {c.detail ? (
                  <span
                    className="truncate text-[10.5px]"
                    style={{ color: "var(--pg-muted-fg)" }}
                    data-choice-detail=""
                  >
                    {c.detail}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </LeafRow>
    );
  } else {
    // A number: a duration in its shown unit, and/or "never" for null.
    const time = row.time;
    const shownValue =
      typeof value === "number"
        ? time
          ? convert(value, time.stored, time.shown)
          : value
        : null;
    const toStored = (n: number) =>
      time ? Math.round(convert(n, time.shown, time.stored)) : n;
    const never = row.never;
    const isNever =
      never !== undefined && s.state === "value" && value === null;
    const numeric = (
      <NumericField
        value={shownValue}
        mixed={s.state === "mixed"}
        suffix={time?.shown}
        precision={time?.shown === "s" ? 3 : 0}
        step={time?.shown === "s" ? 0.1 : 1}
        min={
          field.row?.range?.min !== undefined
            ? convert(
                field.row.range.min,
                time?.stored ?? "s",
                time?.shown ?? "s",
              )
            : undefined
        }
        max={
          field.row?.range?.max !== undefined
            ? convert(
                field.row.range.max,
                time?.stored ?? "s",
                time?.shown ?? "s",
              )
            : undefined
        }
        unsetText={never?.label}
        disabled={!write}
        aria-label={label}
        inputAttributes={{ "data-schema-number": row.path }}
        onCommit={(n) => void write?.(toStored(n))}
      />
    );
    control = (
      <div className="flex flex-col gap-[6px]">
        {never && (
          <ToggleSwitchLeaf
            value={
              s.state === "value"
                ? ({ type: "bool", value: !isNever } as Value)
                : null
            }
            onCommit={
              write
                ? (v) => {
                    const on = (v as { value?: unknown }).value === true;
                    void write(on ? (never.onValue ?? 0) : null);
                  }
                : undefined
            }
            props={{ label: never.toggle }}
          />
        )}
        <LeafRow label={label}>
          <div data-never={isNever ? "" : undefined}>{numeric}</div>
        </LeafRow>
      </div>
    );
  }
  return (
    <div
      data-plugin-property-field={row.path}
      data-property-kind={row.kind}
      data-property-targets={
        targets === undefined ? "selection" : String(targets.length)
      }
    >
      <ObjectFieldFrame
        field={field}
        bindable={row.readOnly ? false : row.bindable}
        bindScope={bindScope}
      >
        {control}
      </ObjectFieldFrame>
    </div>
  );
}
