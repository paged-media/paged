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

// "Apply style changes?" (Direct Layout 13.15): redefine a paragraph style
// from the selection. The selection's local values that differ from the
// style (a headline tightened to 106 pt over its style's 112 pt) become
// the draft of a review of the style's shared definition (shell
// state/style-edit-review.ts, on the one style impact model,
// state/style-impact.ts), and the dialog shows its scope before anything
// is written: the old and the proposed value, the selection's local
// value, the uses that follow the style (uses and overriding uses are
// counted apart), and the pages the change lays out differently, from a
// dry run of the composition.
//
//   · Local overrides are preserved: Update style writes the style alone,
//     one batch, one undo step; a use that keeps its own value keeps it.
//   · Reviewing a changed page moves the view there and leaves the draft
//     open; Back to the selection returns to where the dialog was opened.
//   · Cancel writes nothing and returns to the page, the zoom and the
//     selected words the dialog was opened from.
//   · The dialog holds for the document as it was: when the document
//     changes while it is open (a script, another surface), the review is
//     cancelled and the dialog says nothing was written.
//   · Scope and consequence come before the buttons (Direct Layout 11.38):
//     the paragraphs and pages the style reaches, the uses that keep their
//     own value, an inner review of those local changes, and what Cancel
//     keeps. The inner review answers Escape before the dialog; the next
//     Escape cancels, writes nothing and returns the focus to the button
//     that opened the dialog.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";

