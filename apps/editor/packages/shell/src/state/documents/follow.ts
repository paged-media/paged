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

// Subscriptions that follow the open documents (editor ADR 1250). An
// editor with several documents has an engine client and a scope for each,
// so whoever listens to "the document" from outside React (a host's
// handle, the plugin runtime) says which it means: the one on screen,
// wherever the user goes, or every one that is open.

import type { EditorScope } from "../editor-scope";
import { documentSessionsOf, type DocumentSession } from "./sessions";

/** What a document is listened to with; the returned function ends it. */
export type Follow = (session: DocumentSession) => () => void;

/** Keep `attach` on the document on screen: called for it now and again
 *  for each one that takes its place there. Returns the end of it. */
export function onShownDocument(
  scope: EditorScope,
  attach: Follow,
): () => void {
  const sessions = documentSessionsOf(scope);
  let on: DocumentSession | null = null;
  let off = () => {};
  const follow = () => {
    const { active } = sessions.snapshot();
    if (on?.key === active.key && on.client === active.client) return;
    off();
    on = active;
    off = sessions.attached() ? attach(active) : () => {};
  };
  const stop = sessions.subscribe(follow);
  follow();
  return () => {
    stop();
    off();
  };
}

/** Keep `attach` on every open document: called for each open now and for
 *  each that opens, and ended for each that closes. Returns the end of it. */
export function onEachDocument(scope: EditorScope, attach: Follow): () => void {
  const sessions = documentSessionsOf(scope);
  const on = new Map<string, { session: DocumentSession; off: () => void }>();
  const follow = () => {
    if (!sessions.attached()) return;
    const { open } = sessions.snapshot();
    for (const [key, held] of on) {
      if (open.some((s) => s.key === key && s.client === held.session.client))
        continue;
      held.off();
      on.delete(key);
    }
    for (const session of open)
      if (!on.has(session.key))
        on.set(session.key, { session, off: attach(session) });
  };
  const stop = sessions.subscribe(follow);
  follow();
  return () => {
    stop();
    for (const held of on.values()) held.off();
    on.clear();
  };
}
