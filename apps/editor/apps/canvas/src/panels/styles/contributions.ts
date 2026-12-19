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

// The styles folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { CharacterStylesPanel } from "./character-styles-panel";
import { ParagraphStylesPanel } from "./paragraph-styles-panel";
import { STYLE_OPTIONS_PANEL, StyleOptionsPanel } from "./style-options-panel";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";
import {
  CellStylesPanel,
  ObjectStylesPanel,
  TableStylesPanel,
} from "../lazy-panels";

export const STYLES_PANELS = {
  styleOptions: {
    id: STYLE_OPTIONS_PANEL,
    get title() {
      return t(M.styleOptions);
    },
    component: StyleOptionsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  cellStyles: {
    id: "paged.cell-styles",
    get title() {
      return t(M.cellStyles);
    },
    get tabTitle() {
      return t(M.stylesTab);
    },
    component: CellStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  tableStyles: {
    id: "paged.table-styles",
    get title() {
      return t(M.tableStyles);
    },
    get tabTitle() {
      return t(M.stylesTab);
    },
    component: TableStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  paragraphStyles: {
    // SDK Phase 5 — Paragraph Styles list (expert leaf, hybrid
    // candidate). Reads documentCollection:paragraphStyles;
    // applies via appliedParagraphStyle write. Per the
    // panel-catalog doc §5.3 + §5.5.
    id: "paged.paragraph-styles",
    get title() {
      return t(M.paragraphStyles);
    },
    // One browser of every kind of style: its tab says so for each.
    get tabTitle() {
      return t(M.stylesTab);
    },
    component: ParagraphStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  characterStyles: {
    // SDK Phase 5 — Character Styles. Direct twin of
    // Paragraph Styles using the same PAGED_INPUT_COLLECTION_SELECT
    // primitive with collectionName: "characterStyles" + a
    // content-scope binding to appliedCharacterStyle. Validates
    // the §9 ≥2-panels rule for the new primitive.
    id: "paged.character-styles",
    get title() {
      return t(M.characterStyles);
    },
    get tabTitle() {
      return t(M.stylesTab);
    },
    component: CharacterStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  objectStyles: {
    // SDK Phase 5 (v1 sweep) — Object Styles. Element-scope
    // binding to appliedObjectStyle (uses the apply arm shipped
    // with Track A's Task G). collectionName: "objectStyles"
    // routes through the new model accessor.
    id: "paged.object-styles",
    get title() {
      return t(M.objectStyles);
    },
    get tabTitle() {
      return t(M.stylesTab);
    },
    component: ObjectStylesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
} satisfies Record<string, PanelContribution>;
