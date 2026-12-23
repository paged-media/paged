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

// What the open image holds, as an identity (image ADR 489).
//
// Every edit takes a new number that is never given out again, so two
// equal numbers mean the same content. A counter that went back down with
// a cancelled preview would give the next edit the preview's number.

/** What an edit changed. `pixels`: what the layers show. `structure`: the
 *  layers, paths or channels, not a pixel (a name, a lock, a link).
 *  `document`: what lies beside the layers (guides, notes, resolution). */
export type EditKind = "pixels" | "structure" | "document";

export interface RevisionMark {
  readonly pixels: number;
  readonly structure: number;
  readonly document: number;
}

export interface Revisions extends RevisionMark {
  /** Is anything here that the last commit does not hold? */
  readonly uncommitted: boolean;
  edited(kind: EditKind): void;
  /** The document holds the revision `document` (a commit read it). */
  committed(document: number): void;
  mark(): RevisionMark;
  /** Back to `mark`: the content IS that one again. */
  restore(mark: RevisionMark): void;
  /** A new image: 0 everywhere, as it was opened. */
  reset(): void;
}

export function createRevisions(): Revisions {
  let last = 0;
  let saved = 0;
  let now: RevisionMark = { pixels: 0, structure: 0, document: 0 };
  return {
    get pixels() {
      return now.pixels;
    },
    get structure() {
      return now.structure;
    },
    get document() {
      return now.document;
    },
    get uncommitted() {
      return now.document !== saved;
    },
    edited(kind) {
      last += 1;
      now = { ...now, [kind]: last, document: last };
    },
    committed(document) {
      saved = document;
    },
    mark: () => now,
    restore(mark) {
      now = mark;
    },
    reset() {
      saved = 0;
      now = { pixels: 0, structure: 0, document: 0 };
    },
  };
}
