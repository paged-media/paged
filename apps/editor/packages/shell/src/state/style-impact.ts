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

// What a style reaches, and what a change of it would move (the brief's
// 16.05, 16.06, 09.20 and 13.15; chapter 02, task 1, step 5). One model
// for every surface that edits a SHARED definition — the "Edit style…"
// review, the shared style preview on the bar, the "Apply style changes?"
// prompt — over the engine's `RequestStyleImpact` (engine ADR 1389, §6):
//
//   · USES and OVERRIDING USES are counted apart: a use whose own value (a
//     local one, a nearer style) wins for the changed property keeps it, so
//     "12 uses · 1 keeps its own leading" is two numbers, never one.
//   · AFFECTED PAGES come from composition: with a change, the engine lays
//     a copy of the document out with it and answers the pages that come
//     out different and the page-count delta (a thread can carry the
//     change to pages with no use on them). That takes a build, so the
//     check is asynchronous: "Checking affected pages…", cancellable.
//   · A LATE ANSWER never applies to what happens to be current when it
//     arrives. Each answer is checked against the document revision it was
//     made for (`describesNow`) and against the target the check was
//     opened for (target identity, `requestFor`); a newer check of the same
//     review supersedes an older one, and a cancelled one drops its answer.
//
// The model holds data only; words are the surface's.

import type { CanvasClient, StyleImpactReport } from "@paged-media/client";

import {
  requestFor,
  type TargetIdentity,
  type TargetRequest,
} from "./target-identity";

/** The open document and its revision, as the engine says them. */
export interface DocumentRevision {
  readonly docId: string;
  readonly revision: number;
}

/** A proposed change of one property of the style's definition, as `set`
 *  takes it (`value: null` clears the style's own value). */
export interface StyleChangeDraft {
  readonly path: string;
  readonly value: unknown;
}

/** What to check: a style, by its ADR 131 address
 *  (`style:paragraph/<self id>`), and optionally a change of it. */
export interface StyleImpactRequest {
  readonly style: string;
  readonly change: StyleChangeDraft | null;
}

/** What a style reaches, and with a change, what the change moves. */
export interface StyleImpact {
  /** The style, named; null when the address names none. */
  readonly style: { readonly id: string; readonly name: string } | null;
  /** Paragraphs (runs, items) using the style or a style based on it. */
  readonly uses: number;
  /** Uses whose own value wins for the changed property: they keep it. */
  readonly overridingUses: number;
  /** The uses that follow the definition (`uses − overridingUses`). */
  readonly followingUses: number;
  /** The property the overrides were judged on (or `anyOverride`). */
  readonly overridingBasis: string;
  /** The styles based on this one (they inherit the change). */
  readonly basedOnIt: readonly string[];
  readonly stories: number;
  /** The pages the uses stand on (0-based, ascending). */
  readonly pages: readonly number[];
  /** Uses no page shows (overset). */
  readonly unplaced: number;
  /** With a change: the pages the dry run lays out differently (0-based
   *  indices after the change); null without a change. */
  readonly changedPages: readonly number[] | null;
  /** With a change: how many pages the document gains (or loses). */
  readonly pageCountDelta: number;
  /** Why the engine refused the change (it was not applied to the copy). */
  readonly refused: string | null;
  /** The document and revision the answer holds for. */
  readonly at: DocumentRevision;
}

/** The engine's answer as the model holds it. */
export function styleImpactOf(
  report: StyleImpactReport,
  request: StyleImpactRequest,
): StyleImpact {
  const uses = Math.max(0, report.uses);
  const overriding = Math.min(uses, Math.max(0, report.overridingUses));
  return {
    style: report.style
      ? { id: report.style.id, name: report.style.name }
      : null,
    uses,
    overridingUses: overriding,
    followingUses: uses - overriding,
    overridingBasis: report.overridingBasis,
    basedOnIt: report.basedOnIt.map((s) => s.name),
    stories: report.stories,
    pages: [...report.pages],
    unplaced: report.unplaced,
    changedPages: request.change ? [...report.changedPages] : null,
    pageCountDelta: request.change ? report.pageCountDelta : 0,
    refused: report.refused,
    at: { docId: report.docId, revision: report.revision },
  };
}

/** Where a check stands. */
export type StyleImpactState =
  /** Nothing asked, or the check was cancelled. */
  | { readonly status: "idle" }
  /** "Checking affected pages…": the engine is laying the change out.
   *  `previous` is the last answer of this review, kept to show greyed. */
  | {
      readonly status: "checking";
      readonly request: StyleImpactRequest;
      readonly previous: StyleImpact | null;
    }
  /** The answer, for the document as it is and the review's target. */
  | {
      readonly status: "ready";
      readonly request: StyleImpactRequest;
      readonly impact: StyleImpact;
    }
  /** The read failed (the engine's words). */
  | {
      readonly status: "failed";
      readonly request: StyleImpactRequest;
      readonly reason: string;
    }
  /** The document changed after the answer was asked for, or the review's
   *  target is no longer the current one: the answer was dropped. The
   *  surface offers "Review selection" (or names the removed target). */
  | {
      readonly status: "stale";
      readonly request: StyleImpactRequest;
      readonly previous: StyleImpact | null;
      readonly reason: "document-changed" | "target-changed";
    };

