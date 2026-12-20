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

// The two tools that flood a region with one click: the Paint bucket fills
// it with the foreground, the Magic eraser clears it (Direct Layout 10.16).
// With the pointer at rest over the image the region the click would take is
// drawn first: the bucket's in the colour it fills with (a mask takes the
// colour's grey), the eraser's as what goes.

import type {
  BundleHost,
  CanvasPointerEvent,
  GestureHandler,
  ToolPreviewFill,
} from "@paged-media/plugin-api";

import { toHex } from "./color-state";
import { regionPreview } from "./edit-region";
import { pageToImage, resolveFrameFit, type FitTransform } from "./frame-fit";
import { fillColors } from "./landing";
import type { ImageSession } from "./session";

type FloodTool = "bucket" | "magicEraser";

/** The pointer rests this long before the flood under it is worked out. */
export const REST_MS = 120;
/** Past this many pixels a flood costs more than a pause in the pointer
 *  hides, and the click is made unseen. */
const MAX_PREVIEW_PIXELS = 24_000_000;

function makeFloodGesture(
  host: BundleHost,
  session: ImageSession,
  tool: FloodTool,
): GestureHandler {
  let fit: FitTransform | null = null;
  let rest: ReturnType<typeof setTimeout> | null = null;
  let shown = false;
  const clear = () => {
    if (rest !== null) clearTimeout(rest);
    rest = null;
    if (shown) host.overlay.setToolPreview(null);
    shown = false;
  };
  const preview = (at: [number, number]) => {
    const src = session.state().source;
    if (!fit || !src || src.width * src.height > MAX_PREVIEW_PIXELS) return;
    const region = session.clickRegion(tool, at);
    if (!region) return;
    const fill =
      tool === "bucket"
        ? (toHex([...fillColors(session).fg, 1]) as ToolPreviewFill)
        : "remove";
    shown = true;
    host.overlay.setToolPreview(regionPreview(host, fit, region, fill));
  };
  return {
    onActivate() {
      void resolveFrameFit(host, session.state().source, tool).then((f) => {
        fit = f;
      });
    },
    onDeactivate() {
      clear();
      fit = null;
    },
    onPointerDown(e: CanvasPointerEvent) {
      clear();
      if (!fit || !e.pagePoint) return;
      const at = pageToImage(fit, e.pagePoint);
      // An armed Curves eyedropper takes the click.
      if (session.takeCurvesPick(at)) return;
      // Alt-click samples, as with every paint tool.
      if (e.modifiers.alt) session.sampleColor(at, 3);
      else if (tool === "bucket") void session.bucketFill(at);
      else void session.magicErase(at);
    },
    onPointerMove(e: CanvasPointerEvent) {
      clear();
      if (!fit || !e.pagePoint || e.modifiers.alt) return;
      const at = pageToImage(fit, e.pagePoint);
      rest = setTimeout(() => {
        rest = null;
        preview(at);
      }, REST_MS);
    },
    onPointerUp() {},
  };
}

export const makeBucketGesture = (host: BundleHost, session: ImageSession) =>
  makeFloodGesture(host, session, "bucket");
export const makeMagicEraserGesture = (
  host: BundleHost,
  session: ImageSession,
) => makeFloodGesture(host, session, "magicEraser");
