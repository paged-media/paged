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

// The Type menu's routes: where each command's row sits (editor ADR 1248,
// Direct Layout MN-1). Typography and stories. Its `Insert …` rows show in the Insert menu.
// Data only: the module that registers a row adds its behaviour
// (`placed(command, { when, checked, labelFor })`, ./index.ts).

import type { RoutePlacement } from "../../../registries/menu";

export const TYPE_ROUTES: readonly RoutePlacement[] = [
  {
    command: "paged.insert.footnote",
    path: "Type",
    label: "Insert footnote",
    order: 60,
    group: "references",
  },
  {
    command: "paged.insert.endnote",
    path: "Type",
    label: "Insert endnote",
    order: 60.1,
    group: "references",
  },
  {
    command: "paged.insert.bookmark",
    path: "Type",
    label: "Insert bookmark…",
    order: 60.2,
    group: "references",
  },
  {
    command: "paged.insert.crossReference",
    path: "Type",
    label: "Insert cross-reference…",
    order: 60.3,
    group: "references",
  },
  {
    command: "paged.panel.show.paged.character",
    path: "Type",
    label: "Character…",
    order: 10,
    group: "format",
  },
  {
    command: "paged.panel.show.paged.paragraph",
    path: "Type",
    label: "Paragraph…",
    order: 11,
    group: "format",
  },
  {
    command: "paged.panel.show.paged.tabs",
    path: "Type",
    label: "Tabs…",
    order: 12,
    group: "format",
  },
  {
    command: "paged.panel.show.paged.bullets-numbering",
    path: "Type",
    label: "Bullets and numbering…",
    order: 13,
    group: "format",
  },
  {
    command: "paged.panel.show.paged.paragraph-styles",
    path: "Type",
    label: "Paragraph styles",
    order: 20,
    group: "styles",
  },
  {
    command: "paged.panel.show.paged.character-styles",
    path: "Type",
    label: "Character styles",
    order: 21,
    group: "styles",
  },
  {
    command: "paged.panel.show.paged.glyphs",
    path: "Type",
    label: "Glyphs…",
    order: 30,
    group: "insert",
  },
  {
    command: "paged.panel.show.paged.text-variables",
    path: "Type",
    label: "Text variables",
    order: 31,
    group: "insert",
  },
  {
    command: "paged.core.setFieldValue",
    path: "Type",
    label: "Set field value…",
    order: 32,
    group: "insert",
  },
  {
    command: "paged.text.bold",
    path: "Type/Format",
    label: "Bold",
    order: 40.01,
    group: "textFormat",
  },
  {
    command: "paged.text.italic",
    path: "Type/Format",
    label: "Italic",
    order: 40.02,
    group: "textFormat",
  },
  {
    command: "paged.text.underline",
    path: "Type/Format",
    label: "Underline",
    order: 40.03,
    group: "textFormat",
  },
  {
    command: "paged.text.strikethrough",
    path: "Type/Format",
    label: "Strikethrough",
    order: 40.04,
    group: "textFormat",
  },
  {
    command: "paged.text.subscript",
    path: "Type/Format",
    label: "Subscript",
    order: 40.05,
    group: "textFormat",
  },
  {
    command: "paged.text.superscript",
    path: "Type/Format",
    label: "Superscript",
    order: 40.06,
    group: "textFormat",
  },
  {
    command: "paged.text.allCaps",
    path: "Type/Format",
    label: "All caps",
    order: 40.07,
    group: "textFormat",
  },
  {
    command: "paged.text.smallCaps",
    path: "Type/Format",
    label: "Small caps",
    order: 40.08,
    group: "textFormat",
  },
  {
    command: "paged.text.growFont",
    path: "Type/Format",
    label: "Increase font size",
    order: 40.09,
    group: "textFormat",
  },
  {
    command: "paged.text.shrinkFont",
    path: "Type/Format",
    label: "Decrease font size",
    order: 40.1,
    group: "textFormat",
  },
  {
    command: "paged.text.alignLeft",
    path: "Type/Format",
    label: "Align left",
    order: 40.11,
    group: "textFormat",
  },
  {
    command: "paged.text.alignCenter",
    path: "Type/Format",
    label: "Align center",
    order: 40.12,
    group: "textFormat",
  },
  {
    command: "paged.text.alignRight",
    path: "Type/Format",
    label: "Align right",
    order: 40.13,
    group: "textFormat",
  },
  {
    command: "paged.text.justify",
    path: "Type/Format",
    label: "Justify",
    order: 40.14,
    group: "textFormat",
  },
  {
    command: "paged.text.increaseIndent",
    path: "Type/Format",
    label: "Increase indent",
    order: 40.15,
    group: "textFormat",
  },
  {
    command: "paged.text.decreaseIndent",
    path: "Type/Format",
    label: "Decrease indent",
    order: 40.16,
    group: "textFormat",
  },
  {
    command: "paged.text.lineSpacing1",
    path: "Type/Format",
    label: "Line spacing 1",
    order: 40.17,
    group: "textFormat",
  },
  {
    command: "paged.text.lineSpacing15",
    path: "Type/Format",
    label: "Line spacing 1.5",
    order: 40.18,
    group: "textFormat",
  },
  {
    command: "paged.text.lineSpacing2",
    path: "Type/Format",
    label: "Line spacing 2",
    order: 40.19,
    group: "textFormat",
  },
  {
    command: "paged.text.increaseLeading",
    path: "Type/Format",
    label: "Increase leading",
    order: 40.2,
    group: "textFormat",
  },
  {
    command: "paged.text.decreaseLeading",
    path: "Type/Format",
    label: "Decrease leading",
    order: 40.21,
    group: "textFormat",
  },
  {
    command: "paged.text.increaseTracking",
    path: "Type/Format",
    label: "Increase tracking",
    order: 40.22,
    group: "textFormat",
  },
  {
    command: "paged.text.decreaseTracking",
    path: "Type/Format",
    label: "Decrease tracking",
    order: 40.23,
    group: "textFormat",
  },
  {
    command: "paged.insert.indexEntry",
    path: "Type",
    label: "New index entry…",
    order: 60.4,
    group: "references",
  },
];
