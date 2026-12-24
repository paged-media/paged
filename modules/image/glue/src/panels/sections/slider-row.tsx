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

import { formatFixed } from "@paged-media/strings";
import { useId } from "react";
import { Slider as KitSlider, space } from "@paged-media/panel-kit";
import { mono, row } from "./styles";

interface SliderSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  disabled: boolean;
}

/** A labelled slider row with its value: the label names the slider (the
 *  matrix audit found every one of the Adjustments sliders without a name). */
export function Slider({
  label,
  min,
  max,
  step,
  value,
  onChange,
  disabled,
}: SliderSpec) {
  const id = useId();
  return (
    <div style={row}>
      <label htmlFor={id}>{label}</label>
      <span style={{ display: "flex", gap: space[1], alignItems: "center" }}>
        <KitSlider
          id={id}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={onChange}
        />
        <span style={{ ...mono, minWidth: "3.5em", textAlign: "right" }}>
          {formatFixed(value, 2)}
        </span>
      </span>
    </div>
  );
}
