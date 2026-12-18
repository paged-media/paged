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

// THE ENGINE BOOT in the DOM lane. image-js picks its loader by
// `typeof window`; under happy-dom it would take the browser path (a
// bundler `?url` import Bun cannot serve). `withNodeEngine` hides
// `window` while the session (or the object model's codec) boots its
// engine; booted once, it is cached, and everything after runs with the
// DOM in place.

import { act } from "@testing-library/react";

/** Run `fn` with `window` hidden, so the image engine boots its Node
 *  loader. */
export async function withNodeEngine<T>(fn: () => Promise<T>): Promise<T> {
  const g = globalThis as { window?: unknown };
  let out!: T;
  // React 19 reads `window.event` when it schedules and when it runs work,
  // so no React work may run while `window` is hidden. Work already in the
  // scheduler runs first, with `window` in place (a few macrotasks); work
  // the engine boot triggers lands in act()'s queue, which act() flushes
  // once the callback has returned and `window` is back.
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    const w = g.window;
    g.window = undefined;
    try {
      out = await fn();
    } finally {
      g.window = w;
    }
  });
  return out;
}
