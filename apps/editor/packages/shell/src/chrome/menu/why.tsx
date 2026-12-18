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

// Why a menu row does not apply where you stand (ADR 1218), in the DOM:
// the row names its reason with `aria-describedby`, so a screen reader
// reads it with the row from the keyboard, not only a pointer's tooltip
// (Direct Layout §32, Temporarily disabled). The note sits beside the
// row, not in it, so the row's own text stays its label.

import type { ReactElement } from "react";

/** A document-unique id for a row's reason, from the row's path. */
export function whyIdOf(surface: string, row: string): string {
  return `pg-why-${surface}-${row.replace(/[^A-Za-z0-9_.:-]/g, "_")}`;
}

/** The reason a row points at: hidden from view and from the menu's
 *  items, read as the row's description. */
export function WhyNote(props: { id: string; text: string }): ReactElement {
  return (
    <span id={props.id} hidden data-why-note="">
      {props.text}
    </span>
  );
}
