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

// The geometry folder's panels, as registry entries. `BUILT_IN_PANELS`
// (../built-in-panels.tsx) lists them, with every other folder's, in
// the order the editor registers them.

import type { PanelContribution } from "@paged-media/shell";
import {
  AlignPanel,
  AnchoredPanel,
  FrameFittingPanel,
  ObjectTransformPanel,
  PathfinderPanel,
} from "../lazy-panels";
import { t } from "@paged-media/strings";
import { M } from "../panel-titles";

export const GEOMETRY_PANELS = {
  align: {
    // SDK Phase 5 (v1 sweep) — Align palette. Reads element
    // selection + each frame's bounds, dispatches N SetProperty
    // mutations to align. v1 limitation: each frame is its own
    // undo entry (wire-level Batch lands as a follow-up).
    id: "paged.align",
    get title() {
      return t(M.align);
    },
    component: AlignPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  pathfinder: {
    // Pathfinder: Combine (four shape modes previewed on the shapes,
    // the region verbs as a gallery), Edit path, Convert (Direct Layout
    // 18.19).
    id: "paged.pathfinder",
    get title() {
      return t(M.pathfinder);
    },
    component: PathfinderPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  objectTransform: {
    // SDK Phase 3 — Object/Transform panel. Element-scope bindings
    // over FrameBounds + FrameOpacity. Direct Layout 18.16: titled
    // Transform; the finder still answers its former name, Object.
    id: "paged.object-transform",
    get title() {
      return t(M.objectTransform);
    },
    get aliases() {
      return [...new Set(["Object", t(M.formerObjectTransform)])];
    },
    component: ObjectTransformPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  frameFitting: {
    // SDK Phase 5 (v1 sweep) — Frame Fitting. Rectangle-only.
    // Two rows on the shared Option<FrameFittingOption> field
    // (type toggle-group + crops bounds). Apply arms preserve
    // the unset half.
    id: "paged.frame-fitting",
    get title() {
      return t(M.frameFitting);
    },
    component: FrameFittingPanel,
    defaultDock: "right",
    defaultGroup: "properties",
  },
  anchored: {
    // W2.12 — LIVE: anchored-object position controls for a frame
    // anchored into a text story (the W1.16 AnchoredObjectSetting
    // surface). Non-anchored selection states it honestly.
    id: "paged.anchored",
    get title() {
      return t(M.anchored);
    },
    component: AnchoredPanel,
    defaultDock: "right",
    defaultGroup: "object",
    icon: "ui-pin",
  },
} satisfies Record<string, PanelContribution>;
