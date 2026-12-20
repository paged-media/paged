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

// SDK Phase 5 / panel-gallery pass — Paragraph Styles panel.
//
// The shared face of the style panels (style-apply.tsx): style rows apply through the `(StoryRange, AppliedParagraphStyle)` arm;
// New/Delete ride createParagraphStyle / deleteParagraphStyle. Redefine
// takes the selected words' local values into the style ("Apply style
// changes?", 13.15).
//
// Direct Layout, the Styles browser (the brief's 16.05): the applied style
// with its use count and its "+" when the selection differs locally, the
// next style, and under the list "Only this selection": each local value
// beside the style's, reset one value at a time (local-differences.tsx).
// "Edit style…" in the footer reviews the shared definition.

import {
  useObjectField,
  useOptionalContentSelection,
  useStoryRange,
} from "@paged-media/shell";

import { defineMessages, useStrings } from "@paged-media/strings";

import { storyRangeAddress } from "../../document/story-range";
import { useRedefineStyle } from "../../style-review/redefine-style";
import {
  EditStyleButton,
  useStyleReviewPanel,
} from "../../style-review/edit-style";
import { LocalDifferences, useLocalDifferences } from "./local-differences";
import { StyleApplyPanel } from "./style-apply";

const M = defineMessages("app.paragraphStylesPanel", {
  newStyle: "New paragraph style",
});

export function ParagraphStylesPanel() {
  const strings = useStrings();
  // ADR 323 — the applied style is an object-model field on the selection.
  const applied = useObjectField({
    path: "appliedParagraphStyle",
    scope: "content",
  });
  // "Edit style…" reviews the applied style's shared definition (16.05).
  const appliedId =
    applied.value?.type === "text" ? (applied.value.value as string) : "";
  const style = appliedId ? `style:paragraph/${appliedId}` : null;
  const review = useStyleReviewPanel();
  const local = useLocalDifferences();
  // Redefine from the selected words (13.15): "Apply style changes?".
  const redefine = useRedefineStyle();
  const words = useOptionalContentSelection()?.contentSelection ?? null;
  // The selected words, in story characters (a range, not a caret).
  const range = storyRangeAddress(
    useStoryRange(words && words.end > words.start ? words : null),
  );
  return (
    <div className="pg-panel" data-paragraph-styles-panel="ready">
      <StyleApplyPanel
        collection="paragraphStyles"
        applied={applied}
        family="paragraph"
        glyph="¶"
        testId="paragraph-styles"
        createOp="createParagraphStyle"
        deleteOp="deleteParagraphStyle"
        newName={strings.t(M.newStyle)}
        appliedOverride={(local.differences?.length ?? 0) > 0}
        onRedefine={range ? () => void redefine(range) : null}
        local={<LocalDifferences read={local} />}
        action={<EditStyleButton style={style} />}
        instead={review}
      />
    </div>
  );
}
