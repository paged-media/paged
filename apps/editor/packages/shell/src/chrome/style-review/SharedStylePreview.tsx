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

// The bar's shared style preview (09.20), the compact face of the open
// "Edit style…" review (./StyleReview.tsx): "Editing · Feature title", the
// uses, whether local changes are preserved, the reflow, Check and X. It
// is visibly a shared definition, never the selected words. The bar slot
// that holds it is the bar's to place; it is a module of its own so that it
// loads with the bar (`@paged-media/shell/control-bar-ui`), not with the
// editor's first paint.

import { useStrings } from "@paged-media/strings";

import { StatusPill } from "../../components/cockpit/kit";
import { Icon } from "../../icons";
import { useActiveStyleReview } from "../../state/style-edit-review";
import { impactOf, STYLE_REVIEW, styleName } from "./StyleReview";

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
