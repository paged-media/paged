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

// Doc ADR 613, amendment (Direct Layout 09.61) — Word's Review on the
// host's control bar inside a Word document: Track Changes, the markup
// view, the reviewer a list is filtered to, the change shown ("1 of 2")
// with ‹ › through the filtered list, and Accept and Reject on THAT change
// only. A decision over several changes first shows its scope (the
// reviewer, or the document) and the count. The reviewer the list is
// filtered to is the session's one, shared with the Review panel's Author
// list (`ReviewFilterStore`): chosen in either, it is the other's. Which
// change the bar shows is its own. Everything it writes goes through the
// review commands the panel and the keys run, one mutation each, so each
// decision is one undo step. Document revisions only: page comments are
// the host's.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
} from "@paged-media/plugin-api";
import { keepFieldKeys, FieldSelect } from "@paged-media/panel-kit";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { t, useStrings } from "@paged-media/strings";
import type { CSSProperties } from "react";

import { REVIEW, WORD_BAR } from "../messages.js";
import {
  filterInForce,
  MARKUP_VIEWS,
  type MarkupView,
  type ReviewChange,
  type ReviewFilterStore,
  type ReviewStore,
} from "./review-model.js";
import type { ReviewArgs, ReviewCommandName, ReviewResult } from "./review.js";

/** What the bar runs: the review commands (with their failures caught) and
 *  the reveal the panel's Show in text uses. */
export interface ReviewBarCommands {
  run(name: ReviewCommandName, args?: ReviewArgs): Promise<ReviewResult>;
  reveal(
    storyId: string,
    range: { start: number; end: number },
  ): Promise<boolean>;
}

/** The bar's own state: the change it shows (by key; null: the list's
 *  first) and whether a bulk decision is being confirmed. The reviewer the
 *  list is filtered to is the session's (`ReviewFilterStore`). */
export interface ReviewBarState {
  at: string | null;
  bulk: boolean;
}

export interface ReviewBarStore {
  get(): ReviewBarState;
  set(patch: Partial<ReviewBarState>): void;
  subscribe(listener: () => void): () => void;
}

