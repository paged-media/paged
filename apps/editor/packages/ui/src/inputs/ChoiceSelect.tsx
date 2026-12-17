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

// A choice of one from a short list (Direct Layout 11.05): the kit's
// native select with readable labels, each option's identifier and
// description in its details, "Mixed" where the targets disagree (shown,
// never offered as a choice), and a value none of the options shown as
// itself, kept until another is chosen: an imported setting this list
// does not know is never snapped to the first familiar option. Looking at
// the list and dismissing it changes nothing.

import { useStrings } from "@paged-media/strings";

import { INPUT } from "../messages";
import { KitSelect } from "./KitSelect";

export interface ChoiceOption {
  /** The identifier written ("FillProportionally"). */
  value: string;
  /** The words shown ("Fill frame proportionally"). */
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface ChoiceSelectProps {
  value: string | null;
  options: readonly ChoiceOption[];
  mixed?: boolean;
  onChange?: (next: string) => void;
  disabled?: boolean;
  "aria-label"?: string;
}

const MIXED = "\u0000mixed";
const NONE = "\u0000none";

export function ChoiceSelect(props: ChoiceSelectProps) {
  const strings = useStrings();
  const { value, options, mixed = false } = props;
  const current = mixed ? MIXED : value === null ? NONE : value;
  const unknown =
    !mixed && value !== null && !options.some((o) => o.value === value);
  const details = (o: ChoiceOption) =>
    [
      o.description,
      o.label !== o.value
        ? strings.t(INPUT.optionDetails, { label: o.label, value: o.value })
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <KitSelect
      value={current}
      soft={mixed || value === null}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      data-choice-select=""
      data-mixed={mixed ? "" : undefined}
      data-unknown-choice={unknown ? value : undefined}
      onChange={(e) => {
        const next = e.target.value;
        if (next === MIXED || next === NONE) return;
        props.onChange?.(next);
      }}
    >
      {mixed ? (
        <option value={MIXED} disabled>
          {strings.t(INPUT.mixed)}
        </option>
      ) : null}
      {!mixed && value === null ? (
        <option value={NONE} disabled>
          —
        </option>
      ) : null}
      {unknown ? (
        <option
          value={value}
          title={strings.t(INPUT.notAnOption, { value })}
          data-unknown=""
        >
          {value}
        </option>
      ) : null}
      {options.map((o) => (
        <option
          key={o.value}
          value={o.value}
          disabled={o.disabled}
          title={details(o) || undefined}
        >
          {o.label}
        </option>
      ))}
    </KitSelect>
  );
}
