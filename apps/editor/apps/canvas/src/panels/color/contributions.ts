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

// The color folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { ColorPanel } from "./color-panel";
import { InkManagerPanel } from "./ink-manager-panel";
import { SwatchesPanel } from "./swatches-panel";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const COLOR_PANELS = {
  inkManager: {
    id: "paged.ink-manager",
    get title() {
      return t(M.inkManager);
    },
    component: InkManagerPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  swatches: {
    // The Swatches browser (Direct Layout 19.10, 19.03, 19.02, 19.09):
    // groups are its sections, a group's details and a swatch's
    // Definition its drawers. The Color groups, Color group options and
    // Swatch options panels it replaced are retired by id
    // (`deprecated-ids.json`); the finder knows their names.
    id: "paged.swatches",
    get title() {
      return t(M.swatches);
    },
    get aliases() {
      return [
        ...new Set([
          "Color groups",
          "Color group options",
          "Swatch options",
          t(M.colorGroups),
          t(M.colorGroupOptions),
          t(M.swatchOptions),
        ]),
      ];
    },
    component: SwatchesPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  color: {
    // The Fill and stroke picker (Direct Layout 19.01, 19.05, 19.06,
    // 19.07): the colour destination, then the Color, Harmony and
    // Gradients tabs, a gradient's shared definition a drawer of the
    // last. The Color wheel, Gradients and Gradient options panels it
    // replaced are retired by id (`deprecated-ids.json`); the finder
    // knows their names.
    id: "paged.color",
    get title() {
      return t(M.color);
    },
    get aliases() {
      return [
        ...new Set([
          "Fill and stroke",
          "Color wheel",
          "Harmony",
          "Gradients",
          "Gradient options",
          t(M.colorWheel),
          t(M.gradients),
          t(M.gradientOptions),
        ]),
      ];
    },
    component: ColorPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
} satisfies Record<string, PanelContribution>;
