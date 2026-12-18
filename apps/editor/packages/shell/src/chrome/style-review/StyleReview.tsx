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

// The faces of the open "Edit style…" review (state/style-edit-review.ts):
//
//   · StyleReviewPanel — the review itself (16.05, 16.06; chapter 02, task
//     1): the drafted values, the uses and the uses that keep their own
//     value counted apart, the affected pages from composition with
//     "Checking affected pages…" and Stop, "Review page N", Update style
//     and Cancel.
//   · SharedStylePreview — the bar's compact face (09.20): "Editing ·
//     Feature title", the uses, whether local changes are preserved, the
//     reflow, Check and X. It is visibly a shared definition, never the
//     selected words. The bar slot that holds it is the bar's to place.

import { defineMessages, useStrings } from "@paged-media/strings";
import { NumericField } from "@paged-media/ui";

import { Btn, StatusPill } from "../../components/cockpit/kit";
import { Icon } from "../../icons";
import {
  useActiveStyleReview,
  type StyleEditReview,
  type StyleEditReviewState,
} from "../../state/style-edit-review";
import type { StyleImpact } from "../../state/style-impact";

export const STYLE_REVIEW = defineMessages("shell.styleReview", {
  title: "Edit style · {style}",
  editing: "Editing · {style}",
  shared: "Shared definition: every use of the style follows it.",
  uses: "{uses, plural, one {# use} other {# uses}} on {pages, plural, one {# page} other {# pages}}",
  overriding:
    "{count, plural, =0 {No use keeps its own {property}} one {# use keeps its own {property}} other {# uses keep their own {property}}}",
  localPreserve: "Local changes · Preserve",
  localNone: "Local changes · None",
  checking: "Checking affected pages…",
  stop: "Stop",
  stopped: "Affected pages not checked.",
  changed:
    "{count, plural, =0 {No page changes} one {# page changes} other {# pages change}}",
  pagesAdded:
    "{count, plural, one {The document gains # page} other {The document gains # pages}}",
  pagesRemoved:
    "{count, plural, one {The document loses # page} other {The document loses # pages}}",
  review: "Review page {page}",
  reviewing: "Reviewing page {page}",
  refused: "The engine refused the change: {reason}",
  failed: "Affected pages could not be checked: {reason}",
  stale: "The document changed. Check again.",
  checkAgain: "Check again",
  update: "Update style",
  cancel: "Cancel",
  updateTitle: "Update the shared definition: one step to undo",
  cancelTitle: "Discard the draft and return to where you were",
  impactFor: "Affected pages for the last change ({property})",
});

/** A drafted property the review offers: its path, words and value now. */
export interface StyleReviewField {
  readonly path: string;
  readonly label: string;
  /** The style's value now (the draft starts from it), in points: a
   *  type size or a leading. */
  readonly value: number | null;
}

type OpenState = Extract<StyleEditReviewState, { status: "open" }>;

function impactOf(state: OpenState): StyleImpact | null {
  const i = state.impact;
  if (i.status === "ready") return i.impact;
  if (i.status === "checking" || i.status === "stale") return i.previous;
  return null;
}

function styleName(state: OpenState): string {
  const impact = impactOf(state);
  if (impact?.style) return impact.style.name;
  const raw = state.style.slice(state.style.indexOf("/") + 1);
  return raw.slice(raw.lastIndexOf("/") + 1);
}

