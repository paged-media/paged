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

// One bundle for all the open documents (extensions ADR 1117): its host's
// doors address the document on screen, whichever that is by the time an
// answer is there. So every flow that writes takes `hostHere` before its
// first await and does the rest through it: what it reads, writes, undoes
// and selects are one document's, with another on screen by then too. What
// it has to SAY is about the document on screen, and is dropped when that
// is another one (`isOnScreen`).

import type { BundleHost } from "@paged-media/plugin-api";
import { hostHere as keptHere, isNoDocument } from "@paged-media/helpers";

import { shareLinkIndexWhileShown } from "./link-index";

/** Per kept host: is its document on screen? */
const onScreen = new WeakMap<object, () => boolean>();

/**
 * `host` kept on the document on screen now; `host` itself when it is kept
 * on one already, and under a host with one document. The same document
 * answers the same object, so it also keys what is held per document.
 */
export function hostHere(host: BundleHost): BundleHost {
  const here = keptHere(host);
  if (here !== host && !onScreen.has(here)) {
    const id = host.document.activeId();
    const shown = (): boolean => host.document.activeId() === id;
    onScreen.set(here, shown);
    shareLinkIndexWhileShown(here, host, shown);
  }
  return here;
}

/** For `catch` on a question to the engine: null when no document is open. */
export function ifNoneOpen(error: unknown): null {
  if (isNoDocument(error)) return null;
  throw error;
}

/** What stands for the EDITOR `host` is of, as a key: the same for its
 *  documents and every host kept on one of them. */
export const editorOf = (host: Pick<BundleHost, "overlay">): object =>
  host.overlay;

/** Is the document `host` is kept on on screen? A host that is kept on
 *  none is about the one on screen, whichever that is. */
export function isOnScreen(host: object): boolean {
  // A view of a kept host (a recipe's rebuild inside its step) is its heir.
  for (let h: object | null = host; h; h = Object.getPrototypeOf(h)) {
    const shown = onScreen.get(h);
    if (shown) return shown();
  }
  return true;
}

/** Publish what a flow over `host` has to say about its document. */
export function publishOnScreen(
  host: Pick<BundleHost, "bindings">,
  binding: string,
  value: unknown,
): void {
  if (isOnScreen(host)) host.bindings.publish(binding, value);
}
