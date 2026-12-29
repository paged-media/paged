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

// Editor ADR 303 — Find & Replace, the state and the actions: one store
// per open document over the editor's one query (the dialog, the results
// panel and the commands share it), and the actions over the engine — `RequestFindText` for the hits,
// `findReplace` for Replace All (one undo step, engine ADR 1021), and one
// batch (`deleteRange` + `insertText`, + `applyStyle`) for Replace on the
// hit the selection stands on, so it is that hit and not the document's
// first that changes, still in one undo step.

import type {
  CanvasClient,
  ContentSelection,
  FindHit,
  Mutation,
  WorkerToMain,
} from "@paged-media/client";
import {
  createValueStore,
  documentScoped,
  scoped,
  type EditorScope,
  type ValueStore,
} from "@paged-media/shell";

import {
  anchoredIndex,
  byteLength,
  DEFAULT_FIND_OPTIONS,
  findSpecOf,
  isEligible,
  isHit,
  nextHitIndex,
  replaceEligibleOps,
  replaceOps,
  replacementFor,
  type CaretRange,
  type FindOptions,
  type SkipReason,
} from "./find-model";
import { t } from "@paged-media/strings";
import { STEP } from "../commands/step-names";

/** The last action's outcome, for the dialog's status line. */
export type FindStatus =
  | { kind: "found"; index: number; count: number }
  | { kind: "notFound" }
  | { kind: "replaced"; count: number }
  /** Replace on a match a change passes by (the brief's 17.06): its frame
   *  or layer is locked or hidden, it is on a parent page, or overset. */
  | { kind: "skipped"; reason: SkipReason }
  | { kind: "error"; message: string }
  /** The scope has nothing to search: no caret for This story, no kept
   *  range for Selection. Never a silent search of the publication. */
  | { kind: "noScope"; scope: "story" | "selection" };

export interface FindState {
  options: FindOptions;
  /** The last search's hits, in document story order. */
  hits: FindHit[];
  /** The hit last gone to, `-1` for none. */
  current: number;
  /** The match last gone to, kept through edits and an undo: after the
   *  hits are read again it is the current one when the selection is not
   *  on a hit (the brief's 17.06). */
  anchor: (CaretRange & { paragraph: number; text: string }) | null;
  /** The Replace all review is asked for (the results panel's Review
   *  all); the dialog opens in its review step and clears it. */
  reviewAsked: boolean;
  /** The search text the hits answer (null: not searched yet). */
  searchedFor: string | null;
  status: FindStatus | null;
  /** The Find & Replace dialog is open. */
  dialog: boolean;
  /** The Go To dialog is open. */
  goTo: boolean;
  /** Bumped to move focus into the results panel's search field. */
  focusSearch: number;
}

export const INITIAL_FIND_STATE: FindState = {
  options: DEFAULT_FIND_OPTIONS,
  hits: [],
  current: -1,
  anchor: null,
  reviewAsked: false,
  searchedFor: null,
  status: null,
  dialog: false,
  goTo: false,
  focusSearch: 0,
};

/** What the editor searches for, and which of its dialogs is open. */
type FindQuery = Pick<
  FindState,
  "options" | "dialog" | "goTo" | "focusSearch" | "reviewAsked"
>;
/** What the search found in one document. */
type FindAnswer = Omit<FindState, keyof FindQuery>;

const queryOf = (s: FindState): FindQuery => ({
  options: s.options,
  dialog: s.dialog,
  goTo: s.goTo,
  focusSearch: s.focusSearch,
  reviewAsked: s.reviewAsked,
});

const answerOf = (s: FindState): FindAnswer => ({
  hits: s.hits,
  current: s.current,
  anchor: s.anchor,
  searchedFor: s.searchedFor,
  status: s.status,
});

const same = <T extends object>(a: T, b: T): boolean =>
  (Object.keys(a) as (keyof T)[]).every((k) => Object.is(a[k], b[k]));

const FIND_QUERY = scoped("findQuery", () =>
  createValueStore<FindQuery>(queryOf(INITIAL_FIND_STATE)),
);

/** A document's find store (editor ADR 1250, row 45): the query and the
 *  dialogs are the editor's, the hits are the document's. */