export function createReviewBarStore(): ReviewBarStore {
  let state: ReviewBarState = { at: null, bulk: false };
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      for (const l of [...listeners]) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The reviewers who made changes, in order of appearance. */
export function changeAuthors(changes: readonly ReviewChange[]): string[] {
  return [...new Set(changes.flatMap((c) => (c.author ? [c.author] : [])))];
}

/** What the bar shows: the filter in force (a reviewer who has no change
 *  left reads as every reviewer), the filtered list, and the change shown
 *  with its place in that list (-1: none). Pure. */
export function shownChange(
  changes: readonly ReviewChange[],
  state: { author: string; at: string | null },
): {
  author: string;
  list: ReviewChange[];
  index: number;
  change: ReviewChange | null;
} {
  const author = filterInForce(changes, state.author);
  const list = author
    ? changes.filter((c) => c.author === author)
    : [...changes];
  const at = list.findIndex((c) => c.key === state.at);
  const index = at >= 0 ? at : list.length > 0 ? 0 : -1;
  return { author, list, index, change: index >= 0 ? list[index]! : null };
}

/** The bar's group and controls, in the `editContext` they apply in. */
export function reviewBarContributions(
  store: ReviewStore,
  filters: ReviewFilterStore,
  bar: ReviewBarStore,
  commands: ReviewBarCommands,
  editContext: string,
): { group: ControlGroupContribution; controls: ControlContribution[] } {
  const read = () => {
    const s = store.get();
    return {
      s,
      ...shownChange(s.changes, { ...bar.get(), author: filters.get() }),
    };
  };
  /** Show `change` in the text and on the bar. */
  const show = (change: ReviewChange | null) => {
    bar.set({ at: change?.key ?? null, bulk: false });
    if (change) void commands.reveal(change.storyId, change.anchor);
  };
  const step = (dir: 1 | -1) => {
    const { list, index } = read();
    const next = list[index + dir];
    if (next) show(next);
  };
  /** Accept or reject the change shown, and only it; the bar moves on to
   *  the next change of its list (Word's way), the text with it. */
  const decide = async (accept: boolean) => {
    const { list, index, change } = read();
    if (!change) return;
    const next = list[index + 1] ?? list[index - 1] ?? null;
    const before = bar.get();
    const out = await commands.run(accept ? "acceptChange" : "rejectChange", {
      id: change.key,
    });
    // Reset since: the bar is another document's.
    if (out.applied && bar.get() === before) show(next);
  };
  const decideAll = async (accept: boolean) => {
    const { author } = read();
    bar.set({ bulk: false });
    await commands.run(
      accept ? "acceptAll" : "rejectAll",
      author ? { author } : {},
    );
  };

  function useReview() {
    const s = useLive(store, subscribeOf).get();
    const state = useLive(bar, subscribeOf).get();
    const author = useLive(filters, subscribeOf).get();
    return { s, state, ...shownChange(s.changes, { ...state, author }) };
  }

  function Track(_props: ControlProps) {
    const strings = useStrings();
    const { s } = useReview();
    return (
      <button
        type="button"
        data-word-bar="track"
        aria-pressed={s.tracking}
        aria-label={strings.t(REVIEW.trackChanges)}
        title={strings.t(s.tracking ? REVIEW.trackOn : REVIEW.trackOff)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void commands.run("toggleTrackChanges")}
        style={s.tracking ? { ...button, ...buttonOn } : button}
      >
        {strings.t(s.tracking ? WORD_BAR.on : WORD_BAR.off)}
      </button>
    );
  }

  function Markup(_props: ControlProps) {
    const strings = useStrings();
    const { s } = useReview();
    const label: Record<MarkupView, string> = {
      simple: strings.t(REVIEW.markupSimple),
      all: strings.t(REVIEW.markupAll),
      none: strings.t(REVIEW.markupNone),
      original: strings.t(REVIEW.markupOriginal),
    };
    return (
      <FieldSelect
        data-word-bar="markup"
        aria-label={strings.t(REVIEW.markup)}
        value={s.view}
        onChange={(e) =>
          void commands.run(
            `markup${capitalize(e.currentTarget.value)}` as ReviewCommandName,
          )
        }
        onKeyDown={keepFieldKeys}
        className="pg-select"
        style={{ maxWidth: 180 }}
      >
        {MARKUP_VIEWS.map((v) => (
          <option key={v} value={v}>
            {label[v]}
          </option>
        ))}
      </FieldSelect>
    );
  }

  function Author(_props: ControlProps) {
    const strings = useStrings();
    const { s, author } = useReview();
    const total = s.changes.length;
    return (
      <FieldSelect
        data-word-bar="author"
        aria-label={strings.t(REVIEW.author)}
        value={author}
        onChange={(e) => {
          filters.set(e.currentTarget.value);
          bar.set({ at: null, bulk: false });
        }}
        onKeyDown={keepFieldKeys}
        className="pg-select"
        style={{ maxWidth: 180 }}
      >
        <option value="">
          {strings.t(REVIEW.authorAll, { count: total })}
        </option>
        {changeAuthors(s.changes).map((a) => (
          <option key={a} value={a}>
            {strings.t(REVIEW.authorOf, {
              author: a,
              count: s.changes.filter((c) => c.author === a).length,
              total,
            })}
          </option>
        ))}
      </FieldSelect>
    );
  }

  function Change(_props: ControlProps) {
    const strings = useStrings();
    const { list, index, change } = useReview();
    return (
      <span
        data-word-bar="change"
        data-change-key={change?.key}
        data-change-kind={change?.kind}
        title={change ? changeWords(change) : undefined}
        style={readout}
      >
        {change
          ? strings.t(WORD_BAR.changeOf, {
              index: index + 1,
              count: list.length,
            })
          : strings.t(WORD_BAR.noChange)}
      </span>
    );
  }

  function Navigate(_props: ControlProps) {
    const strings = useStrings();
    const { list, index } = useReview();
    return (
      <span style={pair}>
        <button
          type="button"
          data-word-bar="previous"
          aria-label={strings.t(REVIEW.previousChange)}
          title={strings.t(REVIEW.previousChange)}
          disabled={index <= 0}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => step(-1)}
          className="pg-outline-button"
          style={{ minWidth: "var(--bar-control-h, 32px)" }}
        >
          ‹
        </button>
        <button
          type="button"
          data-word-bar="next"
          aria-label={strings.t(REVIEW.nextChange)}
          title={strings.t(REVIEW.nextChange)}
          disabled={index < 0 || index >= list.length - 1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => step(1)}
          className="pg-outline-button"
          style={{ minWidth: "var(--bar-control-h, 32px)" }}
        >
          ›
        </button>
      </span>
    );
  }

  function Accept(_props: ControlProps) {
    const strings = useStrings();
    const { change } = useReview();
    return (
      <button
        type="button"
        data-word-bar="accept"
        disabled={!change}
        title={
          change
            ? `${strings.t(REVIEW.appliesTo, { count: 1 })} · ${changeWords(change)}`
            : undefined
        }
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void decide(true)}
        className="pg-outline-button"
        style={{ minWidth: "var(--bar-control-h, 32px)" }}
      >
        {strings.t(REVIEW.accept)}
      </button>
    );
  }

  function Reject(_props: ControlProps) {
    const strings = useStrings();
    const { change } = useReview();
    return (
      <button
        type="button"
        data-word-bar="reject"
        disabled={!change}
        title={
          change
            ? `${strings.t(REVIEW.appliesTo, { count: 1 })} · ${changeWords(change)}`
            : undefined
        }
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void decide(false)}
        className="pg-outline-button"
        style={{ minWidth: "var(--bar-control-h, 32px)" }}
      >
        {strings.t(REVIEW.reject)}
      </button>
    );
  }

  /** A decision over the filtered list: first its scope and its count,
   *  then Accept or Reject, or Cancel. */
  function Bulk(_props: ControlProps) {
    const strings = useStrings();
    const { state, author, list } = useReview();
    const count = list.length;
    return (
      <span style={{ position: "relative", display: "inline-flex" }}>
        <button
          type="button"
          data-word-bar="bulk"
          aria-expanded={state.bulk}
          disabled={count === 0}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => bar.set({ bulk: !state.bulk })}
          style={button}
        >
          {strings.t(WORD_BAR.decideAll, { count })}
        </button>
        {state.bulk && count > 0 ? (
          <span
            role="group"
            data-word-bar-bulk={author ? "author" : "document"}
            aria-label={strings.t(
              author ? REVIEW.decideByAuthor : REVIEW.decideDocument,
              { count },
            )}
            style={popover}
          >
            <span data-word-bar-scope style={readout}>
              {strings.t(
                author ? REVIEW.decideByAuthor : REVIEW.decideDocument,
                { count },
              )}
            </span>
            <button
              type="button"
              data-word-bar-bulk-action="reject"
              onClick={() => void decideAll(false)}
              className="pg-outline-button"
              style={{ minWidth: "var(--bar-control-h, 32px)" }}
            >
              {author
                ? strings.t(REVIEW.bulkRejectBy, { count, author })
                : strings.t(REVIEW.bulkRejectAll, { count })}
            </button>
            <button
              type="button"
              data-word-bar-bulk-action="accept"
              onClick={() => void decideAll(true)}
              className="pg-outline-button"
              style={{ minWidth: "var(--bar-control-h, 32px)" }}
            >
              {author
                ? strings.t(REVIEW.bulkAcceptBy, { count, author })
                : strings.t(REVIEW.bulkAcceptAll, { count })}
            </button>
            <button
              type="button"
              data-word-bar-bulk-action="cancel"
              onClick={() => bar.set({ bulk: false })}
              className="pg-outline-button"
              style={{ minWidth: "var(--bar-control-h, 32px)" }}
            >
              {strings.t(WORD_BAR.cancel)}
            </button>
          </span>
        ) : null}
      </span>
    );
  }

  const GROUP = "media.paged.doc.bar.review";
  const control = (
    name: string,
    label: string,
    render: ControlContribution["render"],
    rest: Partial<ControlContribution> = {},
  ): ControlContribution => ({
    id: `${GROUP}.${name}`,
    label,
    contexts: [editContext],
    group: GROUP,
    type: "custom",
    render,
    ...rest,
  });
  return {
    group: {
      id: GROUP,
      label: t(REVIEW.showReview),
      contexts: [editContext],
      // After Home (the adapter's 100), before Save and Return.
      order: 300,
      priority: 45,
      collapse: "label",
      detail: { panel: "media.paged.doc.panel.review" },
      compact: { hides: [`${GROUP}.markup`, `${GROUP}.bulk`] },
    },
    controls: [
      control("track", t(REVIEW.trackChanges), Track, { minWidth: 44 }),
      control("markup", t(REVIEW.markup), Markup, { minWidth: 110 }),
      control("author", t(REVIEW.author), Author, { minWidth: 140 }),
      control("change", t(WORD_BAR.change), Change, {
        minWidth: 56,
        aliases: [t(REVIEW.changes)],
      }),
      control("navigate", t(WORD_BAR.navigate), Navigate, {
        minWidth: 60,
        aliases: [t(REVIEW.nextChange), t(REVIEW.previousChange)],
      }),
      control("accept", t(WORD_BAR.decision), Accept, {
        minWidth: 64,
        aliases: [t(REVIEW.accept)],
      }),
      control("reject", t(WORD_BAR.alternative), Reject, {
        minWidth: 64,
        aliases: [t(REVIEW.reject)],
      }),
      control("bulk", t(WORD_BAR.bulk), Bulk, {
        minWidth: 120,
        aliases: [t(REVIEW.acceptAll), t(REVIEW.rejectAll)],
      }),
    ],
  };
}

