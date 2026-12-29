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

// The states a panel's content can be in besides its content (the Direct
// Layout state kit, apps/editor/docs/direct-layout-plan.md §3; the brief's
// chapter 32, "Interaction state matrix").
//
//   · `LoadFailed`: the panel could not read what it lists. It is never
//     the empty state: "No fonts in use" after a failed read tells the
//     user something false about the document. It names the read that
//     failed (the engine's words when there are any), says what is kept
//     (nothing in the document changed) and offers Retry. Retry is one
//     job: while it runs the button waits, and pressing it again starts
//     nothing more.
//   · `EmptyCollection`: the list has no entries. It says what belongs
//     here and offers ONE route that creates or imports an entry. A
//     session that may only browse (a viewer's, a filler's) gets the
//     explanation without the route, and keeps browsing. A search field
//     shows only once there is something to search (`offersSearch`).
//   · `NoResults`: the list has entries, the query and filters hide them
//     all. It is not the empty state: it keeps the query, names the
//     active filters, and offers Clear filters, which clears the query and
//     every filter and puts the focus back in the search field. The
//     selection the filters hid is the panel's, untouched.

import * as React from "react";
import { defineMessages, useStrings } from "@paged-media/strings";

import { REFUSAL, StatusLine } from "./feedback";
import { color, font } from "./tokens";

const M = defineMessages("panelState", {
  retry: "Retry",
  retrying: "Retrying…",
  unchanged: "Nothing in the document changed.",
  clearFilters: "Clear filters",
  filters: "Filters: {filters}",
  browseOnly: "This session can browse this list but not add to it.",
});

const button: React.CSSProperties = {
  font: `var(--dock-text, 14px)/1.4 ${font.sans}`,
  color: color.fg,
  background: "transparent",
  border: `1px solid ${color.border}`,
  borderRadius: 4,
  padding: "2px 8px",
  cursor: "pointer",
};

const note: React.CSSProperties = {
  margin: 0,
  font: `var(--dock-text-2, 13px)/1.4 ${font.sans}`,
  color: color.mutedFg,
};

/** A computed attribute name as props (the compiler does not lower a
 *  computed key inside a component). */
function attrProps(attr: string): Record<string, string> {
  return { [attr]: "" };
}

/** Whether `onRetry`'s answer is a job still running. */
function isPending(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

export function LoadFailed(props: {
  /** What could not be read, as a sentence ("The fonts could not be
   *  read."). */
  message: string;
  /** The engine's or the platform's words, when there are any: behind
   *  Details, never in the sentence. */
  detail?: string | null;
  /** What the failure left as it was. Default "Nothing in the document
   *  changed."; null says nothing. */
  preserved?: string | null;
  /** Read again: the same read. A promise keeps Retry waiting until it
   *  settles. */
  onRetry: () => unknown;
  /** The read is running again (the caller's own count of it): Retry
   *  waits. */
  busy?: boolean;
  /** A `data-*` attribute for tests (default `data-panel-load-failed`). */
  attr?: string;
}): React.ReactElement {
  const strings = useStrings();
  const attr = props.attr ?? "data-panel-load-failed";
  const [running, setRunning] = React.useState(false);
  const busy = running || props.busy === true;
  const preserved =
    props.preserved === undefined ? strings.t(M.unchanged) : props.preserved;
  const retry = () => {
    if (busy) return;
    const job = props.onRetry();
    if (!isPending(job)) return;
    setRunning(true);
    const done = () => setRunning(false);
    job.then(done, done);
  };
  return (
    <div {...attrProps(attr)} style={{ padding: "4px 12px" }}>
      <StatusLine tone="error">
        {props.message}
        {props.detail ? (
          <details data-panel-load-details="" style={{ color: color.mutedFg }}>
            <summary style={{ cursor: "pointer" }}>
              {strings.t(REFUSAL.details)}
            </summary>
            {props.detail}
          </details>
        ) : null}
        {preserved ? (
          <span
            data-panel-preserved=""
            style={{ display: "block", color: color.mutedFg }}
          >
            {preserved}
          </span>
        ) : null}
      </StatusLine>
      <button
        type="button"
        data-panel-retry=""
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
        onClick={retry}
        style={busy ? { ...button, cursor: "progress" } : button}
      >
        {strings.t(busy ? M.retrying : M.retry)}
      </button>
    </div>
  );
}

/** The session's role may only browse a document's collections (a viewer,
 *  or a filler of a template): it gets no route that adds to them. */
export function isBrowseOnly(role: string | null | undefined): boolean {
  return role === "viewer" || role === "filler";
}

/** Whether a collection offers its search field: once it has entries, or
 *  while a query is still typed in (it is never taken from under the
 *  user). */
export function offersSearch(count: number, query: string): boolean {
  return count > 0 || query.trim() !== "";
}

/** One route that adds to an empty collection. */
export interface CollectionRoute {
  /** The action's words ("Place a picture…"). */
  label: string;
  run: () => void;
}

/** An empty collection: what belongs here, and one route to the first
 *  entry. */
export function EmptyCollection(props: {
  /** What belongs here, as a sentence ("Placed pictures are listed here
   *  with their files."). */
  message: string;
  /** The one creation or import route, when there is one here. */
  route?: CollectionRoute | null;
  /** The session may only browse: no route, and it says so. */
  browseOnly?: boolean;
  /** A `data-*` attribute for tests (default `data-empty-collection`). */
  attr?: string;
}): React.ReactElement {
  const strings = useStrings();
  const attr = props.attr ?? "data-empty-collection";
  const route = props.browseOnly === true ? null : (props.route ?? null);
  return (
    <div
      {...attrProps(attr)}
      data-empty-state=""
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 8,
        padding: "8px 12px",
      }}
    >
      <p data-empty-message="" style={note}>
        {props.message}
      </p>
      {props.browseOnly === true ? (
        <p data-empty-browse-only="" style={note}>
          {strings.t(M.browseOnly)}
        </p>
      ) : null}
      {route !== null ? (
        <button
          type="button"
          data-empty-route=""
          onClick={() => route.run()}
          className="pg-outline-button"
        >
          {route.label}
        </button>
      ) : null}
    </div>
  );
}

/** No entry passes the query and filters. */
export function NoResults(props: {
  /** What found nothing, with the query ("No style matches “Feat”."). */
  message: string;
  /** The active filters besides the query, by name ("Substituted"). */
  filters?: readonly string[];
  /** Clear the query and every filter. */
  onClear: () => void;
  /** The search field, where the focus goes after Clear filters. */
  search?: React.RefObject<HTMLInputElement | null> | null;
  /** A `data-*` attribute for tests (default `data-no-results`). */
  attr?: string;
}): React.ReactElement {
  const strings = useStrings();
  const attr = props.attr ?? "data-no-results";
  const filters = props.filters ?? [];
  const search = props.search ?? null;
  return (
    <div
      {...attrProps(attr)}
      role="status"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 6,
        padding: "8px 12px",
      }}
    >
      <p data-no-results-message="" style={note}>
        {props.message}
      </p>
      {filters.length > 0 ? (
        <p data-no-results-filters="" style={note}>
          {strings.t(M.filters, { filters: filters.join(", ") })}
        </p>
      ) : null}
      <button
        type="button"
        data-clear-filters=""
        onClick={() => {
          props.onClear();
          search?.current?.focus();
        }}
        className="pg-outline-button"
      >
        {strings.t(M.clearFilters)}
      </button>
    </div>
  );
}
