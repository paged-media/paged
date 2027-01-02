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

// The order of what is pressed in a text (editor ADR 1262). A key waits for
// the ones before it, and so does a command on the caret's formatting: Cmd+B
// reads the caret the last key left, and the next key is typed in what it
// chose, however fast they come.

import { scoped } from "@paged-media/shell";

export function createTextTurns() {
  let last: Promise<unknown> = Promise.resolve();
  const turns = {
    /** Sends what is typed and still waits here (the text editor's). */
    flush: null as (() => void) | null,
    /** Do `work` after everything asked for before, and before everything
     *  asked for after. It must not take a turn itself and wait for it. */
    take<T>(work: () => T | Promise<T>): Promise<T> {
      const done = last.then(work);
      last = done.catch(() => {});
      return done;
    },
    /** A turn that asks the engine about the text: it has all of it. */
    takeWithText<T>(work: () => T | Promise<T>): Promise<T> {
      return turns.take(() => {
        turns.flush?.();
        return work();
      });
    },
  };
  return turns;
}

/** One order for each editor. */
export const TEXT_TURNS = scoped("textTurns", createTextTurns);
