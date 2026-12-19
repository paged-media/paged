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

// Navigation history (interaction contract UXI-CAM-016; the redesign
// strategy's §4.2; editor ADR "Navigation history and one current page"):
// Back and Forward through the places an EXPLICIT navigation left — a fit,
// a page key, a click in the Pages, Structure or Issues lens, a search,
// comment, preflight or problem jump, Go to page. A free pan or zoom (the
// wheel, the Hand, the zoom field, a preset) is not a navigation: it moves
// the camera inside the place the user is, and Back returns from where the
// last navigation started, wherever the user has wandered since.
//
// It works like a browser's: a navigation from A pushes A and forgets the
// forward entries; Back from the live camera C returns the last entry and
// keeps C for Forward; Forward does the reverse. A run of free moves (a
// camera drag, zoom ticks) between two navigations is therefore ONE return
// point: the place the next navigation leaves, or the place Back keeps for
// Forward, never one entry per tick (the brief's 07.10).
//
// The location trail (Direct Layout plan §3; the brief's 07.10; editor ADR
// 1211, amendment of 2026-12-17). Each entry is a camera and, when the
// editor has attached its location door (`attach`, state/location-trail.tsx),
// the LOCATION that camera was: its document, page, zoom strategy, viewport
// anchor, editing scope, selection, originating query and label. Going Back
// or Forward through the door (`travel`) restores the camera and the
// recorded selection; a selection is still not an undo step (ADR 1201
// D-15), and the document never changes. A location whose page or objects
// are gone falls back to the nearest surviving page, with a notice: the
// door's business.
//
// One per open document (it lives in the document's camera store, editor ADR
// 1250), emptied when another document takes its place: a camera of another
// document points nowhere.

import type { Camera, ElementId } from "@paged-media/client";

/** How many places Back remembers. */
export const NAVIGATION_HISTORY_LIMIT = 50;

/** What the Back and Forward controls show. */
export interface NavigationHistoryState {
  /** Places Back can return to. */
  readonly back: number;
  /** Places Forward can return to. */
  readonly forward: number;
}

/** How a place's view was arrived at: one of the fits, or a zoom the user
 *  set (`manual`). */
export type ZoomStrategy =
  "fitPage" | "fitSpread" | "fitSelection" | "fitDocument" | "manual";

/** A selected table cell, by its address. */
export interface LocationCell {
  readonly storyId: string;
  readonly tableId: string;
  readonly row: number;
  readonly col: number;
  readonly pageId: string;
}

/** A text range (a caret when `start` = `end`) in a story. */
export interface LocationText {
  readonly storyId: string;
  readonly start: number;
  readonly end: number;
  readonly affinity: boolean;
}

/** What was selected at a place: page items, a table cell, and the text
 *  range being edited (Direct Layout 18.14: Previous view gives back the
 *  text selection too). */
export interface LocationSelection {
  readonly elements: readonly ElementId[];
  readonly cell: LocationCell | null;
  readonly text?: LocationText | null;
}

/** A place in a document (the plan's location trail). */
export interface Location {
  readonly docId: string | null;
  /** The page the view was on (`current-page.ts`'s rule), null without
   *  pages. */
  readonly pageId: string | null;
  /** That page's index then: what the nearest surviving page is measured
   *  from when it is gone. */
  readonly pageIndex: number;
  /** The pages the view showed (a spread's), in order; at least the page. */
  readonly pageIds: readonly string[];
  readonly zoomStrategy: ZoomStrategy;
  /** The camera's scale (1 = 100 %). */
  readonly zoom: number;
  /** The document point at the viewport's centre (pt). */
  readonly anchor: { readonly x: number; readonly y: number } | null;
  /** The editing scope: the entered group, null at the top level. */
  readonly scope: string | null;
  readonly selection: LocationSelection;
  /** The query that led here (a search), null otherwise. */
  readonly query: string | null;
  /** What was selected, in words ("Row 3, Column 2", "Final frame"); "" for none. */
  readonly label: string;
}

