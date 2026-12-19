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

// The document on screen, held by work that waits: an export that reads for
// a while, a placement that starts with a file picker, a command that reads
// the caret's formatting before it writes. The user can be in another open
// document by then (extensions ADR 1117), and two copies of one file share
// their story and frame ids.

import type { BundleHost } from "@paged-media/plugin-api";
import { documentStays, hostHere } from "@paged-media/helpers";

type Answer = () => unknown;

const nothing: Answer = () => null;
const no: Answer = () => false;
const silent: Answer = () => undefined;
const notWritten: Answer = async () => ({
  applied: false,
  error: "another document is on screen now",
});
const refused: Answer = () =>
  Promise.reject(new Error("failed: another document is on screen now"));

/** What the doors that are the screen's, not a document's, answer once
 *  another document is on it: there is no caret to read or write at,
 *  nothing to show, nowhere to go. A method not named here stays as it is
 *  (a file is saved from any document). */
const SCREEN: {
  [door in "text" | "viewport" | "shell" | "diagnostics"]: Partial<
    Record<PropertyKey, Answer>
  >;
} = {
  text: {
    caret: nothing,
    selection: nothing,
    properties: async () => null,
    characterRange: async () => null,
    contentRange: async () => null,
    format: notWritten,
    applyStyle: notWritten,
  },
  viewport: { revealText: async () => false, goToPage: async () => false },
  shell: {
    openPanel: silent,
    showView: no,
    subContext: nothing,
    enterSubContext: no,
    exitSubContext: no,
    setDocumentContext: silent,
  },
  diagnostics: { set: silent, clear: silent },
};

/**
 * `host` kept on the document on screen now. Its document doors go on with
 * that document. The caret, the object model, the viewport, the shell and
 * the problems are the screen's: once another document is on it, they
 * answer as {@link SCREEN} says, and `objects` refuses.
 */
export function documentHere(host: BundleHost): BundleHost {
  const kept = hostHere(host);
  if (kept === host) return host;
  const stays = documentStays(host);
  const whileHere = (
    door: object,
    left: (method: PropertyKey) => Answer | undefined,
  ) =>
    new Proxy(
      {},
      {
        get(_target, key) {
          const method: unknown = Reflect.get(door, key);
          const gone = left(key);
          if (typeof method !== "function") return method;
          return (...args: unknown[]): unknown =>
            gone && !stays() ? gone() : Reflect.apply(method, door, args);
        },
      },
    );
  const doors = new Map<PropertyKey, unknown>();
  for (const [door, left] of Object.entries(SCREEN)) {
    const live: unknown = Reflect.get(kept, door);
    if (live)
      doors.set(
        door,
        whileHere(live, (method) => left[method]),
      );
  }
  if (kept.objects)
    doors.set(
      "objects",
      whileHere(kept.objects, () => refused),
    );
  return new Proxy({} as BundleHost, {
    get: (_target, key) =>
      doors.has(key) ? doors.get(key) : (Reflect.get(kept, key) as unknown),
  });
}
