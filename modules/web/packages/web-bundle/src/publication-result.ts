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

// What the publication rendering of each web frame came to, the last time
// the canvas drew its saved source (Direct Layout 27.01): whether the
// content fits its frame, and which faces the host drew in its default font.
// The auto renderer records it after every render it runs; the source panel's
// Check tab reads it for the frame it edits. One map per host, a plain
// subscribe/notify pair.

/** The publication result of one source (a frame, or a thread's first). */
export interface PublicationResult {
  /** Whether the engine drew the source at all. */
  rendered: boolean;
  /** Frames that received a layer (a thread's chain counts each). */
  frames: number;
  /** The content does not fit (shrink at its smallest, a thread's end). */
  overset: boolean;
  /** Faces the host drew in its default font; null when the host does not
   *  say (one before scene-layer protocol 68). */
  fontFallbacks: string[] | null;
  /** The render's own problems, user-worded. */
  messages: string[];
  /** Counts the renders of this host, so a reader can tell a new one. */
  seq: number;
}

interface Slot {
  results: Map<string, PublicationResult>;
  listeners: Set<() => void>;
  seq: number;
}

const slots = new WeakMap<object, Slot>();

function slotOf(host: object): Slot {
  let slot = slots.get(host);
  if (!slot) {
    slot = { results: new Map(), listeners: new Set(), seq: 0 };
    slots.set(host, slot);
  }
  return slot;
}

function notify(slot: Slot): void {
  for (const l of [...slot.listeners]) l();
}

/** Record what the render of `sourceId`'s saved source came to. */
export function recordPublicationResult(
  host: object,
  sourceId: string,
  result: Omit<PublicationResult, "seq">,
): void {
  const slot = slotOf(host);
  slot.results.set(sourceId, { ...result, seq: ++slot.seq });
  notify(slot);
}

/** Forget a source that is gone. */
export function forgetPublicationResult(host: object, sourceId: string): void {
  const slot = slotOf(host);
  if (slot.results.delete(sourceId)) notify(slot);
}

/** The last publication result of `sourceId`, or null before its first
 *  render. */
export function publicationResultOf(
  host: object,
  sourceId: string,
): PublicationResult | null {
  return slotOf(host).results.get(sourceId) ?? null;
}

export function subscribePublicationResults(
  host: object,
  listener: () => void,
): () => void {
  const slot = slotOf(host);
  slot.listeners.add(listener);
  return () => slot.listeners.delete(listener);
}