/** One place: the camera, and the location when the door could tell. */
export interface NavigationEntry {
  readonly camera: Camera;
  readonly location: Location | null;
}

/** What an explicit navigation says about where it goes. */
export interface Arrival {
  readonly strategy?: ZoomStrategy;
  /** The pages it shows (a spread's), when it knows them. */
  readonly pageIds?: readonly string[];
  /** The query that led there (a search hit). */
  readonly query?: string | null;
}

/** The places Back and Forward hold, nearest first. */
export interface NavigationTrail {
  readonly back: readonly NavigationEntry[];
  readonly forward: readonly NavigationEntry[];
}

/** The editor's side of the trail: where the camera is, what a place is,
 *  and how to go back to one. */
export interface LocationDoor {
  /** The camera now (where it is heading, while a jump runs). */
  camera(): Camera;
  /** The location of `camera`, as the editor is now; `arrival` is what the
   *  navigation that reached it said, when it is still that view. */
  capture(camera: Camera, arrival: Arrival | null): Location | null;
  /** Go to `entry`: its camera and its selection (or the nearest surviving
   *  place, with a notice). */
  restore(entry: NavigationEntry): void;
}

export interface NavigationHistory {
  /** An explicit navigation from `from` (to `to`, when known): `from`
   *  becomes the place Back returns to. Nothing is recorded when the
   *  navigation does not move the view. `arrival` says how `to` is
   *  viewed (a fit, the pages it shows, a query). */
  record(from: Camera, to?: Camera, arrival?: Arrival): void;
  /** The place to go back to from `current` (which Forward then keeps),
   *  or null when there is none. */
  back(current: Camera): Camera | null;
  /** The place to go forward to from `current`, or null. */
  forward(current: Camera): Camera | null;
  /** Move `steps` places (negative: back) from `current`, keeping every
   *  place passed for the other direction; the place arrived at, or null
   *  when there are not that many. Restores nothing. */
  step(steps: number, current: Camera): NavigationEntry | null;
  /** Through the attached door: move `steps` places from where the camera
   *  is and restore the place arrived at. Null when there is no door or no
   *  such place. */
  travel(steps: number): NavigationEntry | null;
  /** Attach the editor's location door (one at a time); returns the
   *  detach. */
  attach(door: LocationDoor): () => void;
  /** Whether a door is attached. */
  attached(): boolean;
  /** The location of the view now, through the door (null without one). */
  here(): Location | null;
  /** Forget every place (a document change). */
  clear(): void;
  /** The document whose places these are: a document that takes another's
   *  place starts with none; the same one keeps its own, however often it
   *  comes back on screen. */
  belongTo(docId: string | null): void;
  /** The counts, the same object until they change (for
   *  `useSyncExternalStore`). */
  state(): NavigationHistoryState;
  /** The places, nearest first, the same object until they change. */
  trail(): NavigationTrail;
  subscribe(listener: () => void): () => void;
}

/** Two cameras that show the same view: the same zoom to a part in ten
 *  thousand, the same place to half a screen pixel, the same turn. */
export function sameView(a: Camera, b: Camera): boolean {
  return (
    Math.abs(a.scale - b.scale) <= Math.abs(a.scale) * 1e-4 &&
    Math.abs(a.tx - b.tx) <= 0.5 &&
    Math.abs(a.ty - b.ty) <= 0.5 &&
    Math.abs((a.rotation ?? 0) - (b.rotation ?? 0)) <= 1e-6
  );
}

const copy = (c: Camera): Camera => ({
  scale: c.scale,
  tx: c.tx,
  ty: c.ty,
  rotation: c.rotation ?? 0,
});

/** What a place's location said about how it was arrived at. */
function arrivalOf(location: Location | null): Arrival | null {
  if (!location) return null;
  return {
    strategy: location.zoomStrategy,
    pageIds: location.pageIds,
    query: location.query,
  };
}