/** What the check needs of the engine client (a fake stands in for it in
 *  tests). */
export type StyleImpactClient = Pick<
  CanvasClient,
  "styleImpact" | "isCurrent" | "documentRevision"
>;

export interface StyleImpactCheckOptions {
  /** What the review is about (the selected words, the frame); its answers
   *  apply only while `currentTarget()` still names it. None: the style
   *  alone (the Styles panel's "Edit style…" with nothing selected). */
  readonly target?: TargetIdentity | null;
  readonly currentTarget?: () => TargetIdentity | null;
}

/** One review's impact check: one answer at a time, the newest. */
export interface StyleImpactCheck {
  get(): StyleImpactState;
  subscribe(listener: () => void): () => void;
  /** Ask for `request`'s impact. A pending check of this review is
   *  superseded: its answer is dropped. Resolves to the state the answer
   *  left (or the state as it was, when a newer check overtook it). */
  check(request: StyleImpactRequest): Promise<StyleImpactState>;
  /** Stop: a pending answer is dropped and the state returns to idle. */
  cancel(): void;
  /** The ready answer still holds: the same document, no change since, and
   *  the review's target is still the current one. */
  holds(): boolean;
}

/** How often a check re-asks when the engine answered for a revision the
 *  document has since left, or another surface's request superseded it at
 *  the client, before it reports "stale". */
const RE_ASKS = 2;

export function createStyleImpactCheck(
  client: StyleImpactClient,
  options: StyleImpactCheckOptions = {},
): StyleImpactCheck {
  let state: StyleImpactState = { status: "idle" };
  let latest = 0;
  let lastImpact: StyleImpact | null = null;
  const listeners = new Set<() => void>();
  const targetRequest: TargetRequest | null =
    options.target && options.currentTarget
      ? requestFor(options.target, options.currentTarget)
      : null;
  const targetApplies = () => !targetRequest || targetRequest.applies();

  const set = (next: StyleImpactState) => {
    state = next;
    if (next.status === "ready") lastImpact = next.impact;
    for (const l of [...listeners]) l();
  };

  const ask = async (
    token: number,
    request: StyleImpactRequest,
    attempt: number,
  ): Promise<StyleImpactState> => {
    let report: StyleImpactReport | null;
    try {
      report = await client.styleImpact({
        style: request.style,
        ...(request.change ? { change: request.change } : {}),
      });
    } catch (err) {
      if (token !== latest) return state;
      set({
        status: "failed",
        request,
        reason: err instanceof Error ? err.message : String(err),
      });
      return state;
    }
    // Cancelled, or a newer check of this review: not ours to apply.
    if (token !== latest) return state;
    if (!targetApplies()) {
      set({
        status: "stale",
        request,
        previous: lastImpact,
        reason: "target-changed",
      });
      return state;
    }
    // Another surface's newer request superseded this one at the client
    // (`null`), or the document moved on while the copy was laid out: the
    // answer is not about the document as it is. Ask again.
    const holds =
      report !== null &&
      describesNow(client.documentRevision, {
        docId: report.docId,
        revision: report.revision,
      });
    if (!holds) {
      if (attempt < RE_ASKS) return ask(token, request, attempt + 1);
      set({
        status: "stale",
        request,
        previous: lastImpact,
        reason: "document-changed",
      });
      return state;
    }
    set({ status: "ready", request, impact: styleImpactOf(report!, request) });
    return state;
  };

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    check(request) {
      const token = ++latest;
      set({ status: "checking", request, previous: lastImpact });
      return ask(token, request, 0);
    },
    cancel() {
      latest += 1;
      lastImpact = null;
      set({ status: "idle" });
    },
    holds() {
      return (
        state.status === "ready" &&
        describesNow(client.documentRevision, state.impact.at) &&
        targetApplies()
      );
    },
  };
}

/** The pages to name for a review: the changed pages when the change was
 *  laid out, else the pages the uses stand on (1-based, for display). */
export function reviewPages(impact: StyleImpact): number[] {
  const pages = impact.changedPages ?? impact.pages;
  return pages.map((p) => p + 1);
}

/** Whether an answer stamped `at` describes the open document now: the
 *  same document, at its revision or later (the engine's revision can be
 *  ahead of the client's: a rebuild whose reply carries no revision, such
 *  as a font registration). */
export function describesNow(
  now: DocumentRevision | null,
  at: DocumentRevision | null | undefined,
): boolean {
  return !!now && !!at && at.docId === now.docId && at.revision >= now.revision;
}
