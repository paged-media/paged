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
// the ones before it, and so do a command on the caret's formatting and a
// press that puts the caret: Cmd+B reads the caret the last key left, and the
// next key is typed in what it chose, however fast they come.

import { documentRecordOf } from "./document-context";
import { documentScopeOf, scoped, type EditorScope } from "./editor-scope";

export function createTextTurns(scope: EditorScope) {
  let last: Promise<unknown> = Promise.resolve();
  /** The document on screen: an open one's scope, and what is open in it. */
  const onScreen = () => {
    const document = documentScopeOf(scope);
    return { document, id: documentRecordOf(document).handle()?.docId };
  };
  const turns = {
    /** Sends what is typed and still waits here (the text editor's). */
    flush: null as (() => void) | null,
    /** Do `work` after everything asked for before, and before everything
     *  asked for after. It must not take a turn itself and wait for it. What
     *  was pressed in a document is for that one (ADR 1250): when another is
     *  on screen by then, it is not done, and the answer is undefined. */
    take<T>(work: () => T | Promise<T>): Promise<T | undefined> {
      const pressed = onScreen();
      const done = last.then(() => {
        const now = onScreen();
        return now.document === pressed.document && now.id === pressed.id
          ? work()
          : undefined;
      });
      last = done.catch(() => {});
      return done;
    },
    /** A turn that asks the engine about the text: it has all of it. */
    takeWithText<T>(work: () => T | Promise<T>): Promise<T | undefined> {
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
