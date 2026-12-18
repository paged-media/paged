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

// The Review workspace's bar (Direct Layout 09.62): comments as a focused
// review task inside the layout. The threads the scope and the filter keep,
// the one in focus ("2 of 4") and the arrows between them, Show pin (the
// page its pin stands on, the selection kept), Reply (the Comments panel on
// that thread) and Resolve, then Return to the Design workspace. Approval
// actions are not offered: the editor has no store for a decision. The
// thread in focus is the editor's one (`focusThread`): the pins and the
// Comments panel show the same one.

import type { CommentSummary, PageSummary } from "@paged-media/client";
import {
  createValueStore,
  focusThread,
  getFocusedThread,
  scoped,
  subscribeFocusedThread,
  useCanvasClient,
  useCockpitActions,
  useCollection,
  useCurrentPage,
  useDocument,
  useEditorScope,
  usePageNavigation,
  useScoped,
  useWorkflowMode,
} from "@paged-media/shell";
import { modeContext } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";
import { useSyncExternalStore } from "react";

import {
  filterThreads,
  groupThreads,
  resolveMutation,
  type Thread,
  type ThreadFilter,
} from "../../panels/review/comments-model";
import { BarButton, BarChoice, BarReadout } from "../contexts/kit";
import { barContribution, type BarContribution } from "../contexts/types";
import { MODE_BAR as M } from "./messages";

const REVIEW = modeContext("review");
const COMMENTS_PANEL = "paged.comments";

/** Where the bar looks for threads: the spread in view, or everywhere. */
export type ReviewScope = "spread" | "document";

interface ReviewBarState {
  scope: ReviewScope;
  filter: ThreadFilter;
}

/** The bar's scope and filter, per editor, for the editor's life. */
const REVIEW_BAR = scoped("reviewBar", () =>
  createValueStore<ReviewBarState>({ scope: "spread", filter: "open" }),
);

function useReviewBar(): [ReviewBarState, (next: ReviewBarState) => void] {
  const store = useScoped(REVIEW_BAR);
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return [state, store.set];
}

/** The threads a scope keeps: on the spread, those whose pin stands on one
 *  of its pages (a thread on text has no page of its own and is counted in
 *  the document's scope only). */
export function scopedThreads(
  threads: readonly Thread[],
  scope: ReviewScope,
  spreadOf: (page: string) => string | undefined,
  activeSpread: string | undefined,
): Thread[] {
  if (scope === "document") return [...threads];
  if (activeSpread === undefined) return [];
  return threads.filter(
    (t) => t.root.page !== undefined && spreadOf(t.root.page) === activeSpread,
  );
}

/** The thread that takes the focus when `gone` leaves the list: the next
 *  one, else the one before, else none. */
export function nextFocus(
  list: readonly Thread[],
  gone: string,
): string | null {
  const i = list.findIndex((t) => t.id === gone);
  if (i < 0) return null;
  return list[i + 1]?.id ?? list[i - 1]?.id ?? null;
}

/** What the bar reads: the threads shown, the one in focus and where. */
function useReviewThreads() {
  const scope = useEditorScope();
  const rows = useCollection<CommentSummary>("comments");
  const pages = useCollection<PageSummary>("pages");
  const current = useCurrentPage();
  const [bar] = useReviewBar();
  const focused = useSyncExternalStore(
    (l) => subscribeFocusedThread(scope, l),
    () => getFocusedThread(scope),
    () => null,
  );
  const spreadOf = (page: string) =>
    pages?.find((p) => p.selfId === page)?.spreadId;
  // The spread in view: the one the current page is on.
  const activeSpread = current.pageId ? spreadOf(current.pageId) : undefined;
  const list = filterThreads(
    scopedThreads(groupThreads(rows ?? []), bar.scope, spreadOf, activeSpread),
    bar.filter,
  );
  const index = list.findIndex((t) => t.id === focused);
  return {
    scope,
    loaded: rows !== null,
    list,
    index,
    thread: index >= 0 ? list[index]! : null,
  };
}

function ScopeChoice() {
  const strings = useStrings();
  const [bar, setBar] = useReviewBar();
  return (
    <BarChoice<ReviewScope>
      testId="review-scope"
      label={strings.t(M.scope)}
      value={bar.scope}
      options={[
        ["spread", strings.t(M.thisSpread)],
        ["document", strings.t(M.wholeDocument)],
      ]}
      onChange={(scope) => setBar({ ...bar, scope })}
    />
  );
}

function FilterChoice() {
  const strings = useStrings();
  const [bar, setBar] = useReviewBar();
  return (
    <BarChoice<ThreadFilter>
      testId="review-filter"
      label={strings.t(M.filter)}
      value={bar.filter}
      options={[
        ["open", strings.t(M.filterOpen)],
        ["all", strings.t(M.filterAll)],
        ["resolved", strings.t(M.filterResolved)],
      ]}
      onChange={(filter) => setBar({ ...bar, filter })}
    />
  );
}

function ThreadReadout() {
  const strings = useStrings();
  const { list, index } = useReviewThreads();
  return (
    <BarReadout testId="review-thread">
      {list.length === 0
        ? strings.t(M.noThreads)
        : index < 0
          ? strings.t(M.threadCount, { count: list.length })
          : strings.t(M.threadOf, { n: index + 1, count: list.length })}
    </BarReadout>
  );
}

