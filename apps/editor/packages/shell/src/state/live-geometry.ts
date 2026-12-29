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

// Where the selection is while a gesture moves it (editor ADR 1260).
//
// The selection's committed geometry changes when a gesture ends. While one
// runs the engine says where its targets are after every pointer sample
// (`CanvasClient.onGestureGeometry`), and this store holds the newest
// answer, one per frame. Everything that draws the selection or shows its
// measures reads its place through `useLiveGeometry` or `useLiveItems`
// (use-live-geometry.ts), so the frame, the handles and the numbers move
// with the object, and only those components render during a drag.
//
// The hand-over at the end: the live place stays until the committed one
// has reached React. A gesture's end alone changes nothing on screen, so
// nothing jumps back for a frame.

import { createContext, type Context } from "react";

import type {
  CanvasClient,
  ElementGeometryItem,
  ElementId,
} from "@paged-media/client";

type Items = readonly ElementGeometryItem[];

/** The places a gesture gives its targets. */
export interface LiveSelection {
  /** By element, as the engine answers: a pasteboard item in its spread's
   *  space. */
  readonly items: ReadonlyMap<string, ElementGeometryItem>;
  /** The gesture ended: `items` stand in only for the committed geometry
   *  that was read before its end. */
  readonly outdated: ReadonlySet<ElementGeometryItem> | null;
}

export interface LiveGeometry {
  subscribe(listener: () => void): () => void;
  get(): LiveSelection | null;
  /** Follow the gestures of `client`; returns what stops it. */
  follow(client: CanvasClient): () => void;
  /** The committed geometry React now holds. */
  landed(items: Items): void;
}

/** How long an ended gesture's places outlast a committed read that never
 *  comes (the read failed). */
const GIVE_UP_MS = 2000;

/** Replies that end a gesture: its commit, its cancel, or the refusal of
 *  either (the engine has let go of it all the same). */
const ENDS: ReadonlySet<string> = new Set([
  "gestureCommitted",
  "gestureCancelled",
  "gestureFailed",
]);

const keyOf = (id: ElementId) =>
  `${id.kind}|${typeof id.id === "string" ? id.id : JSON.stringify(id.id)}`;

const byElement = (items: Items) => new Map(items.map((i) => [keyOf(i.id), i]));

export function createLiveGeometry(): LiveGeometry {
  const listeners = new Set<() => void>();
  let shown: LiveSelection | null = null;
  let next: Items | null = null;
  let frame: number | null = null;
  let giveUp: ReturnType<typeof setTimeout> | null = null;
  let committed: Items = [];

  const show = (value: LiveSelection | null) => {
    if (giveUp !== null) clearTimeout(giveUp);
    giveUp = null;
    if (value === shown) return;
    shown = value;
    for (const l of [...listeners]) l();
  };
  const dropFrame = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  const onFrame = () => {
    frame = null;
    const items = next;
    next = null;
    if (items) show({ items: byElement(items), outdated: null });
  };
  const publish = (items: Items) => {
    next = items;
    frame ??= requestAnimationFrame(onFrame);
  };
  const end = () => {
    dropFrame();
    const items = next ? byElement(next) : shown?.items;
    next = null;
    if (!items) return;
    show({ items, outdated: new Set(committed) });
    giveUp = setTimeout(() => show(null), GIVE_UP_MS);
  };
  const reset = () => {
    dropFrame();
    next = null;
    show(null);
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => shown,
    follow(client) {
      // A stand-in client (a test's, an embedder's) may run no gestures.
      const offGeometry = client.onGestureGeometry?.(publish);
      const offReplies = client.subscribe((msg) => {
        if (ENDS.has(msg.kind)) end();
        else if (msg.kind === "documentLoaded") reset();
      });
      return () => {
        offGeometry?.();
        offReplies();
        reset();
      };
    },
    landed(items) {
      if (items === committed) return;
      committed = items;
      if (shown?.outdated) show(null);
    },
  };
}

/** What the readers of the live places need besides the selection. */
export interface LiveGeometryDoor {
  store: LiveGeometry;
  /** Pasteboard items placed on a page, as `placedGeometry` does it. */
  place: (items: ElementGeometryItem[]) => ElementGeometryItem[];
  /** Have the pages asked for that `place` needs for `items`. */
  ask: (items: readonly ElementGeometryItem[]) => void;
}

export const LiveGeometryContext: Context<LiveGeometryDoor | null> =
  createContext<LiveGeometryDoor | null>(null);

/** `committed`, each where the gesture has it. */
export interface LivePlaces {
  /** The live place of each item, null where it has none. */
  places: readonly (ElementGeometryItem | null)[];
  /** The items, a live place standing in for the committed one. */
  items: ElementGeometryItem[];
}

/** One answer per snapshot and committed geometry: a reader that compares
 *  by identity sees a new one only when something moved. */
const answers = new WeakMap<
  LiveSelection,
  { committed: Items; places: LivePlaces | null }
>();

/** Null when no item has a live place. */
export function livePlaces(
  committed: Items,
  live: LiveSelection | null,
): LivePlaces | null {
  if (!live) return null;
  const known = answers.get(live);
  if (known?.committed === committed) return known.places;
  const { items, outdated } = live;
  const places = committed.map((item) =>
    outdated && !outdated.has(item)
      ? null
      : (items.get(keyOf(item.id)) ?? null),
  );
  const answer = places.some((p) => p !== null)
    ? { places, items: committed.map((item, i) => places[i] ?? item) }
    : null;
  answers.set(live, { committed, places: answer });
  return answer;
}
