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

// The view folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { ZoomNavigatorPanel } from "./zoom-navigator-panel";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const VIEW_PANELS = {
  navigator: {
    // WP4.5 — the zoom proxy (a view of the page with the view rectangle;
    // drag to pan, zoom slider / field / buttons). `paged.pages` is the
    // page list, which this repository called "navigator" before.
    id: "paged.navigator",
    get title() {
      return t(M.navigator);
    },
    // Its former name, in English and the editor's language (Direct
    // Layout PN-2, ADR 1248): the finder still answers it.
    get aliases() {
      return [...new Set(["Navigator", t(M.formerNavigator)])];
    },
    component: ZoomNavigatorPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
} satisfies Record<string, PanelContribution>;
