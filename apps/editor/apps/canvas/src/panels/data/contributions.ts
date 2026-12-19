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

// The data folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import {
  DataGridPanel,
  DataPanel,
  DataSourcePanel,
  TemplateFormPanel,
  TemplatePanel,
} from "../lazy-panels";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const DATA_PANELS = {
  // The template form (docs/composable-editor.md §7.10): the fields a
  // filler fills in. The fill presets put it in the inspector slot.
  templateForm: {
    id: "paged.template.form",
    get title() {
      return t(M.templateForm);
    },
    component: TemplateFormPanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "panel-properties",
  },
  // The Template panel (plan F1, F2): an author makes fields, sets what a
  // filler may do, and previews the template as a filler.
  template: {
    id: "paged.template",
    get title() {
      return t(M.template);
    },
    component: TemplatePanel,
    defaultDock: "right",
    defaultGroup: "cockpit",
    icon: "panel-properties",
  },
  dataSource: {
    // U8 — the LIVE paged.data plugin panels own the data surface;
    // this built-in stays only as the honest data-suite seam, titled
    // so it can't be mistaken for the live plugin panel.
    id: "paged.data-source",
    get title() {
      return t(M.dataSource);
    },
    component: DataSourcePanel,
    defaultDock: "left",
    defaultGroup: "cockpit",
    icon: "ui-database",
    // No longer OFFERED in Window: "not connected" / "coming soon" beside
    // the live Data sources panel read as a second, broken data surface.
    // Still registered and openable (specs, the palette).
    devOnly: true,
  },
  dataGrid: {
    id: "paged.data-grid",
    get title() {
      return t(M.dataGrid);
    },
    component: DataGridPanel,
    defaultDock: "center",
    defaultGroup: "cockpit",
    icon: "ui-bolt",
    // Direct Layout 23.02: a page's generated objects followed back to
    // their record by the provenance the merge stored. A development
    // surface, as the data suite is.
    devOnly: true,
  },
  data: {
    // Editor ADR 291 — the document's data as a grid (data@1): tabs per
    // table, sort, filter, group, the fields bindings read; a first-run
    // guide while there is none.
    id: "paged.data",
    get title() {
      return t(M.data);
    },
    // Its former name, in English and the editor's language (Direct
    // Layout PN-2, ADR 1248): the finder still answers it.
    get aliases() {
      return [...new Set(["Data", t(M.formerData)])];
    },
    component: DataPanel,
    defaultDock: "bottom",
    defaultGroup: "console",
  },
} satisfies Record<string, PanelContribution>;
