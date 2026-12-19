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

// The control bar's buttons in the kit's pill style: an icon button of a
// joined row (`ToolPill`) and a labelled chip (`Chip`).

import type { ReactNode } from "react";
import { Icon } from "@paged-media/ui";

export function ToolPill(props: {
  icon: string;
  title: string;
  on?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className="pg-tool-pill"
      title={props.title}
      disabled={props.disabled}
      // A pill that toggles says whether it is on.
      aria-pressed={props.on}
      data-cockpit-action={props.testId}
      data-on={props.on ? "" : undefined}
      onClick={props.onClick}
    >
      <Icon name={props.icon} size={17} />
    </button>
  );
}

export function Chip(props: {
  icon?: string;
  children: ReactNode;
  disabled?: boolean;
  primary?: boolean;
  on?: boolean;
  title?: string;
  onClick?: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className="pg-bar-button"
      disabled={props.disabled}
      title={props.title}
      data-cockpit-action={props.testId}
      data-on={props.on ? "" : undefined}
      data-primary={props.primary ? "" : undefined}
      onClick={props.onClick}
    >
      {props.icon ? <Icon name={props.icon} size={16} /> : null}
      {props.children}
    </button>
  );
}
