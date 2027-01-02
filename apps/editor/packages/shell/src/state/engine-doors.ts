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

// The part of the editor handle that is its engine client's: measuring,
// scene layers, container parts, pictures and the binary commit lane. The
// handle on screen has the active document's; a plugin door kept on
// another open document (editor ADR 1250) has that document's.

import type { CanvasClient } from "@paged-media/client";

import type { PagedEditor } from "./paged-editor";

export type EngineDoors = Pick<
  PagedEditor,
  | "text"
  | "sceneLayers"
  | "viewSurfaces"
  | "parts"
  | "decodeImage"
  | "pictureInfo"
  | "mutateWithBytes"
  | "amendWithBytes"
  | "images"
>;

export function engineDoorsOf(client: CanvasClient): EngineDoors {
  return {
    text: {
      measure: (family, style, str, sizePt) =>
        client.measureText(family, style, str, sizePt),
      measureMany: (family, style, texts, sizePt) =>
        client.measureTexts(family, style, texts, sizePt),
    },
    sceneLayers: {
      submit: (elementId, layer, caller) =>
        client.submitSceneLayer(elementId, layer, caller),
      clear: (elementId) => client.clearSceneLayer(elementId),
      submitImage: async (elementId, image, caller, transfer) => {
        await client.submitSceneImageBinary(elementId, image, caller, transfer);
      },
      submitImageTiles: async (elementId, tiles, caller, transfer) => {
        await client.submitSceneImageTilesBinary(
          elementId,
          tiles,
          caller,
          transfer,
        );
      },
    },
    viewSurfaces: {
      open: (canvas, options) => client.openView(canvas, options),
      pdf: (options) => client.openViewPdf(options),
    },
    parts: {
      write: (path, bytes, caller) =>
        client.writePagedPartBinary(path, bytes, caller),
      read: (path) => client.readPagedPartBinary(path),
      delete: (path, caller) => client.deletePagedPart(path, caller),
    },
    decodeImage: (bytes, maxDim, page) =>
      client.decodeImageBinary(bytes, maxDim, page),
    pictureInfo: (bytes, page) => client.pictureInfoBinary(bytes, page),
    mutateWithBytes: (mutation, bytes, transfer) =>
      client.mutateWithBytes(mutation, bytes, transfer),
    amendWithBytes: (appliedSeq, mutation, bytes, transfer) =>
      client.amendWithBytes(appliedSeq, mutation, bytes, transfer),
    images: {
      claim: (claim) => client.claimImageResource(claim),
      release: (imageId) => client.releaseImageResource(imageId),
      submitTiles: (imageId, level, tiles, generation) =>
        client.submitResourceTiles(imageId, level, tiles, generation),
      onResourceTilesNeeded: (listener) =>
        client.onResourceTilesNeeded(listener),
    },
  };
}
