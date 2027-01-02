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

// What the tool in hand holds between two presses and no document has yet
// (the Pen's path before its last point). A save, a close, a switch of tabs
// and a document that takes this one's place put it into the document first.

import { defineMessages, t } from "@paged-media/strings";

import { scoped, type EditorScope } from "./editor-scope";
import { operationFeedbackOf } from "./operation-feedback";

const M = defineMessages("shell.toolWork", {
  action: "finish the path",
  kept: "it is still being drawn. Try again, or discard it with Esc",
  keptFor:
    "{reason}. It is still being drawn: try again, or discard it with Esc",
});

export interface ToolWork {
  /** Is something held? */
  busy(): boolean;
  /** Put it into the document. Rejects with the reason; it is held on. */
  finish(): Promise<void>;
}

const OWN = scoped("toolWork", () => ({ current: null as ToolWork | null }));

/** The canvas names the tools of `scope`. Returns the unregister. */
export function setToolWork(scope: EditorScope, work: ToolWork): () => void {
  const own = scope.get(OWN);
  own.current = work;
  return () => {
    if (own.current === work) own.current = null;
  };
}

export const toolIsBusy = (scope: EditorScope): boolean =>
  scope.get(OWN).current?.busy() ?? false;

/** Put the tool's work into the document; false when it cannot go in, which
 *  is said, and the person goes on drawing. */
export async function finishToolWork(scope: EditorScope): Promise<boolean> {
  const { current } = scope.get(OWN);
  if (!current?.busy()) return true;
  try {
    await current.finish();
    return true;
  } catch (err) {
    const reason = (err instanceof Error ? err.message : String(err))
      .trim()
      .replace(/[.!?]$/, "");
    operationFeedbackOf(scope).report({
      action: t(M.action),
      outcome: "recoverable-failure",
      reason: reason ? t(M.keptFor, { reason }) : t(M.kept),
      document: "unchanged",
      source: "paged.tool",
      key: "paged.tool|finish",
      prominent: true,
    });
    return false;
  }
}
