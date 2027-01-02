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

// What the session tells the person: one line at a time, the last one kept
// for a panel that opens later.

import { t } from "@paged-media/strings";

import { NOTICES } from "./messages";
import type { SessionNotice } from "./session-helpers";

type Moved =
  { ok: true; rows: number; cols: number } | { ok: false; message: string };

export function noticeBoard() {
  let last: SessionNotice | null = null;
  const listeners = new Set<(n: SessionNotice) => void>();
  const post = (text: string, tone: SessionNotice["tone"]) => {
    last = { text, tone, seq: (last?.seq ?? 0) + 1 };
    for (const l of [...listeners]) l(last);
  };
  return {
    post,
    last: () => last,
    clear() {
      last = null;
    },
    dispose: () => listeners.clear(),
    on(listener: (n: SessionNotice) => void) {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
    /** `run`, whose answer is told as well. */
    told<A extends unknown[]>(
      run: (...args: A) => Promise<Moved>,
      as: "copied" | "pasted",
    ) {
      return async (...args: A): Promise<Moved> => {
        const r = await run(...args);
        // A pasted picture is seen selected, or why not has been said.
        if (r.ok ? r.rows === 0 : !r.message) return r;
        if (r.ok) {
          const { rows, cols } = r;
          post(t(NOTICES[as], { rows, cols, cells: rows * cols }), "ok");
        } else {
          const why = as === "copied" ? NOTICES.cantCopy : NOTICES.cantPaste;
          post(t(why, { reason: r.message }), "error");
        }
        return r;
      };
    },
  };
}
