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

// A file operation that failed is said where the person looks: in a notice
// that stays until it is closed, and in Activity and errors. A save and an
// export end in a download or in a file somewhere, so without a word "nothing
// happened" looks like "it is saved".

import {
  operationFeedbackOf,
  saveStateOf,
  type EditorScope,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";

import { M } from "./main-messages";

/** Say that `what` failed. For a save the notice goes again once the
 *  document is saved. */
export function reportFileFailure(
  scope: EditorScope,
  what: string,
  err: unknown,
): void {
  const message = (err instanceof Error ? err.message : String(err)).replace(
    /\.$/,
    "",
  );
  const feedback = operationFeedbackOf(scope);
  const save = saveStateOf(scope);
  const unsaved = save.get().failure !== null;
  const key = `paged.file|${what}`;
  feedback.report({
    action: what,
    title: t(unsaved ? M.saveFailed : M.fileFailed, { what, message }),
    outcome: "recoverable-failure",
    source: "paged.file",
    key,
    persistent: true,
  });
  if (unsaved) {
    const off = save.subscribe(() => {
      if (save.get().failure) return;
      off();
      feedback.clear(key);
    });
  }
  // eslint-disable-next-line no-console
  console.error(`${what} failed:`, err);
}
