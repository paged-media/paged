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

// What the object model remembers of the document on screen, and of no
// other: two copies of one template share every frame id, and one revision
// number names other layers in each.

import type { BundleHost, SceneTreeNode } from "@paged-media/plugin-api";

import type { ImageFrame } from "../object-engine";

export interface Held {
  /** The document (null where the host does not name it). */
  readonly of: string | null;
  /** Frames by `frameId|marker`. A marker names a content-addressed
   *  record, so an entry never goes stale for its key — but the frame's
   *  image can change under an unchanged marker, so each entry is
   *  re-VALIDATED (one placed-image read) after every document change.
   *  Bounded by the layers' weight; oldest first out. */
  readonly cache: Map<string, ImageFrame>;
  readonly validated: Set<string>;
  /** Frames found to carry no placed image, until the document changes. */
  readonly notImages: Set<string>;
  tree: Promise<SceneTreeNode[]> | null;
}

/** One read or one plan: the document it began in, and what is held of
 *  it. */
export interface Read {
  readonly host: BundleHost;
  readonly held: Held;
}

/** The layer data kept for the frames read last. It lies in the engine's
 *  memory, which the open image shares. */
const CACHE_BYTES = 256 * 1024 * 1024;
const CACHE_MAX = 32;

export const activeDocument = (host: BundleHost): string | null =>
  host.document.activeId?.() ?? null;

export const nothingHeld = (host: BundleHost): Held => ({
  of: activeDocument(host),
  cache: new Map(),
  validated: new Set(),
  notImages: new Set(),
  tree: null,
});

/** Let go of `frame` after the work at hand, which may still read it. */
const release = (frame: ImageFrame) => void setTimeout(() => frame.release());

export function forget({ cache }: Held): void {
  for (const frame of cache.values()) release(frame);
  cache.clear();
}

export function remember(
  { cache }: Held,
  key: string,
  frame: ImageFrame,
): void {
  const before = cache.get(key);
  if (before && before !== frame) release(before);
  cache.delete(key);
  cache.set(key, frame);
  let weight = 0;
  for (const f of cache.values()) weight += f.weight;
  for (const [oldest, f] of cache) {
    if (f === frame || (weight <= CACHE_BYTES && cache.size <= CACHE_MAX))
      break;
    cache.delete(oldest);
    weight -= f.weight;
    release(f);
  }
}
