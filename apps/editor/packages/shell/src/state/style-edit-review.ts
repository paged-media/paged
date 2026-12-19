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

// "Edit style…" as a review (the brief's 16.05 and 16.06; chapter 02, task
// 1, steps 5 and 6): a change of a SHARED definition is drafted, never
// written, until the user updates the style.
//
//   · The draft is the style's changed properties. Its impact is the one
//     style impact model's (state/style-impact.ts): uses and overriding
//     uses apart, affected pages from a dry run of the composition,
//     "Checking affected pages…", cancellable and revision-checked. The
//     engine lays one change out at a time, so the impact answers for the
//     change made last (`impactPath`), and the surface says which.
//   · Reviewing a page moves the view there; the view the review was
//     opened from (document, page, zoom, the selected words, the dock's
//     tabs and scroll, the field being edited) is captured once, by the
//     host, and restored when the review closes: Cancel and Update both
//     return the user to where they started.
//   · Cancel writes nothing: the dry runs ran on copies of the document.
//   · Update style writes the whole draft as ONE batch of `set`s on the
//     style's address: one atomic change, one undo step that restores the
//     previous definition and the layout that depends on it.

import { useSyncExternalStore } from "react";

import type { ShellObjectOp } from "../catalog/object-model-types";
import {
  createValueStore,
  documentScoped,
  useScoped,
  type EditorScope,
} from "./editor-scope";
import {
  createStyleImpactCheck,
  type StyleChangeDraft,
  type StyleImpactCheck,
  type StyleImpactClient,
  type StyleImpactState,
} from "./style-impact";
import type { TargetIdentity } from "./target-identity";

/** What the review needs of the editor around it. */
export interface StyleReviewHost<View = unknown> {
  /** The view to return to: the page, the zoom, the selected words, the
   *  dock's tabs and scroll, the field being edited. */
  capture(): View;
  /** Return to a captured view. */
  restore(view: View): void | Promise<void>;
  /** Show a page of the review (0-based). */
  showPage(pageIndex: number): void | Promise<void>;
  /** Write `ops` as one batch, one undo step. */
  apply(
    ops: readonly ShellObjectOp[],
    label: string,
  ): Promise<{ applied: boolean; reason?: string | null }>;
}

export type StyleEditReviewState =
  | {
      readonly status: "open";
      /** The style's ADR 131 address (`style:paragraph/<id>`). */
      readonly style: string;
      /** The drafted changes, in the order they were first made. */
      readonly draft: readonly StyleChangeDraft[];
      /** The property the impact answers for (the change made last). */
      readonly impactPath: string | null;
      readonly impact: StyleImpactState;
      /** The page under review (0-based), or null at the origin. */
      readonly reviewing: number | null;
      /** Why the last Update was refused (the review stays open). */
      readonly refused: string | null;
    }
  | {
      readonly status: "closed";
      readonly outcome: "cancelled" | "updated";
    };

export interface StyleEditReview {
  get(): StyleEditReviewState;
  subscribe(listener: () => void): () => void;
  /** Draft a change of `path` (a second change of it replaces the first)
   *  and check what it moves. */
  change(path: string, value: unknown): Promise<StyleImpactState>;
  /** Go to a page of the review. */
  reviewPage(pageIndex: number): Promise<void>;
  /** Stop checking the affected pages (the draft stays). */
  stopCheck(): void;
  /** Close without writing; the view returns to the origin. */
  cancel(): Promise<void>;
  /** Write the draft as one batch and close (the view returns to the
   *  origin). False when the engine refused it: the review stays open
   *  with the reason. */
  update(label: string): Promise<boolean>;
}

export interface StyleEditReviewOptions {
  /** The style's address. */
  readonly style: string;
  /** A first change, drafted when the review opens. */
  readonly change?: StyleChangeDraft | null;
  /** What the review was opened from (target identity): its impact holds
   *  only while it is still the current target. */
  readonly target?: TargetIdentity | null;
  readonly currentTarget?: () => TargetIdentity | null;
}

/** Open a review of `options.style`: the origin is captured now. */
export function openStyleEditReview<View>(
  client: StyleImpactClient,
  host: StyleReviewHost<View>,
  options: StyleEditReviewOptions,
): StyleEditReview {
  const origin = host.capture();
  const impact: StyleImpactCheck = createStyleImpactCheck(client, {
    target: options.target ?? null,
    ...(options.currentTarget ? { currentTarget: options.currentTarget } : {}),
  });
  const listeners = new Set<() => void>();
  let state: StyleEditReviewState = {
    status: "open",
    style: options.style,
    draft: [],
    impactPath: null,
    impact: impact.get(),
    reviewing: null,
    refused: null,
  };
  const set = (next: StyleEditReviewState) => {
    state = next;
    for (const l of [...listeners]) l();
  };
  const open = () => (state.status === "open" ? state : null);
  const offImpact = impact.subscribe(() => {
    const now = open();
    if (now) set({ ...now, impact: impact.get() });
  });

  const close = async (outcome: "cancelled" | "updated") => {
    impact.cancel();
    offImpact();
    set({ status: "closed", outcome });
    await host.restore(origin);
  };

  const review: StyleEditReview = {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    change(path, value) {
      const now = open();
      if (!now) return Promise.resolve(impact.get());
      const draft = now.draft.some((c) => c.path === path)
        ? now.draft.map((c) => (c.path === path ? { path, value } : c))
        : [...now.draft, { path, value }];
      set({ ...now, draft, impactPath: path, refused: null });
      return impact.check({ style: now.style, change: { path, value } });
    },
    async reviewPage(pageIndex) {
      const now = open();
      if (!now) return;
      set({ ...now, reviewing: pageIndex });
      await host.showPage(pageIndex);
    },
    stopCheck: () => impact.cancel(),
    cancel: () => (open() ? close("cancelled") : Promise.resolve()),
    async update(label) {
      const now = open();
      if (!now) return false;
      if (now.draft.length === 0) {
        await close("cancelled");
        return true;
      }
      const ops: ShellObjectOp[] = now.draft.map((c) => ({
        op: "set",
        address: now.style,
        path: c.path,
        value: c.value,
      }));
      const result = await host.apply(ops, label);
      if (!result.applied) {
        const still = open();
        if (still) set({ ...still, refused: result.reason ?? "" });
        return false;
      }
      await close("updated");
      return true;
    },
  };
  if (options.change)
    void review.change(options.change.path, options.change.value);
  else void impact.check({ style: options.style, change: null });
  return review;
}

// The editor's open review: the Styles panel's review and the bar's shared
// style preview (09.20) show the same one.
const ACTIVE = documentScoped("styleEditReview", () =>
  createValueStore<StyleEditReview | null>(null),
);

/** Make `review` the editor's open review (null: none). A review that
 *  closes stops being the open one. */
export function setActiveStyleReview(
  scope: EditorScope,
  review: StyleEditReview | null,
): void {
  const store = scope.get(ACTIVE);
  store.set(review);
  if (!review) return;
  const off = review.subscribe(() => {
    if (review.get().status !== "closed") return;
    off();
    if (store.get() === review) store.set(null);
  });
}

/** The editor's open review and its state (null: none). */
export function useActiveStyleReview(): {
  review: StyleEditReview;
  state: StyleEditReviewState;
} | null {
  const store = useScoped(ACTIVE);
  const review = useSyncExternalStore(store.subscribe, store.get, store.get);
  const state = useSyncExternalStore(
    review ? review.subscribe : noSubscribe,
    review ? review.get : noState,
    review ? review.get : noState,
  );
  return review && state ? { review, state } : null;
}

const noSubscribe = () => () => {};
const noState = () => null;