function ThreadArrows() {
  const strings = useStrings();
  const { scope, list, index } = useReviewThreads();
  const go = (step: 1 | -1) => {
    if (list.length === 0) return;
    const at =
      index < 0
        ? step > 0
          ? 0
          : list.length - 1
        : (index + step + list.length) % list.length;
    focusThread(scope, list[at]!.id);
  };
  return (
    <span style={{ display: "inline-flex", gap: 2 }}>
      <BarButton
        testId="review-previous"
        title={strings.t(M.previousThread)}
        disabled={list.length === 0}
        onClick={() => go(-1)}
      >
        ‹
      </BarButton>
      <BarButton
        testId="review-next"
        title={strings.t(M.nextThread)}
        disabled={list.length === 0}
        onClick={() => go(1)}
      >
        ›
      </BarButton>
    </span>
  );
}

function ShowPin() {
  const strings = useStrings();
  const { scope, thread } = useReviewThreads();
  const { handle } = useDocument();
  const navigate = usePageNavigation();
  const page = thread?.root.page;
  const reason = !thread
    ? strings.t(M.chooseThread)
    : !page
      ? strings.t(M.noPin)
      : undefined;
  return (
    <BarButton
      testId="review-show-pin"
      title={reason ?? strings.t(M.showPinTitle)}
      disabled={reason !== undefined}
      onClick={() => {
        if (!thread || !page) return;
        // The thread stays the one in focus (its pin is drawn so); the
        // camera goes to its page; the selection is not touched.
        focusThread(scope, thread.id);
        const at = handle?.pageIds.indexOf(page) ?? -1;
        if (at >= 0) navigate([at]);
      }}
    >
      {strings.t(M.showPin)}
    </BarButton>
  );
}

function Reply() {
  const strings = useStrings();
  const { scope, thread } = useReviewThreads();
  const actions = useCockpitActions();
  return (
    <BarButton
      testId="review-reply"
      title={thread ? strings.t(M.replyTitle) : strings.t(M.chooseThread)}
      disabled={!thread || !actions.openPanel}
      onClick={() => {
        if (!thread) return;
        focusThread(scope, thread.id);
        actions.openPanel?.(COMMENTS_PANEL);
      }}
    >
      {strings.t(M.reply)}
    </BarButton>
  );
}

function Resolve() {
  const strings = useStrings();
  const client = useCanvasClient();
  const { scope, list, thread } = useReviewThreads();
  const [bar] = useReviewBar();
  const resolved = thread?.resolved === true;
  return (
    <BarButton
      testId="review-resolve"
      title={thread ? undefined : strings.t(M.chooseThread)}
      disabled={!thread}
      onClick={() => {
        if (!thread) return;
        // A thread the filter no longer keeps hands the focus on: the
        // next one, so the review goes on where it was.
        const leaves = bar.filter !== "all";
        const after = leaves ? nextFocus(list, thread.id) : thread.id;
        void client
          .mutate(resolveMutation(thread.root.id, !resolved) as never)
          .then((out) => {
            if (leaves && out.kind === "mutationApplied")
              focusThread(scope, after);
          })
          .catch(() => {});
      }}
    >
      {strings.t(resolved ? M.reopen : M.resolve)}
    </BarButton>
  );
}

function ReturnToLayout() {
  const strings = useStrings();
  const { setMode } = useWorkflowMode();
  return (
    <BarButton
      testId="review-return"
      title={strings.t(M.returnLayoutTitle)}
      onClick={() => setMode("design")}
    >
      {strings.t(M.layout)}
    </BarButton>
  );
}

export function reviewModeContribution(): BarContribution {
  const { g, c } = barContribution();
  const at = [REVIEW];
  return {
    groups: [
      g("review.threads", t(M.threads), at, 10, { priority: 60 }),
      g("review.thread", t(M.thread), at, 20, {
        priority: 90,
        collapse: "label",
      }),
      g("review.actions", t(M.threadActions), at, 30, { priority: 80 }),
      g("review.return", t(M.return), at, 90, {
        priority: 100,
        collapse: "never",
      }),
    ],
    controls: [
      c("review.scope", "review.threads", t(M.scope), at, {
        render: ScopeChoice,
        minWidth: 110,
      }),
      c("review.filter", "review.threads", t(M.filter), at, {
        render: FilterChoice,
        minWidth: 90,
      }),
      c("review.position", "review.thread", t(M.thread), at, {
        render: ThreadReadout,
        minWidth: 64,
      }),
      c("review.navigate", "review.thread", t(M.navigate), at, {
        render: ThreadArrows,
        minWidth: 60,
      }),
      c("review.locate", "review.actions", t(M.locate), at, {
        render: ShowPin,
        minWidth: 72,
      }),
      c("review.discuss", "review.actions", t(M.discuss), at, {
        render: Reply,
        minWidth: 56,
      }),
      c("review.status", "review.actions", t(M.status), at, {
        render: Resolve,
        minWidth: 64,
      }),
      c("review.return", "review.return", t(M.return), at, {
        render: ReturnToLayout,
        minWidth: 56,
      }),
    ],
  };
}
