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

// Editor ADR 1252 — the control bar's CONTROLS and their GROUPS
// (extensions ADR 348, amendment 2, Direct Layout C1). A registry is a
// list with identity: the bar asks which apply to its contexts, Customize
// and search list them all. The host's own (`paged.layout.*`) and a
// bundle's register the same way.

import type * as Api from "@paged-media/plugin-api";

import type { Disposable } from "./types";

export type ControlContribution = Api.ControlContribution;
export type ControlGroupContribution = Api.ControlGroupContribution;

export interface IdRegistry<T extends { id: string }> {
  register(contribution: T): Disposable;
  /** Every registered item, in registration order. */
  list(): readonly T[];
  get(id: string): T | undefined;
  onChange(handler: () => void): Disposable;
}

function createIdRegistry<T extends { id: string }>(
  name: string,
): IdRegistry<T> {
  let items: readonly T[] = [];
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const fn of [...listeners]) fn();
  };
  return {
    register(contribution) {
      if (items.some((c) => c.id === contribution.id))
        throw new Error(`${name}: "${contribution.id}" is already registered`);
      items = [...items, contribution];
      emit();
      return {
        dispose() {
          if (!items.includes(contribution)) return;
          items = items.filter((c) => c !== contribution);
          emit();
        },
      };
    },
    list: () => items,
    get: (id) => items.find((c) => c.id === id),
    onChange(handler) {
      listeners.add(handler);
      return {
        dispose() {
          listeners.delete(handler);
        },
      };
    },
  };
}

export type ControlRegistry = IdRegistry<ControlContribution>;
export type ControlGroupRegistry = IdRegistry<ControlGroupContribution>;

export function createControlRegistry(): ControlRegistry {
  return createIdRegistry<ControlContribution>("ControlRegistry");
}

export function createControlGroupRegistry(): ControlGroupRegistry {
  return createIdRegistry<ControlGroupContribution>("ControlGroupRegistry");
}

/** Whether a contribution applies in any of `contexts`. */
export function appliesIn(
  item: { contexts: readonly string[] },
  contexts: readonly string[],
): boolean {
  return item.contexts.some((c) => contexts.includes(c));
}
