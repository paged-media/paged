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

// What an older Draw kept beside an element (a stack of fills and strokes, or
// items drawn from it) becomes the element's own when the document opens: the
// engine's `convertAppearances` (engine ADR 1559), as part of opening. It
// finds nothing in a document that was moved before.

import type { BundleHost } from "@paged-media/plugin-api";

import { hostHere } from "../open-document";
import { draw } from "./drawing";
import { asPartOfOpening } from "./opening";

const convert = async (host: BundleHost): Promise<void> => {
  const done = await draw(host, { op: "convertAppearances", args: {} });
  if (!done.done) host.log.warn(`Convert appearances: ${done.why}`);
};

/** Run it now (a document may already be open) and whenever a document opens,
 *  once for each: one the user comes back to is done (and what they undid
 *  there stays undone). Serialised: an open during a run waits for it, and
 *  each run stays on the document it was for. */
export function installAppearanceMigration(host: BundleHost): {
  dispose(): void;
  /** Resolves when the runs started so far have finished (specs). */
  idle(): Promise<void>;
} {
  let chain: Promise<void> = Promise.resolve();
  const run = () => {
    const here = hostHere(host);
    chain = chain
      .then(() => asPartOfOpening(here, () => convert(here)))
      .catch((e) => host.log.warn(`Convert appearances: ${String(e)}`));
  };
  run();
  let sub: { dispose(): void } | null = null;
  try {
    sub = host.document.onDidOpen((e) => {
      if (!e.returning) run();
    });
  } catch {
    sub = null;
  }
  return {
    dispose: () => sub?.dispose(),
    idle: () => chain,
  };
}
