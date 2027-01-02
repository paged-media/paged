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

// Image ▸ Color mode and proof ▸ depth and colour mode (image ADRs 479 and
// 484): each converts the whole layer stack in place, as one undo step.

import { t } from "@paged-media/strings";

import type { ImageEngine } from "./engine";
import type { ImageSession, ImageSessionState, SourceImage } from "./session";
import { S } from "./session-status";
import type { ColorModeName } from "./mode-engine";

export interface ModeVerbsCtx {
  state: ImageSessionState;
  emit(): void;
  setStatus(s: string): void;
  engine(): ImageEngine | null;
  isOpen(src: SourceImage): boolean;
  discardStroke(): void;
  refreshLayers(): void;
  /** The conversion changed the image: an edit, and new tiles. */
  pixelsChanged(): void;
  /** Show it in the frame. */
  redisplay(): Promise<boolean>;
  profileBytes(): Uint8Array | null;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Each colour mode's name, as the status line says it. */
const MODE_NAME: Record<ColorModeName, string> = {
  gray: S.modeNameGray,
  rgb: S.modeNameRgb,
  cmyk: S.modeNameCmyk,
  lab: S.modeNameLab,
  indexed: S.modeNameIndexed,
  multichannel: S.modeNameMultichannel,
  duotone: S.modeNameDuotone,
};
export const modeLabel = (m: ColorModeName): string => t(MODE_NAME[m]);

export function createModeVerbs(
  ctx: ModeVerbsCtx,
): Pick<ImageSession, "setBits" | "setIndexedColor" | "setColorMode"> {
  const { state, setStatus } = ctx;

  /** Convert with `run`, which answers whether anything changed, and say
   *  `done`. False when nothing changed or it could not. */
  const convert = async (
    what: string,
    run: (engine: ImageEngine, handle: number) => Promise<boolean>,
    done: (changed: boolean) => string,
  ): Promise<boolean> => {
    const src = state.source;
    const engine = ctx.engine();
    if (!src || !engine) {
      setStatus(t(S.nothingIngestedIngestAPlacedImage));
      return false;
    }
    ctx.discardStroke();
    let changed: boolean;
    try {
      engine.layersOpen(src.handle);
      changed = await run(engine, src.handle);
    } catch (err) {
      setStatus(t(S.whatFailed, { what, error: errText(err) }));
      ctx.emit();
      return false;
    }
    if (!ctx.isOpen(src)) return false;
    ctx.refreshLayers();
    if (changed) {
      ctx.pixelsChanged();
      if (src.elementId) await ctx.redisplay();
    }
    setStatus(done(changed));
    ctx.emit();
    return changed;
  };

  return {
    setBits: (bits) =>
      convert(
        `${bits} bits`,
        (e, handle) => e.imageSetBits(handle, bits),
        (changed) => t(changed ? S.modeBitsSet : S.modeBitsAlready, { bits }),
      ),

    setIndexedColor: (palette, colours = 256) =>
      convert(
        modeLabel("indexed"),
        (e, handle) => e.imageSetIndexed(handle, palette, colours),
        (changed) => {
          if (state.dialog?.kind === "indexedColor") state.dialog = null;
          const count =
            palette === "web" ? 216 : palette === "adaptive" ? colours : null;
          return changed
            ? t(S.modeIndexedSet, { count: count ?? "≤ 256" })
            : t(S.modeColorAlready, { mode: modeLabel("indexed") });
        },
      ),

    setColorMode(mode) {
      const profile = mode === "cmyk" ? ctx.profileBytes() : null;
      return convert(
        modeLabel(mode),
        (e, handle) => e.imageSetMode(handle, mode, profile),
        (changed) =>
          mode === "cmyk" && !profile
            ? t(S.modeCmykNoProfile)
            : t(changed ? S.modeColorSet : S.modeColorAlready, {
                mode: modeLabel(mode),
              }),
      );
    },
  };
}