/** Register the bar's Review group (probed: a host without controls keeps
 *  the panel, the commands and the keys). */
export function contributeReviewBar(
  host: BundleHost,
  store: ReviewStore,
  filters: ReviewFilterStore,
  commands: ReviewBarCommands,
  editContext: string,
): () => void {
  if (!host.supports("contribute.control@1")) return () => {};
  const bar = createReviewBarStore();
  const { group, controls } = reviewBarContributions(
    store,
    filters,
    bar,
    commands,
    editContext,
  );
  const handles = [
    host.contribute.controlGroup(group),
    ...controls.map((c) => host.contribute.control(c)),
    // The change shown is one of the document that was on screen.
    host.document.onDidOpen(() => bar.set({ at: null, bulk: false })),
  ];
  return () => {
    for (const h of handles) h.dispose();
  };
}

/** A change in words for a title: what it did, quoted. */
function changeWords(c: ReviewChange): string {
  const words = c.text.trim();
  const text = words.length > 60 ? `${words.slice(0, 60)}…` : words;
  if (c.kind === "insert") return t(REVIEW.rowAdded, { text });
  if (c.kind === "delete") return t(REVIEW.rowDeleted, { text });
  if (c.kind === "format") return t(REVIEW.formatted);
  if (c.kind === "paraProps") return t(REVIEW.paragraphFormatted);
  if (c.kind === "insertMark") return t(REVIEW.paragraphInserted);
  return t(REVIEW.paragraphDeleted);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const button: CSSProperties = {
  height: "var(--bar-control-h, 32px)",
  minWidth: "var(--bar-control-h, 32px)",
  padding: "0 10px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  font: "inherit",
  fontSize: "var(--dock-text, 14px)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};
const buttonOn: CSSProperties = {
  background: "var(--pg-selected-ref)",
  color: "var(--pg-selected-ref-fg)",
};
const readout: CSSProperties = {
  fontSize: "var(--dock-text, 14px)",
  color: "var(--pg-text-primary)",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};
const pair: CSSProperties = { display: "inline-flex", gap: 2 };
const popover: CSSProperties = {
  position: "absolute",
  top: "100%",
  left: 0,
  zIndex: 20,
  marginTop: 4,
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: 6,
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--chrome-divider)",
  background: "var(--pg-panel, var(--pg-bg))",
  boxShadow: "var(--shadow-floating)",
};