/** The review's Styles-panel face. */
export function StyleReviewPanel({
  fields,
  labelOf,
}: {
  fields: readonly StyleReviewField[];
  /** The words of a drafted property the review has no field for (the
   *  Style options form drafts any of the style's properties). */
  labelOf?: (path: string) => string | undefined;
}) {
  const strings = useStrings();
  const active = useActiveStyleReview();
  if (!active || active.state.status !== "open") return null;
  const { review, state } = active;
  const impact = impactOf(state);
  const label = (path: string | null) =>
    fields.find((f) => f.path === path)?.label ??
    (path ? labelOf?.(path) : undefined) ??
    path ??
    "";
  const drafted = (path: string) =>
    state.draft.find((c) => c.path === path)?.value;
  return (
    <section
      data-style-review={state.impact.status}
      aria-label={strings.t(STYLE_REVIEW.title, { style: styleName(state) })}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: 12,
        borderBottom: "1px solid var(--pg-border)",
      }}
    >
      <span style={{ fontSize: 12.5, fontWeight: 600 }}>
        {strings.t(STYLE_REVIEW.title, { style: styleName(state) })}
      </span>
      <span className="pg-ui-xs">{strings.t(STYLE_REVIEW.shared)}</span>
      {fields.map((f) => {
        const value = drafted(f.path) ?? f.value;
        return (
          <label
            key={f.path}
            className="pg-ui-xs"
            style={{ display: "flex", alignItems: "center", gap: 8 }}
          >
            <span style={{ flex: 1 }}>{f.label}</span>
            {/* Type is measured in points whatever the document unit; a
                committed value (Enter, blur, a scrub's release) is the
                draft the dry run answers for. */}
            <NumericField
              value={typeof value === "number" ? value : null}
              length
              unit="pt"
              min={0}
              aria-label={f.label}
              className="w-[88px]"
              inputAttributes={{
                "data-style-review-field": f.path,
                "data-drafted": drafted(f.path) !== undefined ? "" : undefined,
              }}
              onCommit={(n) => void review.change(f.path, n)}
            />
          </label>
        );
      })}
      <ImpactLines
        state={state}
        impact={impact}
        property={label(state.impactPath)}
        review={review}
        draftCount={state.draft.length}
      />
      {state.refused !== null && (
        <span
          className="pg-ui-xs"
          data-style-review-refused=""
          style={{ color: "var(--status-error)" }}
        >
          {strings.t(STYLE_REVIEW.refused, { reason: state.refused })}
        </span>
      )}
      <div style={{ display: "flex", gap: 6 }}>
        <Btn
          sm
          primary
          testId="style-review-update"
          disabled={state.draft.length === 0}
          onClick={() => void review.update(strings.t(STYLE_REVIEW.update))}
        >
          {strings.t(STYLE_REVIEW.update)}
        </Btn>
        <Btn
          sm
          testId="style-review-cancel"
          onClick={() => void review.cancel()}
        >
          {strings.t(STYLE_REVIEW.cancel)}
        </Btn>
      </div>
    </section>
  );
}

