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

// The pixels an edit would change, drawn before it happens (Direct Layout
// 10.15 and 10.16): a Paint bucket click's region in the colour it fills
// with, a Magic eraser click's as what goes, and what a History brush can
// bring back. The engine says where (`flood_region`, `history_region`).

import type {
  BundleHost,
  Disposable,
  ToolPreviewFill,
  ToolPreviewPath,
} from "@paged-media/plugin-api";

import { imageToPage, type FitTransform } from "./frame-fit";
import type { ImageSession } from "./session";

/** A region of the image, in image px. */
export interface EditRegion {
  /** `[x, y, w, h]`. */
  bounds: [number, number, number, number];
  /** Closed outlines, flat `x, y` pairs; a hole is one of its own. */
  outlines: number[][];
}

/** `region` on the page as one preview path (even-odd, so a hole stays
 *  open), filled where the host can. */
export function regionPreview(
  host: BundleHost,
  fit: FitTransform,
  region: EditRegion,
  fill: ToolPreviewFill,
): ToolPreviewPath {
  const anchors: ToolPreviewPath["anchors"][number][] = [];
  const starts: number[] = [];
  for (const line of region.outlines) {
    if (anchors.length > 0) starts.push(anchors.length);
    for (let i = 0; i + 1 < line.length; i += 2) {
      const p = imageToPage(fit, [line[i]!, line[i + 1]!]);
      anchors.push({ anchor: p, left: p, right: p });
    }
  }
  return {
    pageId: fit.pageId,
    anchors,
    close: true,
    dashed: true,
    ...(starts.length > 0 ? { subpathStarts: starts } : {}),
    ...(host.supports("overlay.fill@1") ? { fill } : {}),
  };
}

/** What the History brushes can bring back, outlined on the image while one
 *  is in hand. */
export function showRecoverable(
  host: BundleHost,
  session: ImageSession,
  fit: FitTransform,
): Disposable | null {
  if (!host.supports("overlay.layers@1")) return null;
  const layer = host.overlay.layer();
  let drawn: EditRegion | null = null;
  const draw = () => {
    const { region } = session.historyReading();
    if (region === drawn) return;
    drawn = region;
    layer.set(region ? [regionPreview(host, fit, region, "region")] : []);
  };
  draw();
  const sub = session.onDidChange(draw);
  return {
    dispose() {
      sub.dispose();
      layer.dispose();
    },
  };
}
