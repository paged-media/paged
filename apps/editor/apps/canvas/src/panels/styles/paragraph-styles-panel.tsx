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
// The shared style-manager surface (style-apply.tsx → shell
// ApplyList): applied select + style rows apply through the
// `(StoryRange, AppliedParagraphStyle)` arm; New/Delete ride
// createParagraphStyle / deleteParagraphStyle. Redefine, style
// groups, override "+" markers and next-style chaining are
// honest seams until their engine surfaces land (style-infra
// roadmap).

import { useObjectField } from "@paged-media/shell";

import { defineMessages, useStrings } from "@paged-media/strings";

import { EditStyleSection } from "../../style-review/edit-style";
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
  return (
    <div className="p-0" data-paragraph-styles-panel="ready">
      <EditStyleSection
        style={appliedId ? `style:paragraph/${appliedId}` : null}
      />
      <StyleApplyPanel
        collection="paragraphStyles"
        applied={applied}
        family="paragraph"
        itemIcon="panel-paragraph-styles"
        testId="paragraph-styles"
        createOp="createParagraphStyle"
        deleteOp="deleteParagraphStyle"
        newName={strings.t(M.newStyle)}
      />
    </div>
  );
}
