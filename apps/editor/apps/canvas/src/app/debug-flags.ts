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

// Debug flags — diagnostics a developer opts into per page load, never
// chrome a user sees by default. `?debug=hits` (comma-separate several:
// `?debug=hits,hud`). Read once at module load: a flag is a property of
// the session, not something that toggles under a mounted canvas. Only
// the flags below are taken; any other name is refused (url.debug in the
// settings inventory), so a link cannot switch on something nobody
// declared. None of them is a Settings row: diagnostics stay out of the
// release controls.

/** The flags a page load may ask for. */
export const DEBUG_FLAGS = [
  // Hit-test markers on the canvas.
  "hits",
  // The viewport's developer readout (renderer, fps, cache, camera).
  "hud",
  // The developer panels in a production build's page entry (ADR 207).
  "panels",
  // The interaction contract's slow worker (dev-handles.ts).
  "chaos",
] as const;

export type DebugFlag = (typeof DEBUG_FLAGS)[number];

const isDebugFlag = (name: string): name is DebugFlag =>
  (DEBUG_FLAGS as readonly string[]).includes(name);

function readDebugFlags(): ReadonlySet<DebugFlag> {
  try {
    const raw = new URLSearchParams(globalThis.location?.search ?? "").get(
      "debug",
    );
    return new Set(
      (raw ?? "")
        .split(",")
        .map((f) => f.trim())
        .filter(isDebugFlag),
    );
  } catch {
    return new Set();
  }
}

const FLAGS = readDebugFlags();

/** True when the page was opened with `?debug=<name>` and `name` is one of
 *  the declared flags. */
export function debugFlag(name: DebugFlag): boolean {
  return FLAGS.has(name);
}
