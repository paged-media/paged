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

// One switch for a setting that is on or off, at the right end of its row
// (editor ADR 1251): a track with a border, so it shows while it is off,
// and a knob whose side, not its colour, says which. Where the targets
// disagree it shows off and says "Mixed" (a switch has no mixed
// `aria-checked`; Direct Layout DL-11.08), and a press turns all of them on.

import * as React from "react";

import { useStrings } from "@paged-media/strings";

import { CHECKBOX } from "./checkbox";
import { useFieldName } from "./labels";

export type SwitchProps = {
  checked: boolean;
  /** The targets disagree. */
  mixed?: boolean;
  /** The new state. Absent: it only shows one. */
  onChange?: (checked: boolean) => void;
  /** Its name, where no row label names it. */
  label?: string;
} & Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "role" | "aria-checked" | "aria-label" | "onChange" | "type"
>;

const track: React.CSSProperties = {
  position: "relative",
  boxSizing: "border-box",
  flexShrink: 0,
  width: 32,
  height: 18,
  minHeight: 0,
  padding: 0,
  borderRadius: 9,
  borderStyle: "solid",
  borderWidth: 1,
  transition: "background-color 120ms",
};

const knob: React.CSSProperties = {
  position: "absolute",
  insetBlockStart: 2,
  width: 12,
  height: 12,
  borderRadius: 6,
  transition: "inset-inline-start 120ms",
};

export function Switch(props: SwitchProps): React.ReactElement {
  const { checked, mixed, onChange, label, disabled, style, ...rest } = props;
  const strings = useStrings();
  const mixedId = React.useId();
  const named = useFieldName({
    "aria-label": label,
    "aria-labelledby": rest["aria-labelledby"],
  });
  const inert = disabled || !onChange;
  return (
    <button
      {...rest}
      {...named}
      type="button"
      role="switch"
      title={rest.title ?? label}
      aria-checked={checked}
      aria-describedby={mixed ? mixedId : rest["aria-describedby"]}
      disabled={inert}
      data-kit-switch=""
      data-on={checked ? "true" : "false"}
      data-mixed={mixed ? "" : undefined}
      onClick={(e) => {
        rest.onClick?.(e);
        if (!e.defaultPrevented) onChange?.(!checked);
      }}
      style={{
        ...track,
        borderColor: checked
          ? "transparent"
          : "var(--pg-field-outline, #8a8d94)",
        background: checked
          ? "var(--pg-tool-active, #2f5fd0)"
          : "var(--pg-field, transparent)",
        opacity: inert ? 0.45 : 1,
        cursor: inert ? "default" : "pointer",
        ...style,
      }}
    >
      <span
        aria-hidden
        style={{
          ...knob,
          insetInlineStart: checked ? 16 : 2,
          background: checked
            ? "var(--pg-tool-active-fg, #ffffff)"
            : "var(--pg-text-secondary, #575a61)",
        }}
      />
      {mixed ? (
        <span id={mixedId} hidden>
          {strings.t(CHECKBOX.mixed)}
        </span>
      ) : null}
    </button>
  );
}

/** A setting's row: its words, and its switch at the right end. The words
 *  name the switch, and a click on them flips it. */
export function SwitchRow(
  props: Omit<SwitchProps, "label"> & {
    label: React.ReactNode;
    /** What stands beside the words (a badge, where a value comes from). */
    adornment?: React.ReactNode;
  },
): React.ReactElement {
  const { label, adornment, ...rest } = props;
  const id = React.useId();
  return (
    <div className="pg-switch-row" data-kit-switch-row="">
      <span
        className="pg-switch-words"
        onClick={() => {
          if (!rest.disabled) rest.onChange?.(!rest.checked);
        }}
      >
        <span id={id}>{label}</span>
        {adornment}
      </span>
      <Switch {...rest} aria-labelledby={id} />
    </div>
  );
}
