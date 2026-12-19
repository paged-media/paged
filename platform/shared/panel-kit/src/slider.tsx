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

// The slider alone (Direct Layout 11.20): a thumb for a value whose number
// is shown elsewhere (a record scrubber beside its record number, a zoom
// with its own percentage field) or read off what it moves (a calibration
// bar). Where the number belongs beside it, a panel uses the host's slider
// paired with its number (`host.widgets.Slider`), which draws its thumb
// with this. A real `<input type="range">`, so the arrow keys, Home / End
// and a test's change event stay the browser's; the value in words is its
// value text where the position is not the value itself.

import type * as React from "react";

import { color } from "./tokens";

export interface SliderProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step"
> {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** The value in words ("125 %"), where the position is not the value
   *  itself (a zoom's logarithmic track). */
  valueText?: string;
  /** Every position the thumb moves to. */
  onChange: (value: number) => void;
}

/** The slider alone. The rest of its props go on the input. */
export function Slider({
  value,
  min,
  max,
  step,
  valueText,
  onChange,
  style,
  ...rest
}: SliderProps): React.ReactElement {
  return (
    <input
      {...rest}
      type="range"
      data-slider-thumb=""
      min={min}
      max={max}
      step={step}
      value={value}
      aria-valuetext={valueText ?? rest["aria-valuetext"]}
      onChange={(e) => onChange(Number(e.target.value))}
      style={{ accentColor: color.primary, ...style }}
    />
  );
}
