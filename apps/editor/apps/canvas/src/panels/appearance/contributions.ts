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

// The appearance folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import { AppearancePanel } from "./appearance-panel";
import { EffectsPanel } from "./effects-panel";
import { PictureAdjustmentsPanel } from "./picture-adjustments-panel";
import { StrokePanel } from "./stroke-panel";
import { TransparencyPanel } from "./transparency-panel";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const APPEARANCE_PANELS = {
  stroke: {
    // SDK Phase 3 — Stroke panel as a declarative composition.
    // Element-scope bindings over existing FrameStrokeWeight +
    // FrameStrokeColor apply arms.
    id: "paged.stroke",
    get title() {
      return t(M.stroke);
    },
    component: StrokePanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  effects: {
    // SDK Phase 5 (named sweep) — Effects (v1 stub). Drop-shadow
    // enabled toggle only; the apply layer materialises a default
    // DropShadowSetting on true. Per-field editors (color,
    // offset, blur) land when their PropertyPaths ship.
    id: "paged.effects",
    get title() {
      return t(M.effects);
    },
    component: EffectsPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  transparency: {
    id: "paged.transparency",
    get title() {
      return t(M.transparency);
    },
    component: TransparencyPanel,
    defaultDock: "right",
    defaultGroup: "properties",
    icon: "panel-transparency",
  },
  appearance: {
    id: "paged.appearance",
    get title() {
      return t(M.appearance);
    },
    component: AppearancePanel,
    defaultDock: "right",
    defaultGroup: "properties",
    icon: "panel-appearance",
  },
  pictureAdjustments: {
    // Engine ADR 1037 — quick picture fixes on a placed image (the image
    // frame's filter stack), in every module's context.
    id: "paged.picture-adjustments",
    get title() {
      return t(M.pictureAdjustments);
    },
    component: PictureAdjustmentsPanel,
    defaultDock: "right",
    defaultGroup: "inspector",
  },
} satisfies Record<string, PanelContribution>;
