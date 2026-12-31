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

// Which changes to the document are this session's (sheet ADR 542 amendment).
// A change event arrives before the reply of the write that made it, so while
// a write is on its way the events seen are kept, and the reply names the one
// that is the session's own. A placement measures texts and reads pages for a
// while between its writes: what someone changes meanwhile is theirs.

import type {
  BundleHost,
  DocumentChangeEvent,
  MutateOptions,
  MutationInput,
  MutationOutcome,
} from "@paged-media/plugin-api";

import { withMutate } from "./refresh-step";

export interface OwnWrites {
  /** The host the session reads and writes through. */
  readonly host: BundleHost;
  /** Run `write`: the changes it makes through {@link host} are the
   *  session's own. */
  during<T>(write: () => Promise<T>): Promise<T>;
  /** Pass `e` to `foreign` unless the session made it, now or once the write
   *  on its way has been answered. */
  tell(e: DocumentChangeEvent, foreign: (e: DocumentChangeEvent) => void): void;
}

export function ownWrites(document: BundleHost): OwnWrites {
  let writing = 0;
  let sent = 0;
  /** The steps the writes on their way made, once answered. */
  const own = new Set<number>();
  /** A host that does not number its writes: all seen with one are its. */
  let unnumbered = false;
  let kept: (() => void)[] = [];

  function answered(): void {
    if (sent > 0) return;
    const seen = kept;
    kept = [];
    for (const tell of seen) tell();
    own.clear();
    unnumbered = false;
  }

  const mutate = async (
    m: MutationInput,
    options?: MutateOptions,
  ): Promise<MutationOutcome> => {
    if (writing === 0) return document.document.mutate(m, options);
    sent += 1;
    try {
      const out = await document.document.mutate(m, options);
      if (out.applied && out.appliedSeq !== undefined) own.add(out.appliedSeq);
      else if (out.applied) unnumbered = true;
      return out;
    } finally {
      sent -= 1;
      answered();
    }
  };

  return {
    host: withMutate(document, mutate),
    async during(write) {
      writing += 1;
      try {
        return await write();
      } finally {
        writing -= 1;
      }
    },
    tell(e, foreign) {
      if (sent === 0) return foreign(e);
      kept.push(() => {
        const seq = e.appliedSeq;
        if (unnumbered || seq === undefined || own.has(seq)) return;
        foreign(e);
      });
    },
  };
}
