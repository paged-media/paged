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

// The kit checkbox (brand kit `PK.Check`; UX audit F-12): a 14 px box with
// a hairline border that fills with the primary colour and shows the kit's
// check glyph when on. A real `<input type="checkbox">` underneath
// (`appearance: none`), so the keyboard, the form semantics and a label
// click stay the browser's, and a test's `check()` still works. The label
// is the control's name.
//
// Its row keeps its own layout: `labelProps` go on the label (a row's
// style, its title, a test's hook), `boxAfter` puts the words before the
// box (a switch row: "Rulers ☐"), and `size` makes the box larger (a touch
// form's 24 px). `role="switch"` and the like go on the input with the
// rest.

import type {
  CSSProperties,
  InputHTMLAttributes,
  LabelHTMLAttributes,
  ReactNode,
} from "react";
import { twMerge } from "tailwind-merge";
import { Icon } from "../icons";

/** The label's own attributes, its data attributes included. */
export type KitCheckboxLabelProps = LabelHTMLAttributes<HTMLLabelElement> & {
  [data: `data-${string}`]: string | boolean | undefined;
};

export interface KitCheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "className" | "children" | "size"
> {
  /** The words beside the box (its accessible name). */
  children?: ReactNode;
  /** Extra classes on the label: where they say the same as the kit's
   *  (`flex`, `text-xs`), theirs win. */
  className?: string;
  /** Attributes of the label: its style joins the kit's (and wins). */
  labelProps?: KitCheckboxLabelProps;
  /** The words before the box, not after it. */
  boxAfter?: boolean;
  /** The box's side in px (14). */
  size?: number;
}

export function KitCheckbox({
  children,
  className = "",
  checked,
  disabled,
  style,
  labelProps,
  boxAfter = false,
  size = 14,
  ...rest
}: KitCheckboxProps) {
  const labelStyle: CSSProperties = {
    cursor: disabled ? "default" : "pointer",
    opacity: disabled ? 0.55 : 1,
    fontFamily: "var(--font-sans)",
    color: "var(--pg-fg)",
    ...labelProps?.style,
  };
  const box = (
    <span
      className="relative inline-flex flex-none"
      style={{ width: size, height: size }}
    >
      <input
        {...rest}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        data-kit-checkbox=""
        className="peer cursor-[inherit] appearance-none rounded-[3px] border focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        style={{
          width: size,
          height: size,
          margin: 0,
          borderColor: checked
            ? "var(--pg-primary)"
            : "var(--pg-control-border)",
          background: checked ? "var(--pg-primary)" : "var(--pg-bg)",
          ...style,
        }}
      />
      {checked && (
        <Icon
          name="ui-check"
          size={size - 2}
          className="pointer-events-none absolute left-[1px] top-[1px]"
          style={{ color: "var(--pg-primary-fg)" }}
        />
      )}
    </span>
  );
  return (
    <label
      {...labelProps}
      className={twMerge(
        "inline-flex items-center gap-1.5 text-[12.5px]",
        className,
      )}
      style={labelStyle}
    >
      {boxAfter ? children : box}
      {boxAfter ? box : children}
    </label>
  );
}
