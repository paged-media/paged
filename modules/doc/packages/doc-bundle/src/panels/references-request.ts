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

// Direct Layout 26.03 — what the References panel was last asked to show.
// A command that opens the panel names the reference type it wants; the
// panel opens on that type's tab with focus in its first field. A note
// request also pins the insertion point: browsing the document's other
// notes moves the caret, the pinned point stays, and Insert puts the
// marker there. (The host's `openPanel(id, { target })` does not reach a
// panel's props, so the request travels through this module-side store.)

/** A caret range in a story (content offsets). */
export interface TextPoint {
  storyId: string;
  start: number;
  end: number;
}

/** The reference types a command can ask the panel for. */
export type ReferenceRequestType =
  | "bookmark"
  | "crossReference"
  | "field"
  | "indexEntry"
  | "notes"
  | "footnote"
  | "endnote"
  | "pageSetup";

/** The panel's tabs. */
export type ReferencesTab = "notes" | "links" | "fields" | "setup";

export function tabOf(type: ReferenceRequestType): ReferencesTab {
  switch (type) {
    case "bookmark":
    case "crossReference":
      return "links";
    case "field":
    case "indexEntry":
      return "fields";
    case "pageSetup":
      return "setup";
    default:
      return "notes";
  }
}

/** The section a request focuses (its first field). */
export function sectionOf(type: ReferenceRequestType): string {
  return type === "footnote" || type === "endnote" ? "notes" : type;
}

export interface ReferencesRequestState {
  type: ReferenceRequestType;
  /** The insertion point a note goes to; null until pinned. */
  pin: TextPoint | null;
  /** Counts the requests (a newer one wins over the user's own tab). */
  seq: number;
}

export interface ReferencesRequest {
  get(): ReferencesRequestState;
  /** Ask for a reference type (a note request pins `pin`). */
  request(type: ReferenceRequestType, pin?: TextPoint | null): void;
  setPin(pin: TextPoint | null): void;
  subscribe(listener: () => void): () => void;
}

export function createReferencesRequest(): ReferencesRequest {
  let state: ReferencesRequestState = { type: "notes", pin: null, seq: 0 };
  const listeners = new Set<() => void>();
  const set = (next: ReferencesRequestState) => {
    state = next;
    for (const l of [...listeners]) l();
  };
  return {
    get: () => state,
    request(type, pin) {
      set({
        type,
        pin: pin === undefined ? state.pin : pin,
        seq: state.seq + 1,
      });
    },
    setPin(pin) {
      set({ ...state, pin });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