function ImpactLines({
  state,
  impact,
  property,
  review,
  draftCount,
}: {
  state: OpenState;
  impact: StyleImpact | null;
  property: string;
  review: StyleEditReview;
  draftCount: number;
}) {
  const strings = useStrings();
  const status = state.impact.status;
  return (
    <div
      className="pg-ui-xs"
      style={{ display: "flex", flexDirection: "column", gap: 4 }}
    >
      {impact && (
        <>
          <span data-style-review-uses={impact.uses}>
            {strings.t(STYLE_REVIEW.uses, {
              uses: impact.uses,
              pages: impact.pages.length,
            })}
          </span>
          <span data-style-review-overriding={impact.overridingUses}>
            {strings.t(STYLE_REVIEW.overriding, {
              count: impact.overridingUses,
              property,
            })}
          </span>
        </>
      )}
      {status === "checking" && (
        <span
          data-style-review-checking=""
          style={{ display: "flex", gap: 6, alignItems: "center" }}
        >
          {strings.t(STYLE_REVIEW.checking)}
          <Btn sm testId="style-review-stop" onClick={() => review.stopCheck()}>
            {strings.t(STYLE_REVIEW.stop)}
          </Btn>
        </span>
      )}
      {status === "idle" && draftCount > 0 && (
        <span data-style-review-stopped="">
          {strings.t(STYLE_REVIEW.stopped)}
        </span>
      )}
      {state.impact.status === "failed" && (
        <span data-style-review-failed="">
          {strings.t(STYLE_REVIEW.failed, { reason: state.impact.reason })}
        </span>
      )}
      {state.impact.status === "stale" && (
        <span
          data-style-review-stale=""
          style={{ display: "flex", gap: 6, alignItems: "center" }}
        >
          {strings.t(STYLE_REVIEW.stale)}
          <Btn
            sm
            testId="style-review-check-again"
            onClick={() => {
              const last = state.draft.find((c) => c.path === state.impactPath);
              if (last) void review.change(last.path, last.value);
            }}
          >
            {strings.t(STYLE_REVIEW.checkAgain)}
          </Btn>
        </span>
      )}
      {state.impact.status === "ready" &&
        impact?.changedPages &&
        (impact.refused !== null ? (
          <span data-style-review-refused="">
            {strings.t(STYLE_REVIEW.refused, { reason: impact.refused })}
          </span>
        ) : (
          <>
            {draftCount > 1 && (
              <span>{strings.t(STYLE_REVIEW.impactFor, { property })}</span>
            )}
            <span data-style-review-changed={impact.changedPages.join(" ")}>
              {strings.t(STYLE_REVIEW.changed, {
                count: impact.changedPages.length,
              })}
            </span>
            {impact.pageCountDelta !== 0 && (
              <span data-style-review-page-delta={impact.pageCountDelta}>
                {strings.t(
                  impact.pageCountDelta > 0
                    ? STYLE_REVIEW.pagesAdded
                    : STYLE_REVIEW.pagesRemoved,
                  { count: Math.abs(impact.pageCountDelta) },
                )}
              </span>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
              {impact.changedPages.map((index) => (
                <button
                  key={index}
                  type="button"
                  className="pg-ui-xs"
                  data-review-page={index + 1}
                  aria-current={state.reviewing === index ? "page" : undefined}
                  onClick={() => void review.reviewPage(index)}
                >
                  {strings.t(
                    state.reviewing === index
                      ? STYLE_REVIEW.reviewing
                      : STYLE_REVIEW.review,
                    { page: index + 1 },
                  )}
                </button>
              ))}
            </div>
          </>
        ))}
    </div>
  );
}

/** The bar's shared style preview (09.20): the open review, compact. */
export function SharedStylePreview() {
  const strings = useStrings();
  const active = useActiveStyleReview();
  if (!active || active.state.status !== "open") return null;
  const { review, state } = active;
  const impact = impactOf(state);
  const reflow =
    state.impact.status === "checking"
      ? strings.t(STYLE_REVIEW.checking)
      : state.impact.status === "ready" && impact?.changedPages
        ? strings.t(STYLE_REVIEW.changed, {
            count: impact.changedPages.length,
          })
        : null;
  return (
    <div
      data-shared-style-preview={state.impact.status}
      className="pg-ui-xs"
      style={{ display: "flex", alignItems: "center", gap: 8 }}
    >
      <StatusPill tone="info" testId="shared-style-editing">
        {strings.t(STYLE_REVIEW.editing, { style: styleName(state) })}
      </StatusPill>
      {impact && (
        <span data-shared-style-uses="" className="pg-value">
          {strings.t(STYLE_REVIEW.uses, {
            uses: impact.uses,
            pages: impact.pages.length,
          })}
        </span>
      )}
      {impact && (
        <span data-shared-style-local="">
          {strings.t(
            impact.overridingUses > 0
              ? STYLE_REVIEW.localPreserve
              : STYLE_REVIEW.localNone,
          )}
        </span>
      )}
      {reflow && <span data-shared-style-reflow="">{reflow}</span>}
      <button
        type="button"
        data-shared-style-check=""
        aria-label={strings.t(STYLE_REVIEW.update)}
        title={strings.t(STYLE_REVIEW.updateTitle)}
        disabled={state.draft.length === 0}
        onClick={() => void review.update(strings.t(STYLE_REVIEW.update))}
      >
        <Icon name="ui-check" size={14} />
      </button>
      <button
        type="button"
        data-shared-style-cancel=""
        aria-label={strings.t(STYLE_REVIEW.cancel)}
        title={strings.t(STYLE_REVIEW.cancelTitle)}
        onClick={() => void review.cancel()}
      >
        <Icon name="ui-x" size={14} />
      </button>
    </div>
  );
}