export function createNavigationHistory(
  limit = NAVIGATION_HISTORY_LIMIT,
): NavigationHistory {
  const backStack: NavigationEntry[] = [];
  const forwardStack: NavigationEntry[] = [];
  const listeners = new Set<() => void>();
  let snapshot: NavigationHistoryState = { back: 0, forward: 0 };
  let trailSnapshot: NavigationTrail = { back: [], forward: [] };
  let door: LocationDoor | null = null;
  // The view the last navigation (or Back / Forward) arrived at, and what
  // it said about it: a place captured while it is still that view keeps
  // its zoom strategy and its query.
  let arrived: { camera: Camera; arrival: Arrival } | null = null;

  const arrivalFor = (camera: Camera): Arrival | null =>
    arrived && sameView(arrived.camera, camera) ? arrived.arrival : null;

  const capture = (camera: Camera): NavigationEntry => {
    let location: Location | null = null;
    if (door) {
      try {
        location = door.capture(camera, arrivalFor(camera));
      } catch {
        location = null;
      }
    }
    return { camera: copy(camera), location };
  };

  const changed = () => {
    trailSnapshot = {
      back: [...backStack].reverse(),
      forward: [...forwardStack].reverse(),
    };
    if (
      snapshot.back !== backStack.length ||
      snapshot.forward !== forwardStack.length
    )
      snapshot = { back: backStack.length, forward: forwardStack.length };
    for (const l of [...listeners]) l();
  };

  /** One place from `from` onto `to`, skipping places that are where the
   *  user already is (a navigation whose target was the view it started
   *  from, recorded before the target was known). */
  const move = (
    from: NavigationEntry[],
    to: NavigationEntry[],
    current: Camera,
  ): NavigationEntry | null => {
    while (from.length > 0) {
      const entry = from.pop()!;
      if (sameView(entry.camera, current)) continue;
      to.push(capture(current));
      return entry;
    }
    return null;
  };

  const step = (steps: number, current: Camera): NavigationEntry | null => {
    if (steps === 0) return null;
    const backward = steps < 0;
    const from = backward ? backStack : forwardStack;
    const to = backward ? forwardStack : backStack;
    let at = current;
    let entry: NavigationEntry | null = null;
    const before = from.length;
    for (let i = 0; i < Math.abs(steps); i++) {
      const next = move(from, to, at);
      if (!next) break;
      entry = next;
      at = next.camera;
    }
    if (entry) {
      arrived = {
        camera: entry.camera,
        arrival: arrivalOf(entry.location) ?? {},
      };
    }
    // Places skipped on the way (already where the user was) are gone too.
    if (from.length !== before) changed();
    return entry;
  };

  let owner: string | null = null;
  const clear = () => {
    arrived = null;
    if (backStack.length === 0 && forwardStack.length === 0) return;
    backStack.length = 0;
    forwardStack.length = 0;
    changed();
  };
  return {
    record(from, to, arrival) {
      if (to && sameView(from, to)) return;
      const left = capture(from);
      const top = backStack[backStack.length - 1];
      if (!top || !sameView(top.camera, from)) {
        backStack.push(left);
        if (backStack.length > limit) backStack.shift();
      } else if (left.location) {
        // The same place again: what is selected there now is what Back
        // returns to.
        backStack[backStack.length - 1] = left;
      }
      forwardStack.length = 0;
      arrived = to ? { camera: copy(to), arrival: arrival ?? {} } : null;
      changed();
    },
    back: (current) => step(-1, current)?.camera ?? null,
    forward: (current) => step(1, current)?.camera ?? null,
    step,
    travel(steps) {
      const d = door;
      if (!d) return null;
      const entry = step(steps, d.camera());
      if (entry) d.restore(entry);
      return entry;
    },
    attach(next) {
      door = next;
      return () => {
        if (door === next) door = null;
      };
    },
    attached: () => door !== null,
    here() {
      if (!door) return null;
      return capture(door.camera()).location;
    },
    clear,
    belongTo(docId) {
      if (docId === owner) return;
      owner = docId;
      clear();
    },
    state: () => snapshot,
    trail: () => trailSnapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
