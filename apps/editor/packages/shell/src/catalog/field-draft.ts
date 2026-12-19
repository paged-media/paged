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

// One draft per property and target (Direct Layout §3, "Field semantics").
// The same property can be on screen in several views at once: the control
// bar, the inspector, a popover. Text typed into one of them is the draft of
// all of them: the others show it, focusing another takes it up (Enter
// there commits it), and Escape or Restore in any of them drops it, so
// every view shows the stored value again. A draft is never written: only
// a commit is, once.
//
// Each draft carries a coalesce key of its own, minted when it starts, for
// a view that previews it (a slider beside its number): every preview of
// one draft, and its commit, are one undo step (engine ADR 1304). It also
// keeps the saved value it began from, as the view that typed it showed
// it, so a surface around the field (a locked panel, Direct Layout 07.03)
// can show the saved value beside the pending one.

import { useSyncExternalStore } from "react";

import {
  documentScoped,
  useScoped,
  type EditorScope,
} from "../state/editor-scope";

export interface FieldDraft {
  /** The property and target it belongs to (`fieldDraftKey`). */
  readonly key: string;
  /** What was typed. */
  readonly text: string;
  /** The view that typed it (`bar`, `panel`, `inline`, a popover's id). */
  readonly view: string;
  /** The coalesce key of this draft's previews and commit. */
  readonly coalesceKey: string;
  /** The saved value's text when the draft began, when the view said. */
  readonly saved: string | null;
}

export interface FieldDraftStore {
  get(key: string): FieldDraft | null;
  /** Start or continue the draft of `key` (its coalesce key, and the
   *  saved value it began from, stay). */
  set(key: string, text: string, view: string, saved?: string): FieldDraft;
  /** Drop the draft of `key`: committed, restored, or Escape. */
  clear(key: string): void;
  subscribe(listener: () => void): () => void;
}

/** The draft key of a property over a target set: the same property of
 *  the same objects, in whatever order a view lists them. */
export function fieldDraftKey(
  path: string,
  addresses: readonly string[],
): string {
  return `${path}@${[...addresses].sort().join(",")}`;
}

export function createFieldDraftStore(): FieldDraftStore {
  const drafts = new Map<string, FieldDraft>();
  const listeners = new Set<() => void>();
  let minted = 0;
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  return {
    get: (key) => drafts.get(key) ?? null,
    set(key, text, view, saved) {
      const was = drafts.get(key);
      if (was && was.text === text && was.view === view) return was;
      const draft: FieldDraft = {
        key,
        text,
        view,
        coalesceKey: was?.coalesceKey ?? `draft:${key}:${(minted += 1)}`,
        saved: was ? was.saved : (saved ?? null),
      };
      drafts.set(key, draft);
      emit();
      return draft;
    },
    clear(key) {
      if (drafts.delete(key)) emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const FIELD_DRAFTS = documentScoped("fieldDrafts", () =>
  createFieldDraftStore(),
);

/** `scope`'s drafts (for a command or a test). */
export function fieldDraftsOf(scope: EditorScope): FieldDraftStore {
  return scope.get(FIELD_DRAFTS);
}

/** The draft of `key` in this editor, and the door to change it; `key`
 *  null (no target) has none. */
export function useFieldDraft(
  key: string | null,
  view: string,
): {
  draft: FieldDraft | null;
  setText: (text: string | null, saved?: string) => void;
} {
  const store = useScoped(FIELD_DRAFTS);
  const draft = useSyncExternalStore(
    store.subscribe,
    () => (key === null ? null : store.get(key)),
    () => null,
  );
  return {
    draft,
    setText: (text, saved) => {
      if (key === null) return;
      if (text === null) store.clear(key);
      else store.set(key, text, view, saved);
    },
  };
}
