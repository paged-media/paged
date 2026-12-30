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

// RASTERIZE — Draw ▸ Rasterize… (Illustrator's Rasterize): the selection
// becomes one picture of itself at a chosen resolution, over a transparent or
// white ground.
//
// The engine draws the pixels (`rasterizeElements`, plugin-sdk, over
// `render.snapshot@2`, extensions ADR 338): exactly the selected items with
// their effects, cropped to what they draw. It then puts the picture in their
// place (`replaceWithPicture`, engine ADR 1558), at the topmost one's depth,
// in one undo step.
//
// Refused with the reason: an empty selection, items on more than one page or
// on the pasteboard (a snapshot is a page's), a selection that draws nothing.

import type {
  BundleHost,
  Disposable,
  ElementId,
} from "@paged-media/plugin-api";
import { dataUrl } from "@paged-media/helpers";
import { rasterizeElements } from "@paged-media/plugin-sdk";

import { registerCommand } from "../command-registry";
import { defineMessages, t } from "@paged-media/strings";
import { hostHere } from "../open-document";
import { draw, sayRefused } from "./drawing";

const M = defineMessages("draw.rasterize", {
  title: "Object: Rasterize",
  action: "rasterize the artwork",
});

export const RASTERIZE_COMMAND_ID = "media.paged.draw.command.rasterize";

export type RasterizeBackground = "transparent" | "paper";
export const RASTERIZE_BACKGROUNDS: readonly RasterizeBackground[] = [
  "transparent",
  "paper",
];

/** The two parameters, Illustrator's Resolution and Background. */
export interface RasterizeParams {
  /** Pixels per inch, 1 to 2400. */
  ppi: number;
  background: RasterizeBackground;
  /** Leave the editable artwork in place under the image (Direct Layout
   *  24.09, "Keep original"). */
  keepOriginal: boolean;
}

/** Illustrator's "High (300 ppi)" on a transparent ground. */
export const RASTERIZE_DEFAULTS: RasterizeParams = {
  ppi: 300,
  background: "transparent",
  keepOriginal: false,
};

export const MIN_RASTERIZE_PPI = 1;
export const MAX_RASTERIZE_PPI = 2400;

/** Whatever `raw` is, as complete parameters: a ppi clamped to 1–2400
 *  (rounded to a whole number), anything unreadable its default. Pure. */
export function rasterizeParamsFrom(raw: unknown): RasterizeParams {
  const r =
    raw !== null && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : {};
  const ppi =
    typeof r.ppi === "number" && Number.isFinite(r.ppi)
      ? Math.min(
          MAX_RASTERIZE_PPI,
          Math.max(MIN_RASTERIZE_PPI, Math.round(r.ppi)),
        )
      : RASTERIZE_DEFAULTS.ppi;
  const background = RASTERIZE_BACKGROUNDS.includes(
    r.background as RasterizeBackground,
  )
    ? (r.background as RasterizeBackground)
    : RASTERIZE_DEFAULTS.background;
  return { ppi, background, keepOriginal: r.keepOriginal === true };
}

/** `bytes` as a `data:image/png;base64,` URI (chunked: a large PNG would
 *  overflow `String.fromCharCode`'s argument list). Pure. */
export function pngDataUri(bytes: Uint8Array): string {
  return dataUrl("image/png", bytes);
}

/** Rasterize the selection with `params`. Answers the new image frame, or
 *  null when nothing was changed (the reason is logged). */
export async function applyRasterize(
  host: BundleHost,
  params?: Partial<RasterizeParams>,
): Promise<ElementId | null> {
  host = hostHere(host);
  const { ppi, background, keepOriginal } = rasterizeParamsFrom(params);
  const items = host.selection.get();
  const refuse = (why: string) => {
    sayRefused(host, RASTERIZE_COMMAND_ID, t(M.action), why);
    return null;
  };
  if (items.length === 0)
    return refuse("select the objects to rasterize first");
  const pixels = await rasterizeElements(host, items, {
    ppi,
    background,
    format: "png",
  });
  if (!pixels)
    return refuse(
      "the selection could not be drawn: it must be on one page (not the pasteboard) and draw something",
    );
  const done = await draw(host, {
    op: "replaceWithPicture",
    args: {
      page: pixels.pageId,
      items,
      bounds: pixels.bounds,
      uri: pngDataUri(pixels.png),
      keep: keepOriginal,
    },
  });
  if (!done.done) return refuse(done.why);
  const image = done.made[0] ?? null;
  if (image) await host.selection.set([image]);
  host.log.info(
    `${RASTERIZE_COMMAND_ID}: ${items.length} object(s) → ${pixels.widthPx}×${pixels.heightPx} px at ${ppi} ppi`,
  );
  return image;
}

/** Register the bare command: run with a payload it rasterizes with it,
 *  run bare (the palette, a keybinding) with the last-used values. */
export function contributeRasterizeCommand(
  host: BundleHost,
  lastUsed: () => RasterizeParams = () => RASTERIZE_DEFAULTS,
): Disposable {
  const sub = registerCommand(host, {
    id: RASTERIZE_COMMAND_ID,
    title: M.title,
    category: "Image",
    handler: (_paged, payload) =>
      applyRasterize(host, (payload as Partial<RasterizeParams>) ?? lastUsed()),
  });
  return { dispose: () => sub.dispose() };
}