export const FIND_STATE = documentScoped(
  "findReplace",
  (scope): ValueStore<FindState> => {
    const query = scope.get(FIND_QUERY);
    const answer = createValueStore<FindAnswer>(answerOf(INITIAL_FIND_STATE));
    let state: FindState = { ...query.get(), ...answer.get() };
    let writing = false;
    const listeners = new Set<() => void>();
    const changed = () => {
      if (writing) return;
      state = { ...query.get(), ...answer.get() };
      for (const l of [...listeners]) l();
    };
    query.subscribe(changed);
    answer.subscribe(changed);
    return {
      get: () => state,
      set(next) {
        if (Object.is(next, state)) return;
        // One change for the listeners, whichever halves it touches.
        writing = true;
        const q = queryOf(next);
        const a = answerOf(next);
        if (!same(q, query.get())) query.set(q);
        if (!same(a, answer.get())) answer.set(a);
        writing = false;
        changed();
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
  },
);

export function findStoreOf(scope: EditorScope): ValueStore<FindState> {
  return scope.get(FIND_STATE);
}

/** Merge `patch` into the store. */
export function patchFind(
  store: ValueStore<FindState>,
  patch: Partial<FindState>,
): void {
  store.set({ ...store.get(), ...patch });
}

/** Set some options; the hits no longer answer them. */
export function setFindOptions(
  store: ValueStore<FindState>,
  patch: Partial<FindOptions>,
): void {
  const s = store.get();
  store.set({
    ...s,
    options: { ...s.options, ...patch },
    status: null,
  });
}

/** What the actions need from the editor. */
export interface FindDeps {
  client: Pick<CanvasClient, "send" | "mutate">;
  /** The text selection (content offsets), null without a caret. */
  selection(): ContentSelection | null;
  /** Take the user to a range and select it; false when it is not laid
   *  out (overset). */
  reveal(range: CaretRange): Promise<boolean> | boolean;
}

/** Run the search the options describe; the hits land in the store. */
export async function runSearch(
  deps: FindDeps,
  store: ValueStore<FindState>,
): Promise<FindHit[]> {
  const { options } = store.get();
  if (!options.find) {
    patchFind(store, { hits: [], current: -1, searchedFor: null });
    return [];
  }
  const sel = deps.selection();
  const spec = findSpecOf(options, sel?.storyId ?? null);
  if (!spec) {
    patchFind(store, {
      hits: [],
      current: -1,
      searchedFor: options.find,
      status: {
        kind: "noScope",
        scope: options.scope === "story" ? "story" : "selection",
      },
    });
    return [];
  }
  const reply = (await deps.client.send({
    kind: "requestFindText",
    payload: { spec },
  })) as WorkerToMain;
  const payload =
    reply.kind === "foundText"
      ? (reply.payload as { hits: FindHit[]; error?: string | null })
      : { hits: [], error: `unexpected reply ${reply.kind}` };
  const hits = payload.hits ?? [];
  // A search for what the store still holds (the user did not type on).
  if (store.get().options.find !== options.find) return hits;
  const onSelection = hits.findIndex((h) => isHit(sel, h));
  patchFind(store, {
    hits,
    current:
      onSelection >= 0 ? onSelection : anchoredIndex(hits, store.get().anchor),
    searchedFor: options.find,
    status: payload.error
      ? { kind: "error", message: payload.error }
      : hits.length === 0
        ? { kind: "notFound" }
        : store.get().status,
  });
  return hits;
}

/** Go to hit `index` of the store's hits. */
export async function goToHit(
  deps: FindDeps,
  store: ValueStore<FindState>,
  index: number,
): Promise<boolean> {
  const { hits } = store.get();
  const hit = hits[index];
  if (!hit) return false;
  patchFind(store, {
    current: index,
    anchor: {
      storyId: hit.storyId,
      start: hit.start,
      end: hit.end,
      paragraph: hit.paragraph,
      text: hit.text,
    },
    status: { kind: "found", index, count: hits.length },
  });
  return Boolean(
    await deps.reveal({ storyId: hit.storyId, start: hit.start, end: hit.end }),
  );
}

/** Find Next (Find Previous with `backwards`) from the selection. */
export async function findNext(
  deps: FindDeps,
  store: ValueStore<FindState>,
  backwards = false,
): Promise<boolean> {
  const hits = await runSearch(deps, store);
  if (hits.length === 0) return false;
  return goToHit(deps, store, nextHitIndex(hits, deps.selection(), backwards));
}

function applied(reply: WorkerToMain): boolean {
  return reply.kind === "mutationApplied";
}

function failure(reply: WorkerToMain): string {
  const p = reply.payload as { error?: unknown } | undefined;
  return typeof p?.error === "string"
    ? p.error
    : JSON.stringify(p?.error ?? reply.kind);
}

/**
 * Replace: when the selection is a hit, replace that hit (one undo step)
 * and go to the next one; otherwise find the next hit first, as Word's
 * first press of Replace does.
 */
export async function replaceCurrent(
  deps: FindDeps,
  store: ValueStore<FindState>,
): Promise<boolean> {
  const hits = await runSearch(deps, store);
  const sel = deps.selection();
  const at = hits.findIndex((h) => isHit(sel, h));
  if (at < 0) {
    if (hits.length === 0) return false;
    return goToHit(deps, store, nextHitIndex(hits, sel));
  }
  const hit = hits[at]!;
  if (!isEligible(hit)) {
    patchFind(store, { status: { kind: "skipped", reason: hit.skip! } });
    return false;
  }
  const { options } = store.get();
  const text = replacementFor(options.replace, hit, options.mode);
  if (text === null) {
    patchFind(store, {
      status: { kind: "error", message: "^m cannot be replaced in" },
    });
    return false;
  }
  const ops = replaceOps(hit, text, options);
  const end = hit.start + byteLength(text);
  const reply = await deps.client.mutate(
    ops.length === 1
      ? ops[0]!
      : ({ op: "batch", args: { ops, label: t(STEP.replace) } } as Mutation),
  );
  if (!applied(reply)) {
    patchFind(store, { status: { kind: "error", message: failure(reply) } });
    return false;
  }
  // Stand on the replacement, then go on to the next hit after it.
  await deps.reveal({ storyId: hit.storyId, start: hit.start, end });
  patchFind(store, { status: { kind: "replaced", count: 1 } });
  const after = await runSearch(deps, store);
  if (after.length > 0) {
    const next = nextHitIndex(after, {
      storyId: hit.storyId,
      start: end,
      end,
    });
    await goToHit(deps, store, next);
    patchFind(store, { status: { kind: "replaced", count: 1 } });
  }
  return true;
}

/** Replace All, one undo step: the engine's one `findReplace` when it
 *  takes every hit; when a change passes some by (locked, hidden, parent,
 *  overset: the brief's 17.06), a batch of the eligible hits' replacements,
 *  so exactly the matches the review counted change. Resolves to how many
 *  were replaced. */
export async function replaceAll(
  deps: FindDeps,
  store: ValueStore<FindState>,
): Promise<number> {
  const hits = await runSearch(deps, store);
  if (hits.length === 0) return 0;
  const { options } = store.get();
  const sel = deps.selection();
  const spec = findSpecOf(options, sel?.storyId ?? null);
  if (!spec) return 0;
  const eligible = hits.filter(isEligible).length;
  let mutation: Mutation;
  if (eligible === hits.length) {
    mutation = {
      op: "findReplace",
      args: {
        spec,
        replace: options.replace,
        replaceAll: true,
        ...(options.replaceParagraphStyle
          ? { paragraphStyle: options.replaceParagraphStyle }
          : {}),
        ...(options.replaceCharacterStyle
          ? { characterStyle: options.replaceCharacterStyle }
          : {}),
      },
    } as Mutation;
  } else {
    const ops = replaceEligibleOps(hits, options);
    if (!ops) return 0;
    mutation =
      ops.length === 1
        ? ops[0]!
        : ({
            op: "batch",
            args: { ops, label: t(STEP.replaceAll) },
          } as Mutation);
  }
  const reply = await deps.client.mutate(mutation);
  if (!applied(reply)) {
    patchFind(store, { status: { kind: "error", message: failure(reply) } });
    return 0;
  }
  await runSearch(deps, store);
  patchFind(store, { status: { kind: "replaced", count: eligible } });
  return eligible;
}

/** Open the Replace all review (the Find dialog, in its review step). */
export function openReview(store: ValueStore<FindState>): void {
  const s = store.get();
  store.set({ ...s, dialog: true, reviewAsked: true });
}
