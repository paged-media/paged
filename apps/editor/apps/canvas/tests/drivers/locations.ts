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

// THE LOCATIONS DRIVER. A jump (Go to page, Fit selection, an issue
// followed) leaves a way back (editor ADR 1211): Layout ▸ Back to previous
// view and Forward to next view, the same commands as the shelf's Locations
// popover and their keys.

import * as menus from "./menus";
import type { Target } from "./scope";

const ROUTE = {
  back: ["Layout", "Back to previous view"],
  forward: ["Layout", "Forward to next view"],
} as const;

export type Direction = keyof typeof ROUTE;

/** Whether there is a view to go `direction` to. */
export function can(target: Target, direction: Direction): Promise<boolean> {
  return menus.isEnabled(target, ROUTE[direction]);
}

/** Go `direction`, as the Layout menu does. */
export function go(target: Target, direction: Direction): Promise<void> {
  return menus.run(target, ROUTE[direction]);
}
