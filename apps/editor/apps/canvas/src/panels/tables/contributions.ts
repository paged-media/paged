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

// The tables folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { TablePanel } from "../lazy-panels";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const TABLES_PANELS = {
  table: {
    // W3.A2 — LIVE Table panel: cell fill/insets/vert-justify/applied
    // styles + table style + row-height/col-width + insert/delete
    // row/column, driven by the table cell selection. Cell text edit
    // and row/col counts remain engine-v1 gaps (noted in-panel).
    id: "paged.table",
    get title() {
      return t(M.table);
    },
    component: TablePanel,
    defaultDock: "right",
    defaultGroup: "text",
    icon: "panel-table-styles",
  },
} satisfies Record<string, PanelContribution>;
