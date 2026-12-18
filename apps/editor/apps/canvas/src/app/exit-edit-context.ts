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

// `host.shell.exitEditContext`'s host side (extensions ADR 334): leave the
// active edit context of a bundle, committing or cancelling it. With
// `pending` the bundle says its context holds work it has not handed to
// the document, and what leaving does with it; the host asks first,
// through the question every way out of a context asks (editor ADR 1214),
// offering that way out and Cancel. Cancel keeps the context and its work
// (the Direct Layout brief's 08.12: Back to frame, then Cancel, and the
// edited layer and the unsaved pixels are still there).

import { askContextExit, type EditorScope } from "@paged-media/shell";

/** The edit-context stack as the door reads it. */
export interface ExitStack {
  readonly active: { readonly type: string; readonly label: string } | null;
  commit(): void;
  cancel(): void;
}

/** Leave the active context of `type`; answers whether it was left. */
export async function exitEditContextAsked(
  scope: EditorScope,
  stackOf: () => ExitStack,
  type: string,
  opts: { commit: boolean; pending?: string },
): Promise<boolean> {
  const asked = stackOf().active;
  if (asked?.type !== type) return false;
  if (opts.pending) {
    const answer = await askContextExit(scope, {
      label: asked.label,
      // The module's own way out is the breadcrumb's kind of exit: the
      // user chose to leave.
      reason: "breadcrumb",
      detail: opts.pending,
      answers: [opts.commit ? "commit" : "discard", "cancel"],
    });
    if (answer === "cancel") return false;
    // The question took a while: the context may have gone meanwhile.
    if (stackOf().active?.type !== type) return false;
  }
  const stack = stackOf();
  if (opts.commit) stack.commit();
  else stack.cancel();
  return true;
}
