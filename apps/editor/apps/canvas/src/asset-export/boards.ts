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

// Chosen artboards as files (draw ADR 385): each board cut at its edges and at
// its own size, in the order of the boards. The files are Asset Export's; a
// PDF may hold all of them, a page each.

import { scopeOf, documentTitleOf, type PagedEditor } from "@paged-media/shell";
import type { Artboard } from "@paged-media/tools";

import {
  fileStem,
  INITIAL_ASSET_EXPORT,
  nameClashes,
  planFiles,
  type Asset,
  type AssetExportState,
  assetExportStoreOf,
} from "./model";
import { exportAssets, type AssetExportResult } from "./run";

export type BoardFormat = "svg" | "png" | "pdf";

export interface BoardExport {
  format: BoardFormat;
  /** PNG: pixels to a point. */
  scale: number;
  /** PNG: no white ground. */
  transparent: boolean;
  /** SVG: letters as outlines, or as text. */
  svgText: "outlines" | "text";
  /** PDF: one file, a page for each board. */
  together: boolean;
}

export const BOARD_EXPORT: BoardExport = {
  format: "svg",
  scale: 1,
  transparent: false,
  svgText: "outlines",
  together: true,
};

const assetsOf = (boards: readonly Artboard[]): Asset[] =>
  boards.map((b) => ({
    id: b.pageId,
    kind: "artboard",
    name: b.name,
    pageId: b.pageId,
    elementIds: [],
  }));

function stateOf(paged: PagedEditor, how: BoardExport): AssetExportState {
  return {
    ...INITIAL_ASSET_EXPORT,
    quality: assetExportStoreOf(scopeOf(paged)).get().quality,
    settings: [
      { id: "board", scale: how.scale, suffix: "", format: how.format },
    ],
    transparentPages: how.transparent,
  };
}

/** The names two of the boards would both be written under. */
export function boardClashes(
  paged: PagedEditor,
  boards: readonly Artboard[],
  how: BoardExport,
): string[] {
  if (how.format === "pdf" && how.together) return [];
  const plan = planFiles(assetsOf(boards), stateOf(paged, how).settings);
  return nameClashes(plan).map((c) => c.fileName);
}

/** The files of `boards`, made and not yet written. */
export async function makeBoardFiles(
  paged: PagedEditor,
  boards: readonly Artboard[],
  how: BoardExport,
): Promise<AssetExportResult> {
  const pageIds = (paged.document.handle?.pageIds ?? []).map(String);
  if (how.format !== "pdf" || !how.together)
    return exportAssets(
      { client: paged.client, pageIds, svgText: how.svgText },
      stateOf(paged, how),
      assetsOf(boards),
    );
  const title = documentTitleOf(null, paged.document.sourceName);
  const fileName = `${fileStem(title)}.pdf`;
  const { bytes } = await paged.client.exportPdf({
    pages: boards.map((b) => pageIds.indexOf(b.pageId)),
    title,
  });
  return {
    files: [{ fileName, bytes, mimeType: "application/pdf" }],
    problems: [],
    svgLosses: [],
  };
}
