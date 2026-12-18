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
import { ThemePanel } from "../lazy-panels";
import { ColorPanel } from "./color-panel";
import { ColorSettingsPanel } from "./color-settings-panel";
import { ColorWheelPanel } from "./color-wheel-panel";
import { GradientsPanel } from "./gradients-panel";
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
  theme: {
    id: "paged.theme",
    get title() {
      return t(M.theme);
    },
    component: ThemePanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  colorSettings: {
    id: "paged.color-settings",
    get title() {
      return t(M.colorSettings);
    },
    component: ColorSettingsPanel,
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
    // SDK Phase 5 (v1 sweep) — Color editor. Fill swatch picker
    // + fill tint scrub. Complements Swatches (the palette
    // browser) per `docs/archive/editor/panel-catalog.md` §6
    // Tier 2b. CMYK/RGB sliders are v2.
    id: "paged.color",
    get title() {
      return t(M.color);
    },
    component: ColorPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
  colorWheel: {
    // Panel-gallery pass — the colour wheel (brand kit
    // color-wheel.jsx, fully live). HSV wheel + value track,
    // HEX/RGB/CMYK/HSL synced fields, colour-theory harmonies;
    // "Add to Swatches" lands the palette as real swatches via
    // one batched createSwatch (single undo). Also reachable
    // from the Color panel.
    id: "paged.color-wheel",
    get title() {
      return t(M.colorWheel);
    },
    component: ColorWheelPanel,
    defaultDock: "right",
    defaultGroup: "styles",
    icon: "panel-color",
  },
  gradients: {
    // SDK Phase 5 (v1 sweep) — Gradients. Direct twin of Swatches
    // but reading documentCollection:gradients. Both gradients
    // and swatches commit through the same FrameFillColor apply
    // arm (Value::ColorRef payload carrying either a Swatch or
    // Gradient self_id).
    id: "paged.gradients",
    get title() {
      return t(M.gradients);
    },
    component: GradientsPanel,
    defaultDock: "right",
    defaultGroup: "styles",
  },
} satisfies Record<string, PanelContribution>;
