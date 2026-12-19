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

// Requests to the Web source panel from elsewhere in the bundle (Direct
// Layout 27.02): the Properties panel's "Local inputs" opens it at Inputs,
// its "Review draft" at Layout with the selected frame's draft reviewed
// against what the frame holds. One store per activation.

import type { SourceTab } from "./source-tabs";

/** The tab asked for last, and a number that grows with every request. */
export interface SourceRequest {
  readonly tab: SourceTab | null;
  readonly seq: number;
}

export interface SourceRequests {
  /** Show `tab`; with `review`, review the selected frame's draft. */
  request(tab: SourceTab, review?: boolean): void;
  read(): SourceRequest;
  /** Whether a review was asked for since the last take (taken once). */
  takeReview(): boolean;
  subscribe(listener: () => void): () => void;
}

export function sourceRequests(): SourceRequests {
  let current: SourceRequest = { tab: null, seq: 0 };
  let review = false;
  const listeners = new Set<() => void>();
  return {
    request(tab, wantsReview = false) {
      current = { tab, seq: current.seq + 1 };
      review = wantsReview;
      for (const l of [...listeners]) l();
    },
    read: () => current,
    takeReview() {
      const was = review;
      review = false;
      return was;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
