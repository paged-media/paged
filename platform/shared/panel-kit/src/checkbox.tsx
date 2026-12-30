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

// A checkbox over one target or several (Direct Layout 11.07). Where the
// targets differ it shows the indeterminate mark and says "Mixed", with
// the count when it knows each target's value ("Mixed: 2 of 3 on"); one
// Space press (or click) sets the one predictable value, on, for all of
// them; "Show differences" lists which target has which. The whole label
// is the hit target. A real `<input type="checkbox">` underneath, so the
// keyboard, the form semantics and a test's `click()` stay the browser's.
//
// Its row keeps its own layout: `labelProps` go on the label (a row's
// style, which joins the kit's and wins; its title; a test's hook), and
// `boxAfter` puts the words before the box (a switch row: "Rulers ☐").

import * as React from "react";

import { defineMessages, useStrings } from "@paged-media/strings";

import { color, font, space } from "./tokens";

export const CHECKBOX = defineMessages("panelCheckbox", {
  mixed: "Mixed",
  mixedCount: "Mixed: {on} of {count} on",
  showDifferences: "Show differences",
  hideDifferences: "Hide differences",
  on: "On",
  off: "Off",
});

/** One target's own value, for "Show differences". */
export interface CheckboxDifference {
  name: string;
  checked: boolean;
}

/** Data attributes (`data-*`), a test's hooks among them. */
type DataProps = {
  [data: `data-${string}`]: string | number | boolean | undefined;
};

/** The input's own attributes, but those the checkbox sets. */
type InputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type" | "checked" | "onChange" | "disabled"
>;

/** The label's own attributes, its data attributes included. */
export type CheckboxLabelProps = React.LabelHTMLAttributes<HTMLLabelElement> &
  DataProps;

export interface CheckboxProps {
  /** On, off, or `"mixed"` where the targets differ. */
  checked: boolean | "mixed";
  /** The new value: from mixed, always `true` (on for every target). */
  onChange?: (checked: boolean) => void;
  /** The words beside the box (its name). `null`: a box alone (a list
   *  row's pick, a layer's lock), named by `inputProps["aria-label"]` or
   *  its title. */
  label: React.ReactNode;
  /** A line under the label. */
  description?: React.ReactNode;
  disabled?: boolean;
  /** Each target's value, offered as "Show differences" while mixed. */
  differences?: readonly CheckboxDifference[];
  /** Data attributes and the like, on the input. (The form without data
   *  attributes keeps a call site's cast to `object` valid.) */
  inputProps?: InputProps | (InputProps & DataProps);
  /** Attributes of the label: its style joins the kit's (and wins). */
  labelProps?: CheckboxLabelProps;
  /** The words before the box, not after it. */
  boxAfter?: boolean;
}

/** The indeterminate mark is a DOM property, not an attribute. */
const indeterminate = (mixed: boolean) => (el: HTMLInputElement | null) => {
  if (el) el.indeterminate = mixed;
};

export function Checkbox(props: CheckboxProps): React.ReactElement {
  const strings = useStrings();
  const {
    checked,
    onChange,
    label,
    description,
    disabled = false,
    labelProps,
    boxAfter = false,
  } = props;
  const mixed = checked === "mixed";
  const [showing, setShowing] = React.useState(false);
  const id = React.useId();
  const differences = mixed ? (props.differences ?? []) : [];
  const mixedWords =
    differences.length > 1
      ? strings.t(CHECKBOX.mixedCount, {
          on: differences.filter((d) => d.checked).length,
          count: differences.length,
        })
      : strings.t(CHECKBOX.mixed);
  // It keeps beside its box and wraps there, never under it.
  const words =
    label == null ? null : (
      <span style={{ flex: "0 1 auto", minWidth: 0 }}>{label}</span>
    );
  return (
    <div data-kit-checkbox-row="" style={{ fontFamily: font.sans }}>
      <label
        {...labelProps}
        style={{
          display: "inline-flex",
          alignItems: "center",
          flexWrap: "nowrap",
          gap: space[2],
          maxWidth: "100%",
          minHeight: 24,
          cursor: disabled ? "default" : "pointer",
          opacity: disabled ? 0.55 : 1,
          color: color.fg,
          fontSize: "var(--dock-text, 14px)",
          ...labelProps?.style,
        }}
      >
        {boxAfter ? words : null}
        <input
          {...props.inputProps}
          ref={indeterminate(mixed)}
          type="checkbox"
          data-kit-checkbox=""
          data-mixed={mixed ? "" : undefined}
          checked={checked === true}
          aria-checked={mixed ? "mixed" : checked}
          aria-describedby={mixed || description ? `${id}-d` : undefined}
          disabled={disabled}
          onChange={() => onChange?.(mixed ? true : checked !== true)}
          style={{ margin: 0, flexShrink: 0, accentColor: color.primary }}
        />
        {boxAfter ? null : words}
      </label>
      {mixed || description ? (
        <div
          id={`${id}-d`}
          style={{
            color: color.mutedFg,
            fontSize: "var(--dock-text-2, 13px)",
            marginLeft: 22,
          }}
        >
          {mixed ? mixedWords : null}
          {mixed && description ? " · " : null}
          {description}
        </div>
      ) : null}
      {differences.length > 0 ? (
        <div style={{ marginLeft: 22 }}>
          <button
            type="button"
            data-kit-checkbox-differences=""
            aria-expanded={showing}
            aria-controls={`${id}-list`}
            onClick={() => setShowing((s) => !s)}
            style={{
              background: "none",
              border: "none",
              padding: 0,
              color: color.primary,
              cursor: "pointer",
              fontSize: "var(--dock-text-2, 13px)",
            }}
          >
            {strings.t(
              showing ? CHECKBOX.hideDifferences : CHECKBOX.showDifferences,
            )}
          </button>
          {showing ? (
            <ul
              id={`${id}-list`}
              data-kit-checkbox-difference-list=""
              style={{
                margin: 0,
                paddingLeft: space[3],
                fontSize: "var(--dock-text-2, 13px)",
              }}
            >
              {differences.map((d, i) => (
                <li key={`${i}:${d.name}`}>
                  {d.name}: {strings.t(d.checked ? CHECKBOX.on : CHECKBOX.off)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
