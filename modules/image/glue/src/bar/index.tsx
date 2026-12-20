/*
 * This file is part of paged (https://paged.media).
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

// THE IMAGE BAR (Direct Layout, editor ADR 1254): the raster context's
// controls, scoped to the image's edit context and its tools. The Target
// leads every one of them (`panels/edit-kind-group.tsx`); the tool in
// hand's options follow it (editor ADR 1255); then these:
//
//   · selection-bar  09.48 selection tools, 09.49 Move
//   · pixels-bar     10.14 the Pixels and crop header (layer, selected
//                    bounds, output size)
//   · landing-bar    10.15, 10.16, 10.20 what the painting, erasing, filling
//                    and shape tools land on (layer, history source, colour)
//   · crop-bar       09.50 Perspective Crop
//   · paint-bar      09.51 preset, 09.52 mask, 09.54 clone, 09.55 retouching
//   · adjust-bar     09.53 a Curves layer
//   · path-bar       09.56 image paths
//
// Image type (09.57) is the Target's: a type layer reads "Image type"
// ahead of the type tool's options.

import type {
  BundleHost,
  ControlContribution,
  ControlGroupContribution,
  Disposable,
} from "@paged-media/plugin-api";

import type { PerspectiveCropMachine } from "../perspective-crop-tool";
import type { ImageSession } from "../session";
import { adjustBar } from "./adjust-bar";
import { cropBar } from "./crop-bar";
import { landingBar } from "./landing-bar";
import { paintBar } from "./paint-bar";
import { pathBar } from "./path-bar";
import { pixelsBar } from "./pixels-bar";
import { selectionBar } from "./selection-bar";

/** Every group and control of the image bar. */
export function imageBar(
  host: BundleHost,
  session: ImageSession,
  panelId: string,
  crop: PerspectiveCropMachine,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const parts = [
    selectionBar(host, session, panelId),
    pixelsBar(session, crop),
    landingBar(host, session),
    cropBar(session, crop),
    paintBar(host, session),
    adjustBar(host, session),
    pathBar(session),
  ];
  return {
    groups: parts.flatMap((p) => p.groups),
    controls: parts.flatMap((p) => p.controls),
  };
}

/** Register the image bar; null where the host has no control door. */
export function contributeImageBar(
  host: BundleHost,
  session: ImageSession,
  panelId: string,
  crop: PerspectiveCropMachine,
): Disposable | null {
  if (!host.supports("contribute.control@1")) return null;
  const { groups, controls } = imageBar(host, session, panelId, crop);
  const subs = [
    ...groups.map((g) => host.contribute.controlGroup(g)),
    ...controls.map((c) => host.contribute.control(c)),
  ];
  return { dispose: () => subs.forEach((s) => s.dispose()) };
}
