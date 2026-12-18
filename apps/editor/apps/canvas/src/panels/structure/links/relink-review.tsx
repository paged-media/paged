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

// The relink review (the brief's 15.05): the picked file, the placements it
// will replace and the page drawn with the new picture at the frame's
// existing crop, before anything is written. Cancel writes nothing;
// Replace link writes one undo step.

import type { CSSProperties } from "react";

import { StatusLine } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type { PickedFile } from "../../../document/shell-file-picker";
import { LINKS } from "./messages";
import type { RelinkPreview } from "./relink-placements";

export interface RelinkReviewState {
  readonly file: PickedFile;
  /** The frames the relink replaces, in order. */
  readonly ids: readonly string[];
  /** The page previewed, by its folio; null when the frame is on none. */
  readonly folio: string | null;
  /** Null while the engine draws it. */
  readonly preview: RelinkPreview | null;
}

export function RelinkReview({
  review,
  busy,
  onApply,
  onCancel,
}: {
  review: RelinkReviewState;
  busy: boolean;
  onApply: () => void;
  onCancel: () => void;
}) {
  const strings = useStrings();
  const preview = review.preview;
  return (
    <section
      data-link-review=""
      aria-label={strings.t(LINKS.reviewTitle, { file: review.file.name })}
      style={cardStyle}
    >
      <strong style={{ fontSize: 12 }}>
        {strings.t(LINKS.reviewTitle, { file: review.file.name })}
      </strong>
      <span data-link-review-scope="" style={mutedStyle}>
        {strings.t(LINKS.reviewScope, { count: review.ids.length })}
      </span>
      {preview === null ? (
        <StatusLine attr="data-link-preview-pending">
          {strings.t(LINKS.previewing)}
        </StatusLine>
      ) : preview.kind === "drawn" ? (
        <img
          data-link-preview=""
          src={preview.src}
          alt={strings.t(LINKS.previewAlt, {
            folio: review.folio ?? "",
            file: review.file.name,
          })}
          width={preview.widthPx}
          height={preview.heightPx}
          style={previewStyle}
        />
      ) : preview.kind === "refused" ? (
        <StatusLine tone="error" attr="data-link-preview-refused">
          {strings.t(LINKS.previewRefused, { reason: preview.reason })}
        </StatusLine>
      ) : (
        <StatusLine attr="data-link-preview-none">
          {strings.t(LINKS.noPreview)}
        </StatusLine>
      )}
      <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
        <button
          type="button"
          data-link-review-cancel=""
          disabled={busy}
          onClick={onCancel}
          style={buttonStyle}
        >
          {strings.t(LINKS.cancel)}
        </button>
        <button
          type="button"
          data-link-review-apply=""
          disabled={busy || preview?.kind === "refused"}
          onClick={onApply}
          style={primaryStyle}
        >
          {strings.t(LINKS.apply)}
        </button>
      </div>
    </section>
  );
}

const cardStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  margin: "0 12px 8px",
  padding: 8,
  border: "1px solid var(--pg-border)",
  borderRadius: 5,
};

const previewStyle: CSSProperties = {
  width: "100%",
  height: "auto",
  border: "1px solid var(--pg-border)",
  borderRadius: 4,
  background: "var(--paper)",
};

const mutedStyle: CSSProperties = {
  fontSize: 11,
  color: "var(--pg-muted-fg)",
};

export const buttonStyle: CSSProperties = {
  font: "12px var(--font-sans)",
  height: 26,
  padding: "0 10px",
  borderRadius: 4,
  border: "1px solid var(--pg-border)",
  background: "transparent",
  color: "var(--pg-fg)",
  cursor: "pointer",
};

export const primaryStyle: CSSProperties = {
  ...buttonStyle,
  border: "1px solid transparent",
  background: "var(--pg-primary)",
  color: "var(--pg-primary-fg)",
  fontWeight: 600,
};
