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

// A part of the editor that loads when it is first shown (a panel, a
// dialog, a flyout) and whose files did not arrive: the connection is
// down, or a new release replaced them.
//
// `React.lazy` keeps a failed load for good: whoever shows the part again
// gets the same failure, also once the connection is back. `lazyPart` is
// `React.lazy` with a way on: the error it throws is a `PartLoadError`,
// and after its `again()` the next mount asks for the files once more. The
// error nets call it (chrome/ContainedError.tsx): a panel's "Try again",
// and `Deferred` when it closes the dialog that did not come.

import { createElement, lazy, type ReactNode } from "react";

/** The files of a part did not arrive. Its message is the cause's. */
export class PartLoadError extends Error {
  constructor(
    cause: unknown,
    /** The next mount of the part asks for its files again. */
    readonly again: () => void,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "PartLoadError";
  }
}

/** A component whose module loads when it is first shown, and can be asked
 *  for again after a failed load. Show it inside a `Suspense`. */
export function lazyPart<T extends (props: never) => ReactNode>(
  load: () => Promise<{ default: T }>,
): T {
  // The props are the caller's, checked against T; here they only pass.
  const loadAny = load as unknown as () => Promise<{
    default: (props: object) => ReactNode;
  }>;
  const attempt = () =>
    lazy(() =>
      loadAny().catch((error: unknown) => {
        throw new PartLoadError(error, () => {
          made.part = attempt();
        });
      }),
    );
  const made = { part: attempt() };
  return function LazyPart(props: object) {
    return createElement(made.part, props);
  } as unknown as T;
}
