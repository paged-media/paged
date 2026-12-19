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

// "Save to document" asked of the Web source panel by the frame's control
// bar (Direct Layout 09.69). The panel owns the one save of a draft (its
// button, its refusal message, its Check offer), so the bar does not write
// the source itself: it asks, and the source editor of that frame saves its
// draft as its own button would. A request waits until an editor of the
// frame is mounted to take it (the bar opens the panel). One channel per
// draft store, the store the panel and the bar share.

import type { DraftStore } from "../panels/draft-store";

export interface SaveRequests {
  /** Ask the editor of `key`'s frame to save its draft. */
  request(key: string): void;
  /** Take a pending request for `key` (true once per request). */
  take(key: string): boolean;
  /** Called on every request. */
  subscribe(listener: () => void): () => void;
}

const channels = new WeakMap<DraftStore, SaveRequests>();

/** The save channel of the frames whose drafts `drafts` keeps. */
export function saveRequestsFor(drafts: DraftStore): SaveRequests {
  let channel = channels.get(drafts);
  if (channel) return channel;
  const pending = new Set<string>();
  const listeners = new Set<() => void>();
  channel = {
    request(key) {
      pending.add(key);
      for (const l of [...listeners]) l();
    },
    take: (key) => pending.delete(key),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  channels.set(drafts, channel);
  return channel;
}
