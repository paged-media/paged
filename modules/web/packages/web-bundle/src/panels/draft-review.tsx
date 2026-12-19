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

// Direct Layout 27.02 — the Web source panel's save, reconciled. A save
// reads what the frame holds now and merges the draft into it from the
// source the draft was begun from (draft-reconcile.ts); what only the
// frame changed meanwhile (a CSS variable, the overflow set in Properties)
// is kept. When the draft and the frame changed the same setting
// differently, the panel asks which to keep, and writes nothing until the
// user has chosen: Save to document, or Cancel and keep the draft.

import { useId, useState, type ReactElement } from "react";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { font, radius, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type { WebFrameSource } from "../../../web-model/src";
import { loadWebSource } from "../source-part";
import {
  reconcileDraft,
  type ConflictChoice,
  type ConflictField,
  type DraftConflict,
} from "./draft-reconcile";
import type { DraftStore } from "./draft-store";
import { primaryButton, quietButton, rowNote } from "./source-styles";
import { OVERFLOW_LABEL, SOURCE_TEXT as S } from "./source-text";

/** The conflicts shown, and the version chosen for each so far. */
export interface DraftReviewState {
  conflicts: DraftConflict[];
  choices: Partial<Record<ConflictField, ConflictChoice>>;
}

export interface DraftSave {
  /** The open review, if a save or a request found conflicts. */
  review: DraftReviewState | null;
  /** Save the draft, reconciled; asks first when something conflicts. */
  save(): void;
  /** Review the draft against the frame now (the Properties panel's
   *  "Review draft"): opens the review when something conflicts. */
  check(): void;
  choose(field: ConflictField, choice: ConflictChoice): void;
  /** Save with the chosen versions. */
  confirm(): void;
  /** Close the review; the draft stays as it is. */
  cancel(): void;
}

/** The reconciled save of one editor session. */
export function useDraftSave(opts: {
  /** Kept on the document the draft is of: the save waits for the frame's
   *  source, and lands there. */
  host: BundleHost;
  id: ElementId;
  /** The draft's key in `drafts`. */
  draftKey: string;
  drafts: DraftStore;
  draft: WebFrameSource;
  persisted: WebFrameSource;
  /** Persist `next`, reconciled from the draft `from`. */
  write(next: WebFrameSource, from: WebFrameSource): void;
}): DraftSave {
  const { host, id, draftKey, drafts, draft, persisted, write } = opts;
  const [review, setReview] = useState<DraftReviewState | null>(null);
  const reconcile = async (
    choices: DraftReviewState["choices"] = {},
  ): Promise<ReturnType<typeof reconcileDraft>> => {
    const base = drafts.base(draftKey) ?? persisted;
    const frame = (await loadWebSource(host, id)) ?? persisted;
    return reconcileDraft(base, draft, frame, choices);
  };
  const open = (conflicts: DraftConflict[]) =>
    setReview(conflicts.length > 0 ? { conflicts, choices: {} } : null);
  return {
    review,
    save() {
      void reconcile().then(({ merged, conflicts }) => {
        if (conflicts.length > 0) open(conflicts);
        else write(merged, draft);
      });
    },
    check() {
      void reconcile().then(({ conflicts }) => open(conflicts));
    },
    choose(field, choice) {
      setReview(
        (r) => r && { ...r, choices: { ...r.choices, [field]: choice } },
      );
    },
    confirm() {
      const choices = review?.choices ?? {};
      void reconcile(choices).then(({ merged }) => {
        setReview(null);
        write(merged, draft);
      });
    },
    cancel() {
      setReview(null);
    },
  };
}

const LEGEND: Record<ConflictField, string> = {
  overflow: S.overflow,
  media: S.media,
  viewportWidth: S.reviewViewportWidth,
  html: S.reviewHtml,
  css: S.reviewCss,
  vars: S.variables,
  flow: S.reviewFlow,
};

/** The review, shown under the panel's header while it is open. */
export function DraftReview({
  save,
}: {
  save: DraftSave;
}): ReactElement | null {
  const { t } = useStrings();
  const id = useId();
  const review = save.review;
  if (!review) return null;
  const lead = review.conflicts.some((c) => c.field === "overflow")
    ? S.reviewOverflow
    : review.conflicts.some((c) => c.field === "media")
      ? S.reviewMedia
      : S.reviewChanged;
  const ready = review.conflicts.every((c) => review.choices[c.field]);
  const valueOf = (c: DraftConflict, side: ConflictChoice): string => {
    const v = side === "draft" ? c.draft : c.frame;
    if (v === undefined)
      return side === "draft"
        ? t(S.reviewDraftVersion)
        : t(S.reviewFrameVersion);
    const shown =
      c.field === "overflow" && v in OVERFLOW_LABEL
        ? t(OVERFLOW_LABEL[v as keyof typeof OVERFLOW_LABEL])
        : c.field === "media" && (v === "print" || v === "screen")
          ? t(v === "print" ? S.print : S.screen)
          : v;
    return t(side === "draft" ? S.reviewDraftValue : S.reviewFrameValue, {
      value: shown,
    });
  };
  return (
    <section
      data-web-draft-review
      aria-labelledby={`${id}-lead`}
      style={{
        border: "1px solid var(--pg-border)",
        borderRadius: radius.sm,
        background: "var(--pg-warning-bg, var(--pg-muted))",
        padding: space[2],
        margin: `0 0 ${space[2]}`,
        font: `12px ${font.sans}`,
        color: "var(--pg-fg)",
      }}
    >
      <p
        id={`${id}-lead`}
        role="alert"
        data-web-draft-review-lead
        style={{ margin: `0 0 ${space[2]}` }}
      >
        {t(lead)}
      </p>
      {review.conflicts.map((c, i) => (
        <fieldset
          key={c.field}
          data-web-draft-conflict={c.field}
          style={{ border: 0, margin: `0 0 ${space[2]}`, padding: 0 }}
        >
          <legend style={{ fontWeight: 600, padding: 0 }}>
            {t(LEGEND[c.field])}
          </legend>
          {(["draft", "frame"] as const).map((side) => (
            <label
              key={side}
              style={{ display: "flex", alignItems: "center", gap: space[1] }}
            >
              <input
                type="radio"
                name={`${id}-${c.field}`}
                value={side}
                data-web-draft-choice={side}
                checked={review.choices[c.field] === side}
                autoFocus={i === 0 && side === "draft"}
                onChange={() => save.choose(c.field, side)}
              />
              {valueOf(c, side)}
            </label>
          ))}
        </fieldset>
      ))}
      <div style={{ display: "flex", gap: space[2], alignItems: "center" }}>
        <button
          type="button"
          data-web-draft-review-cancel
          onClick={save.cancel}
          style={{ ...quietButton, padding: "4px 10px" }}
        >
          {t(S.reviewCancel)}
        </button>
        <button
          type="button"
          data-web-draft-review-save
          disabled={!ready}
          onClick={save.confirm}
          style={{
            ...primaryButton,
            padding: "4px 12px",
            opacity: ready ? 1 : 0.5,
            cursor: ready ? "pointer" : "default",
          }}
        >
          {t(S.saveToDocument)}
        </button>
        {!ready && <span style={rowNote}>{t(S.reviewChoose)}</span>}
      </div>
    </section>
  );
}
