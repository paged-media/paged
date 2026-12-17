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

// The host's shared controls behind `host.widgets.{Checkbox, Select,
// Slider}` (`widgets.checkbox@1`, `widgets.select@1`, `widgets.slider@1`):
// a plugin's checkbox, choice and slider behave as the host's own (Direct
// Layout 11.07, 11.05, 11.20). Each edits a value the plugin owns; the
// plugin writes it through its own door.

import type {
  CheckboxProps,
  SelectProps,
  SliderProps,
} from "@paged-media/plugin-api";
import { Checkbox } from "@paged-media/panel-kit";
import { ChoiceSelect, SliderField } from "@paged-media/ui";

export function HostCheckbox(props: CheckboxProps) {
  return <Checkbox {...props} />;
}

export function HostSelect(props: SelectProps) {
  const { ariaLabel, ...rest } = props;
  return <ChoiceSelect {...rest} aria-label={ariaLabel} />;
}

export function HostSlider(props: SliderProps) {
  return <SliderField {...props} />;
}
