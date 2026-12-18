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

// The text bar's select (CB-2b): one property of the text selection chosen
// from a list, in the three readings the bar keeps apart (study 09.18):
// the value, Mixed over text that differs, and unresolved ("…") while the
// selection's story range or value is still being read. Leaving it
// untouched writes nothing; choosing writes that one property only, one
// undo step, every other property of every run as it was. The cockpit's
// one-row bar draws the same pickers (`cockpit/control-bar.tsx`), so this
// module and the ones it serves stay out of the bar's lazy subpath.

import type { CSSProperties, ReactNode } from "react";
import { FieldSelect } from "@paged-media/panel-kit";
import {
  isUnresolved,
  useContentSelection,
  type ObjectProperty,
} from "@paged-media/shell";
import { useStrings } from "@paged-media/strings";

import { PICK } from "./picker-messages";

const NONE = "__none__";

/** The reading of a text property: "unresolved", "mixed", or its value. */
export function readingOf(
  field: ObjectProperty,
  textSelected: boolean,
):
  | { kind: "unresolved" }
  | { kind: "mixed" }
  | { kind: "value"; value: string } {
  if (isUnresolved(field, textSelected)) return { kind: "unresolved" };
  const s = field.state;
  if (s.state === "mixed") return { kind: "mixed" };
  const v = "value" in s ? (s.value as unknown) : null;
  const raw =
    v && typeof v === "object" && "value" in v
      ? (v as { value: unknown }).value
      : v;
  return { kind: "value", value: raw == null ? "" : String(raw) };
}

export function TextSelect(props: {
  field: ObjectProperty;
  label: string;
  title?: string;
  testId: string;
  /** [value, words]; the current value is added when it is not listed. */
  options: ReadonlyArray<readonly [string, string]>;
  /** The words for a value not in `options`. */
  nameOf?: (value: string) => string;
  width?: number;
  /** Shown before the select (a colour chip, a warning mark). */
  before?: ReactNode;
  /** Extra data attributes for the select. */
  data?: Record<string, string>;
}) {
  const strings = useStrings();
  const { contentSelection } = useContentSelection();
  const reading = readingOf(props.field, !!contentSelection);
  const commit = props.field.commit;
  const value = reading.kind === "value" ? reading.value : NONE;
  const known = props.options.some(([v]) => v === value);
  return (
    <span style={wrap}>
      {props.before}
      <FieldSelect
        aria-label={props.label}
        title={
          props.field.error
            ? `${props.title ?? props.label} — ${props.field.error}`
            : (props.title ?? props.label)
        }
        data-control-field={props.testId}
        data-field-standing={reading.kind === "value" ? "value" : reading.kind}
        {...props.data}
        value={value}
        disabled={!commit || reading.kind === "unresolved"}
        onChange={(e) => {
          if (e.target.value !== NONE) void commit?.(e.target.value);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        style={{ ...selectBox, width: props.width ?? 140 }}
      >
        {reading.kind !== "value" ? (
          <option value={NONE} disabled>
            {reading.kind === "mixed" ? strings.t(PICK.mixed) : "…"}
          </option>
        ) : null}
        {props.options.map(([v, words]) => (
          <option key={v} value={v}>
            {words}
          </option>
        ))}
        {reading.kind === "value" && !known ? (
          <option value={value}>{props.nameOf?.(value) ?? value}</option>
        ) : null}
      </FieldSelect>
    </span>
  );
}

const wrap: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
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
