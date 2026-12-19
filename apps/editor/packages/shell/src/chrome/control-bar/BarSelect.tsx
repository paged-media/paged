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

// The control bar's menu (editor ADR 1254, amendment of 2026-12-19): a
// native list drawn as the bar's field, with the chooser's down chevron
// (brief §04). The host's bar controls and the bar's own property fields
// use this one.

import { FieldSelect } from "@paged-media/panel-kit";
import { Icon } from "@paged-media/ui";
import type { ComponentProps, ReactNode } from "react";

export interface BarSelectProps extends Omit<
  ComponentProps<typeof FieldSelect>,
  "className" | "style"
> {
  /** The field's width; without one it is as wide as its longest choice,
   *  up to 180 px. */
  width?: number;
  /** What stands before the name, inside the field: a colour's chip, a
   *  missing font's sign. */
  lead?: ReactNode;
}

export function BarSelect({ width, lead, ...select }: BarSelectProps) {
  return (
    <span
      className="pg-bar-select-box"
      style={width === undefined ? { maxWidth: 180 } : { width }}
    >
      {lead ? <span className="pg-bar-select-lead">{lead}</span> : null}
      <FieldSelect {...select} className="pg-bar-select" />
      <Icon name="ui-chevron-down" size={13} />
    </span>
  );
}
