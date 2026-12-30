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

// The PICTURE READS (`host.assets.decodeImage`, extensions ADR 1105, and
// `host.assets.pictureInfo`, engine ADR 1537): both are the engine's own
// reading of the bytes, and null where the host has none.

import type { AssetSurface, PagedEditor } from "@paged-media/plugin-api";

import type { HeadlessCanvasWorker } from "./wasm-loader.js";

/** The two reads over the editor's engine. */
export function pictureDoors(
  getEditor: () => PagedEditor,
): Required<Pick<AssetSurface, "decodeImage" | "pictureInfo">> {
  return {
    async decodeImage(bytes, options) {
      const editor = getEditor();
      const max = options?.maxDimension;
      try {
        const out = await editor.decodeImage?.(
          bytes,
          max !== undefined && max > 0 ? Math.floor(max) : undefined,
          options?.page,
        );
        if (!out) return null;
        const { buffer, byteOffset, byteLength } = out.rgba;
        return {
          width: out.width,
          height: out.height,
          data: new Uint8ClampedArray(buffer, byteOffset, byteLength),
        };
      } catch {
        return null;
      }
    },
    async pictureInfo(bytes, options) {
      try {
        return (await getEditor().pictureInfo?.(bytes, options?.page)) ?? null;
      } catch {
        return null;
      }
    },
  };
}

/** The feature flags of the reads `editor` can answer. */
export function pictureFeatures(editor: PagedEditor): string[] {
  const flags: string[] = [];
  if (typeof editor.decodeImage === "function")
    flags.push("assets.decodeImage@1");
  if (typeof editor.pictureInfo === "function")
    flags.push("assets.pictureInfo@1");
  return flags;
}

/** What the headless editor answers them with: the engine in this process,
 *  as the editor's worker calls it. */
export function pictureReads(
  worker: HeadlessCanvasWorker,
): Pick<PagedEditor, "decodeImage" | "pictureInfo"> {
  return {
    ...(worker.decodeImageDirect && {
      decodeImage: async (bytes, maxDim, page) =>
        worker.decodeImageDirect?.(bytes, maxDim, page) ?? null,
    }),
    ...(worker.pictureInfoDirect && {
      pictureInfo: async (bytes, page) =>
        worker.pictureInfoDirect?.(bytes, page) ?? null,
    }),
  };
}
