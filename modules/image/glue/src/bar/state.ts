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

// The image bar's state that is not the session's (Direct Layout): the
// selection tools' combine mode chosen on the bar (09.48), a tick the
// selection tools bump after each placed point so the bar follows a
// polygon being drawn, and the Move tool's offset (09.49). One of each per
// session, and so per editor.

import type { ImageSession } from "../session";
import type { SelectionMode } from "../engine";

/** One value and who hears it change. */
export interface BarValue<T> {
  get(): T;
  set(next: T): void;
  subscribe(listener: () => void): () => void;
}

export function barValue<T>(initial: T): BarValue<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      for (const l of [...listeners]) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The Move tool's offset in image px: live while dragging, then the
 *  last move's until the next begins. */
export interface MoveDelta {
  dx: number;
  dy: number;
  /** A drag is under way. */
  live: boolean;
}

interface SelectionBarState {
  combine: BarValue<SelectionMode>;
  tick: BarValue<number>;
  move: BarValue<MoveDelta>;
}

const states = new WeakMap<ImageSession, SelectionBarState>();

function stateOf(session: ImageSession): SelectionBarState {
  let s = states.get(session);
  if (!s) {
    s = {
      combine: barValue<SelectionMode>("replace"),
      tick: barValue(0),
      move: barValue<MoveDelta>({ dx: 0, dy: 0, live: false }),
    };
    states.set(session, s);
  }
  return s;
}

/** The combine mode a selection gesture takes without modifiers. */
export const selectionCombine = (session: ImageSession) =>
  stateOf(session).combine;

/** Bumped after each change a selection tool makes to its gesture. */
export const selectionTick = (session: ImageSession) => stateOf(session).tick;

/** Tell the bar a selection gesture moved on. */
export function bumpSelection(session: ImageSession): void {
  const tick = stateOf(session).tick;
  tick.set(tick.get() + 1);
}

/** The Move tool's offset (09.49). */
export const moveDelta = (session: ImageSession) => stateOf(session).move;
