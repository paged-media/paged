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

// The inspector folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { ControlPanel, InfoPanel, InspectorPanel } from "../lazy-panels";
import { PropertiesPanel } from "./properties-panel";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const INSPECTOR_PANELS = {
  inspector: {
    id: "paged.inspector",
    get title() {
      return t(M.inspector);
    },
    component: InspectorPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  info: {
    // SDK Phase 5 (v1 sweep) — read-only document info. Expert
    // leaf wrapping `useDocumentMeta()`. Per the
    // `docs/archive/editor/panel-catalog.md` §6 Tier 5 + §5.6.
    id: "paged.info",
    get title() {
      return t(M.info);
    },
    component: InfoPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
  properties: {
    // SDK Phase 5 (v1 sweep) — Properties context router. Per
    // `docs/archive/editor/panel-catalog.md` §6 Tier 6 — the
    // "Properties" idiom. Composes Object Transform + Stroke
    // (element scope) and Character + Paragraph (content scope)
    // conditionally on selection state.
    id: "paged.properties",
    get title() {
      return t(M.properties);
    },
    component: PropertiesPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  control: {
    // SDK Phase 5 (v1 sweep) — Control bar. Horizontal-strip
    // variant of Properties (same compositions, scrollable row
    // layout). Per `docs/archive/editor/panel-catalog.md` §6
    // Tier 6. Direct Layout 22.05 (editor ADR 1254): Customize quick
    // controls, the bar's own Customize; the finder still answers its
    // former name, Control.
    id: "paged.control",
    get title() {
      return t(M.control);
    },
    get aliases() {
      return [...new Set(["Control", t(M.formerControl)])];
    },
    component: ControlPanel,
    defaultDock: "bottom",
    defaultGroup: "chrome",
  },
} satisfies Record<string, PanelContribution>;