import { color, font, radius } from "@paged-media/panel-kit";
import { onDocumentChange } from "@paged-media/client";
import {
  ModalDialog,
  ModalDialogPreview,
  ModalDialogTitle,
  useCanvasClient,
  useEscapeHandler,
  type StyleEditReview,
  type StyleEditReviewState,
  type StyleImpact,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import type { OpenRedefinition } from "./redefine-style";

const M = defineMessages("app.applyStyleChanges", {
  title: "Apply style changes?",
  uses: "{uses, plural, one {# use} other {# uses}} on {pages, plural, one {# page} other {# pages}}",
  preview: "Preview · Affected pages",
  change: "Old {property} {old} pt · Proposed {proposed} pt",
  changeNew: "Proposed {property} {proposed} pt",
  local: "Selected text · Local {property} {value} pt",
  following:
    "Following the style · {count, plural, one {# use} other {# uses}}",
  preserve: "Preserve local overrides · On",
  paragraphs: "Paragraphs affected",
  pages: "Pages affected",
  keep: "{count, plural, one {# use has} other {# uses have}} local {property} and will keep {count, plural, one {its own value} other {their own values}}.",
  reviewLocal: "Review local changes",
  usesCount: "{count, plural, one {# use} other {# uses}}",
  localSelected: "The selected text keeps its {property} of {value} pt.",
  localOthers:
    "{count, plural, one {# other use keeps} other {# other uses keep}} {property} of {count, plural, one {its own} other {their own}}.",
  cancelKeeps:
    "Cancel keeps the selected text's local {property} and the style as it is.",
  checking: "Checking affected pages…",
  changedNone: "No page changes its layout.",
  changedOne: "One page changes its layout: page {page}.",
  changedMany: "{count} pages change their layout.",
  lastOnly: "Affected pages for the last change ({property})",
  review: "Review changed page · p {page}",
  reviewing: "Reviewing page · p {page}",
  back: "Back to the selection",
  nothing: "The selection follows its style: there is nothing to redefine.",
  documentChanged:
    "The document changed while the changes were previewed. Nothing was written.",
  failed: "Affected pages could not be checked: {reason}",
  refused: "The style was not updated: {reason}",
  cancel: "Cancel",
  close: "Close",
  update: "Update style",
  undoLabel: "Redefine style {style}",
  size: "size",
  leading: "leading",
});

/** The word a changed property reads as. */
const WORDS: Record<string, (typeof M)[keyof typeof M]> = {
  characterFontSize: M.size,
  characterLeading: M.leading,
};

const noSubscribe = () => () => {};
const noState = () => null;

function useReviewState(
  review: StyleEditReview | null,
): StyleEditReviewState | null {
  return useSyncExternalStore(
    review ? review.subscribe : noSubscribe,
    review ? review.get : noState,
    review ? review.get : noState,
  );
}

function impactOf(state: StyleEditReviewState | null): StyleImpact | null {
  if (state?.status !== "open") return null;
  const i = state.impact;
  if (i.status === "ready") return i.impact;
  if (i.status === "checking" || i.status === "stale") return i.previous;
  return null;
}

const pt = (v: number) => String(Math.round(v * 100) / 100);

/** The dialog body, loaded the first time a redefinition opens it
 *  (`redefine-style.tsx` holds the opener and the open state). */
export function ApplyStyleChanges({
  open,
  onClose,
}: {
  open: OpenRedefinition;
  onClose: () => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { redefinition, opened } = open;
  const review = opened?.review ?? null;
  const state = useReviewState(review);
  const impact = impactOf(state);
  const [note, setNote] = useState<string | null>(null);
  // The review's own Update changes the document: not a reason to cancel.
  const updating = useRef(false);

  const word = (path: string) => strings.t(WORDS[path] ?? M.leading);

  // The dialog holds for the document as it was opened: a change of it
  // from anywhere else cancels the review (the dry runs ran on copies),
  // and so does an answer that came back stale (the document moved on
  // while a page was laid out): nothing it said holds.
  useEffect(() => {
    if (!review) return;
    const stop = () => {
      setNote(strings.t(M.documentChanged));
      void review.cancel();
    };
    const offDocument = onDocumentChange(client, () => {
      if (!updating.current && review.get().status === "open") stop();
    });
    const offReview = review.subscribe(() => {
      const s = review.get();
      if (
        s.status === "open" &&
        s.impact.status === "stale" &&
        s.impact.reason === "document-changed"
      )
        stop();
    });
    return () => {
      offDocument();
      offReview();
    };
  }, [client, review, strings]);

  // Closed from another face of the review (the Styles panel's, the
  // bar's): the dialog goes with it, unless it has something to say.
  const closed = state?.status === "closed";
  useEffect(() => {
    if (closed && note === null) onClose();
  }, [closed, note, onClose]);

  const cancel = async () => {
    if (review?.get().status === "open") await review.cancel();
    onClose();
  };

  useEscapeHandler({
    id: "paged.applyStyleChanges",
    tier: "modal",
    isActive: () => true,
    resolve: () => void cancel(),
  });

  const update = async () => {
    if (!review) return;
    updating.current = true;
    await review.update(strings.t(M.undoLabel, { style: redefinition.name }));
    updating.current = false;
  };

  const live = state?.status === "open" ? state : null;
  const reviewing = live?.reviewing ?? null;
  const last = live?.impactPath ?? null;
  const changed =
    live?.impact.status === "ready" && impact?.refused === null
      ? impact.changedPages
      : null;
  // The property the uses that keep their own value are judged on: the
  // last change, as the impact was.
  const kept =
    redefinition.changes.find((c) => c.path === last) ??
    redefinition.changes[0] ??
    null;
  const keptWord = word(kept?.path ?? "");
  const status = note
    ? "closed"
    : (live?.impact.status ?? (review ? "closed" : "nothing"));

  return (
    <ModalDialog
      onClose={() => void cancel()}
      aria-labelledby="apply-style-changes-title"
      data-apply-style-changes={status}
      style={dialogStyle}
    >
      <ModalDialogTitle id="apply-style-changes-title" style={titleStyle}>
        {strings.t(M.title)}
      </ModalDialogTitle>
      <p data-apply-style-scope="" style={bodyStyle}>
        {redefinition.name}
        {impact &&
          ` · ${strings.t(M.uses, { uses: impact.uses, pages: impact.pages.length })}`}
      </p>
      {redefinition.changes.length === 0 ? (
        <p data-apply-style-nothing="" style={leadStyle}>
          {strings.t(M.nothing)}
        </p>
      ) : (
        note === null && (
          <>
            <p style={headStyle}>{strings.t(M.preview)}</p>
            <ul style={listStyle}>
              {redefinition.changes.map((c) => (
                <li key={c.path} data-apply-style-change={c.path}>
                  {c.old === null
                    ? strings.t(M.changeNew, {
                        property: word(c.path),
                        proposed: pt(c.proposed),
                      })
                    : strings.t(M.change, {
                        property: word(c.path),
                        old: pt(c.old),
                        proposed: pt(c.proposed),
                      })}
                </li>
              ))}
              {redefinition.changes.map((c) => (
                <li key={`local-${c.path}`} data-apply-style-local={c.path}>
                  {strings.t(M.local, {
                    property: word(c.path),
                    value: pt(c.proposed),
                  })}
                </li>
              ))}
              {impact && (
                <li data-apply-style-following={impact.followingUses}>
                  {strings.t(M.following, { count: impact.followingUses })}
                </li>
              )}
              <li data-apply-style-preserve="on">{strings.t(M.preserve)}</li>
            </ul>
            {impact && (
              <dl data-apply-style-reach="" style={reachStyle}>
                <dt>{strings.t(M.paragraphs)}</dt>
                <dd data-apply-style-paragraphs={impact.uses} style={ddStyle}>
                  {impact.uses}
                </dd>
                <dt>{strings.t(M.pages)}</dt>
                <dd
                  data-apply-style-pages={impact.pages.length}
                  style={ddStyle}
                >
                  {impact.pages.length}
                </dd>
              </dl>
            )}
            {impact && impact.overridingUses > 0 && (
              <>
                <p data-apply-style-keep="" style={warnStyle}>
                  {strings.t(M.keep, {
                    count: impact.overridingUses,
                    property: keptWord,
                  })}
                </p>
                <ModalDialogPreview
                  id="paged.applyStyleChanges.localChanges"
                  data-apply-style-local-review=""
                  label={strings.t(M.reviewLocal)}
                  detail={strings.t(M.usesCount, {
                    count: impact.overridingUses,
                  })}
                  buttonStyle={{ ...secondaryStyle, marginBottom: 8 }}
                  style={previewStyle}
                >
                  <p style={{ margin: 0 }}>
                    {strings.t(M.localSelected, {
                      property: keptWord,
                      value: pt(kept?.proposed ?? 0),
                    })}
                  </p>
                  {impact.overridingUses > 1 && (
                    <p style={{ margin: "4px 0 0" }}>
                      {strings.t(M.localOthers, {
                        count: impact.overridingUses - 1,
                        property: keptWord,
                      })}
                    </p>
                  )}
                </ModalDialogPreview>
              </>
            )}
            {live?.impact.status === "checking" && (
              <p data-apply-style-checking="" style={leadStyle}>
                {strings.t(M.checking)}
              </p>
            )}
            {live?.impact.status === "failed" && (
              <p style={leadStyle}>
                {strings.t(M.failed, { reason: live.impact.reason })}
              </p>
            )}
            {live?.impact.status === "ready" && impact?.refused != null && (
              <p style={leadStyle}>
                {strings.t(M.refused, { reason: impact.refused })}
              </p>
            )}
            {changed && (
              <>
                {redefinition.changes.length > 1 && last && (
                  <p style={bodyStyle}>
                    {strings.t(M.lastOnly, { property: word(last) })}
                  </p>
                )}
                <p
                  data-apply-style-changed={changed.join(" ")}
                  style={leadStyle}
                >
                  {changed.length === 0
                    ? strings.t(M.changedNone)
                    : changed.length === 1
                      ? strings.t(M.changedOne, { page: changed[0]! + 1 })
                      : strings.t(M.changedMany, { count: changed.length })}
                </p>
                <div style={pagesStyle}>
                  {changed.map((index) => (
                    <button
                      key={index}
                      type="button"
                      data-apply-style-review={index + 1}
                      aria-current={reviewing === index ? "page" : undefined}
                      onClick={() => void review?.reviewPage(index)}
                      style={secondaryStyle}
                    >
                      {strings.t(reviewing === index ? M.reviewing : M.review, {
                        page: index + 1,
                      })}
                    </button>
                  ))}
                </div>
              </>
            )}
            {reviewing !== null && opened && (
              <button
                type="button"
                data-apply-style-back=""
                onClick={() => void opened.back()}
                style={{ ...secondaryStyle, marginBottom: 12 }}
              >
                {strings.t(M.back)}
              </button>
            )}
            {live?.refused != null && (
              <p role="alert" style={noteStyle}>
                {strings.t(M.refused, { reason: live.refused })}
              </p>
            )}
          </>
        )
      )}
      {note !== null && (
        <p role="alert" data-apply-style-note="" style={noteStyle}>
          {note}
        </p>
      )}
      {live && kept && (
        <p data-apply-style-cancel-keeps="" style={bodyStyle}>
          {strings.t(M.cancelKeeps, { property: keptWord })}
        </p>
      )}
      <div style={actionsStyle}>
        <button
          type="button"
          data-apply-style-cancel=""
          autoFocus
          onClick={() => void cancel()}
          style={secondaryStyle}
        >
          {strings.t(live ? M.cancel : M.close)}
        </button>
        {live && (
          <button
            type="button"
            data-apply-style-update=""
            disabled={live.draft.length === 0}
            onClick={() => void update()}
            style={primaryStyle}
          >
            {strings.t(M.update)}
          </button>
        )}
      </div>
    </ModalDialog>
  );
}

const dialogStyle: CSSProperties = {
  font: `13px/1.5 ${font.sans}`,
  width: "min(420px, 92vw)",
  padding: 20,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
};

const titleStyle: CSSProperties = { margin: "0 0 6px", fontSize: 15 };

const bodyStyle: CSSProperties = { margin: "0 0 12px", color: color.mutedFg };

const noteStyle: CSSProperties = { margin: "0 0 12px", color: color.fg };

const leadStyle: CSSProperties = { margin: "0 0 10px", color: color.fg };

const headStyle: CSSProperties = {
  margin: "0 0 4px",
  fontSize: 12,
  fontWeight: 600,
};

const reachStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr auto",
  gap: "2px 12px",
  margin: "0 0 10px",
};

const ddStyle: CSSProperties = {
  margin: 0,
  textAlign: "end",
  fontVariantNumeric: "tabular-nums",
};

const warnStyle: CSSProperties = {
  margin: "0 0 8px",
  padding: "6px 8px",
  borderRadius: radius.md,
  background: "var(--pg-warning-bed)",
  color: "var(--pg-warning-fg)",
};

const previewStyle: CSSProperties = {
  margin: "0 0 12px",
  padding: "6px 8px",
  borderRadius: radius.md,
  border: `1px solid ${color.border}`,
};

const listStyle: CSSProperties = {
  margin: "0 0 10px",
  paddingLeft: 18,
  fontVariantNumeric: "tabular-nums",
};

const pagesStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 6,
  margin: "0 0 12px",
};

const actionsStyle: CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 8,
};

const secondaryStyle: CSSProperties = {
  padding: "6px 12px",
  borderRadius: radius.md,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  font: "inherit",
  cursor: "pointer",
};

const primaryStyle: CSSProperties = {
  ...secondaryStyle,
  border: "none",
  background: color.primary,
  color: color.primaryFg,
};
