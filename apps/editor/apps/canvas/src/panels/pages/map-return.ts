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

// Direct Layout 15.04 — where the document map goes back to. A reveal from
// one view into another (an overset story from Structure into Stories, on
// its detail) remembers the view it left, its search and its scroll; Back
// returns to all three, the focus on the row it started from. The rows
// of the view come back over a few renders (its collections are read as
// it mounts), so the scroll and the focus are set again as they arrive,
// until they hold, the reader takes over, or a moment has passed.

import type { LensId } from "./page-lenses";

/** Where a reveal returns to. */
export interface MapReturn {
  readonly lens: LensId;
  readonly query: string;
  readonly scrollTop: number;
  /** The row the reveal started from: it takes the focus again. */
  readonly row: string | null;
}

/** What ends the wait for the rows: the reader's own scrolling. */
const READER = ["wheel", "pointerdown", "keydown", "touchstart"] as const;

/**
 * Give `el` back its scroll, and the focus to the row `row` names (a
 * `data-lens-row`), again whenever its content changes, until both hold,
 * the reader takes over or `patienceMs` passes. Returns the stop.
 */
export function restoreView(
  el: HTMLElement,
  back: Pick<MapReturn, "scrollTop" | "row">,
  patienceMs = 2000,
): () => void {
  let done = false;
  let focused = back.row === null;
  const observer = new MutationObserver(() => apply());
  const timer = setTimeout(() => stop(), patienceMs);
  function stop() {
    if (done) return;
    done = true;
    observer.disconnect();
    clearTimeout(timer);
    for (const type of READER) el.removeEventListener(type, stop);
  }
  function apply() {
    if (done) return;
    if (!focused && back.row !== null) {
      const row = el.querySelector<HTMLElement>(
        `[data-lens-row="${CSS.escape(back.row)}"]`,
      );
      if (row) {
        row.focus({ preventScroll: true });
        focused = true;
      }
    }
    el.scrollTop = back.scrollTop;
    if (focused && Math.abs(el.scrollTop - back.scrollTop) < 1) stop();
  }
  observer.observe(el, { childList: true, subtree: true });
  for (const type of READER) el.addEventListener(type, stop, { passive: true });
  apply();
  return stop;
}
