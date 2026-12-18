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

// One context's share of the host's controls (CB-2a): its groups and its
// controls, each a module of its own so the contexts grow apart, and the
// builders that give them the host's `paged.layout.` ids.

import type {
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/shell";

export interface BarContribution {
  groups: ControlGroupContribution[];
  controls: ControlContribution[];
}

const PREFIX = "paged.layout.";

/** The group and control builders: ids under `paged.layout.`; a control
 *  is `custom` unless it says otherwise. */
export function barContribution() {
  const g = (
    id: string,
    label: string,
    contexts: readonly string[],
    order: number,
    rest: Partial<ControlGroupContribution> = {},
  ): ControlGroupContribution => ({
    id: `${PREFIX}${id}`,
    label,
    contexts,
    order,
    ...rest,
  });
  const c = (
    id: string,
    group: string,
    label: string,
    contexts: readonly string[],
    rest: Omit<Partial<ControlContribution>, "id" | "group" | "label">,
  ): ControlContribution => ({
    id: `${PREFIX}${id}`,
    group: `${PREFIX}${group}`,
    label,
    contexts,
    type: "custom",
    ...rest,
  });
  return { g, c };
}

/** Available from `n` selected items on, else the reason. */
export const fromCount =
  (n: number, reason: () => string) => (s: { selectionCount: number }) =>
    s.selectionCount >= n
      ? { available: true as const }
      : { available: false as const, reason: reason() };
