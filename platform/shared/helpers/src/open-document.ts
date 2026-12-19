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

// State and work of a built-in where the editor holds several documents open
// (editor ADR 1250, extensions ADR 1117). A bundle runs once for all of
// them and its doors address the one on screen, so three things need saying
// wherever it keeps or awaits something:
//
// · what it HOLDS for a document is that document's: `perDocument`;
// · what it goes on to WRITE after a wait goes where it was begun:
//   `hostHere`;
// · what it would SHOW or adopt after a wait is dropped when another
//   document has come on screen: `documentStays`.
//
// Element ids are not unique across documents (two copies of one template
// share every one), so an id never tells them apart.
//
// Under a host with one document (an older one, a test's) all three mean
// what they always did: the one open document, until another replaces it.

import type { BundleHost } from "@paged-media/plugin-sdk/api";

/** The doors these read. A partial host (a test's) may lack the last. */
type Host = {
  readonly document: Pick<BundleHost["document"], "onDidOpen"> &
    Partial<Pick<BundleHost["document"], "activeId">>;
} & Partial<Pick<BundleHost, "forDocument">>;

const activeId = (host: Host): string | null =>
  host.document.activeId?.() ?? null;

/**
 * `host` kept on the document on screen now: what a piece of work that
 * outlasts an await reads and writes through, from its first read on. Its
 * result lands in that document whatever is on screen by then, and is
 * refused once that document is closed. Take it before the first await.
 */
export function hostHere<H extends Host>(host: H): H {
  const id = activeId(host);
  return ((id !== null && host.forDocument?.(id)) || host) as H;
}

/**
 * Is the document that is on screen now still the one at a later moment?
 * The answer to ask after each await of work whose result is shown, or is
 * taken into what the bundle holds for the document on screen.
 */
export function documentStays(host: Host): () => boolean {
  const id = activeId(host);
  let opened = false;
  if (id !== null) return () => activeId(host) === id;
  // One document: it stays until another is opened in its place.
  const off = host.document.onDidOpen(() => {
    opened = true;
    off.dispose();
  });
  return () => !opened;
}

/** What {@link perDocument} keeps. */
export interface PerDocument<T> {
  /** The document on screen's; made the first time it is asked for. */
  readonly current: T;
  /** Every open document's that has one. */
  all(): readonly T[];
  dispose(): void;
}

/**
 * One value for each open document: the one on screen's is `current`. A
 * document come back to has the value it was left with; one that closed
 * takes its value with it (`drop` ends it).
 */
export function perDocument<T>(
  host: Host,
  make: () => T,
  drop: (value: T) => void = () => {},
): PerDocument<T> {
  const kept = new Map<string | null, T>();
  // Whoever is no longer open goes when another document comes: under a
  // host with one document, the value of the one it replaced.
  const sub = host.document.onDidOpen(() => {
    for (const [id, value] of [...kept]) {
      if (id !== null && host.forDocument?.(id)) continue;
      kept.delete(id);
      drop(value);
    }
  });
  return {
    get current() {
      const id = activeId(host);
      let value = kept.get(id);
      if (value === undefined) kept.set(id, (value = make()));
      return value;
    },
    all: () => [...kept.values()],
    dispose() {
      sub.dispose();
      for (const value of kept.values()) drop(value);
      kept.clear();
    },
  };
}
