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

// Unsaved drafts, kept per frame for the life of the panel.
//
// The source editor remounts whenever the selected frame changes or an undo
// reverts the source under it; the draft it held used to vanish with it.
// The panel keeps every DIRTY draft here, keyed by the frame's source key,
// and a remounted editor starts from it (still shown as unsaved). In memory
// only: a draft is not the document — "Save to document" is.
//
// Each draft keeps the saved source it was begun from (its base): the
// frame can change under a draft (the Properties panel writes its overflow
// or a CSS variable), and a save reconciles the draft against what the
// frame holds then (draft-reconcile.ts, Direct Layout 27.02).
//
// A draft is its document's too: two copies of one template share their
// frame ids, so the key names both (`draftKeyFor`).

import {
  sourceKeyFor,
  type FrameTarget,
  type WebFrameSource,
} from "../../../web-model/src";

import { documentOf, hostHere } from "../open-document";

/** The key a frame's draft and its history are kept under: the frame's, in
 *  the document on screen (or the one `host` is kept on). */
export function draftKeyFor(
  host: Parameters<typeof hostHere>[0],
  frame: FrameTarget,
): string {
  const document = documentOf(hostHere(host));
  const key = sourceKeyFor(frame);
  return document === null ? key : `${document}/${key}`;
}

export interface DraftStore {
  /** The kept unsaved draft for a frame (`draftKeyFor`), if any. */
  get(key: string): WebFrameSource | undefined;
  /** The saved source the frame's draft was begun from, if it has one. */
  base(key: string): WebFrameSource | undefined;
  /** Record the editor's current draft: kept while it differs from the
   *  persisted source, dropped once it equals it (saved, or edited back).
   *  The persisted source a draft first differs from is its base. */
  track(key: string, draft: WebFrameSource, persisted: WebFrameSource): void;
  /** Called when a frame's draft is kept, changed or dropped. */
  subscribe(listener: (key: string) => void): () => void;
}

function same(a: WebFrameSource, b: WebFrameSource): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function createDraftStore(): DraftStore {
  const drafts = new Map<
    string,
    { draft: WebFrameSource; base: WebFrameSource }
  >();
  const listeners = new Set<(key: string) => void>();
  const changed = (key: string) => {
    for (const l of [...listeners]) l(key);
  };
  return {
    get: (key) => drafts.get(key)?.draft,
    base: (key) => drafts.get(key)?.base,
    track(key, draft, persisted) {
      const kept = drafts.get(key);
      if (same(draft, persisted)) {
        if (!kept) return;
        drafts.delete(key);
      } else {
        if (kept && same(kept.draft, draft)) return;
        drafts.set(key, { draft, base: kept?.base ?? persisted });
      }
      changed(key);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// ------------------------------------------------------------- history

/** Edits closer together than this (ms) are one undo step — typing a
 *  word is one step, not one per keystroke. */
export const COALESCE_MS = 1000;

/** Per-frame draft history: the states the draft went through, the
 *  current position, and when the top state was recorded. */
interface History {
  states: WebFrameSource[];
  at: number;
  lastAt: number;
}

/** The panel's drafts plus their undo history, shared by the panel and the
 *  web frame's edit context: while the context is active the host routes
 *  Cmd+Z / Shift+Cmd+Z to the context (ADR 012), which steps the history
 *  of the frame it was entered on; the panel shows the stepped draft. */
export interface DraftSession {
  drafts: DraftStore;
  /** Record the draft's current state (an edit, or the state on mount). */
  record(key: string, draft: WebFrameSource): void;
  canUndo(key: string): boolean;
  canRedo(key: string): boolean;
  /** Step back / forward; the panel is told through `onApply`. */
  undo(key: string): boolean;
  redo(key: string): boolean;
  /** The panel showing `key` follows stepped states. */
  onApply(listener: (key: string, draft: WebFrameSource) => void): () => void;
}

export function createDraftSession(
  opts: { now?: () => number } = {},
): DraftSession {
  const now = opts.now ?? (() => Date.now());
  const histories = new Map<string, History>();
  const listeners = new Set<(key: string, draft: WebFrameSource) => void>();
  const step = (key: string, by: -1 | 1): boolean => {
    const h = histories.get(key);
    if (!h) return false;
    const to = h.at + by;
    if (to < 0 || to >= h.states.length) return false;
    h.at = to;
    h.lastAt = -Infinity; // the next edit starts a new step
    for (const l of listeners) l(key, h.states[to]);
    return true;
  };
  return {
    drafts: createDraftStore(),
    record(key, draft) {
      const t = now();
      const h = histories.get(key);
      if (!h) {
        histories.set(key, { states: [draft], at: 0, lastAt: -Infinity });
        return;
      }
      if (same(h.states[h.at], draft)) return;
      h.states.length = h.at + 1; // a new edit drops the redo branch
      if (h.at > 0 && t - h.lastAt < COALESCE_MS) h.states[h.at] = draft;
      else {
        h.states.push(draft);
        h.at += 1;
      }
      h.lastAt = t;
    },
    canUndo: (key) => (histories.get(key)?.at ?? 0) > 0,
    canRedo: (key) => {
      const h = histories.get(key);
      return !!h && h.at < h.states.length - 1;
    },
    undo: (key) => step(key, -1),
    redo: (key) => step(key, 1),
    onApply(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
