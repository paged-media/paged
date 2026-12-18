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

// The size of each collected asset (the brief's 21.01): an object's by its
// items' bounds on the page, a page's or artboard's by its trim, in points;
// the pixels a scale makes of it. Read again when the document changes.

import { useEffect, useState } from "react";

import type {
  CanvasClient,
  ElementGeometryItem,
  PageSummary,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { useCanvasClient } from "@paged-media/shell";
import { regionAround } from "@paged-media/plugin-sdk";

import type { Asset } from "../../../asset-export/model";

export interface AssetSize {
  widthPt: number;
  heightPt: number;
}

export interface AssetSizes {
  /** By asset id; an asset whose size could not be read is absent. */
  sizes: ReadonlyMap<string, AssetSize>;
  /** Why the sizes could not be read; null when they were. */
  error: string | null;
}

/** The pixels `size` makes at `scale` (one pixel per point at 1×), as the
 *  snapshot renders it. */
export function pixelsAt(
  size: AssetSize,
  scale: number,
): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(size.widthPt * scale)),
    height: Math.max(1, Math.round(size.heightPt * scale)),
  };
}

/** The sizes of `assets`, in points. */
export async function readAssetSizes(
  client: Pick<CanvasClient, "elementGeometry" | "collection">,
  assets: readonly Asset[],
): Promise<Map<string, AssetSize>> {
  const out = new Map<string, AssetSize>();
  const objects = assets.filter((a) => a.elementIds.length > 0);
  const [geometry, pages] = await Promise.all([
    objects.length > 0
      ? client.elementGeometry(objects.flatMap((a) => a.elementIds))
      : Promise.resolve([] as ElementGeometryItem[]),
    assets.some((a) => a.elementIds.length === 0)
      ? client.collection<PageSummary>("pages")
      : Promise.resolve([] as readonly PageSummary[]),
  ]);
  const key = (id: { kind: string; id: unknown }) =>
    `${id.kind}:${JSON.stringify(id.id)}`;
  for (const a of objects) {
    const mine = new Set(a.elementIds.map(key));
    const items = geometry
      .filter((g) => mine.has(key(g.id)) && g.pageId === a.pageId)
      .map((g) => ({
        bounds: g.bounds as [number, number, number, number],
        itemTransform: g.itemTransform ?? null,
      }));
    if (items.length === 0) continue;
    const box = regionAround(items, 0);
    out.set(a.id, { widthPt: box.width, heightPt: box.height });
  }
  const pageSize = new Map(pages.map((p) => [String(p.selfId), p.sizePt]));
  for (const a of assets) {
    if (a.elementIds.length > 0) continue;
    const size = pageSize.get(a.pageId);
    if (size) out.set(a.id, { widthPt: size[0], heightPt: size[1] });
  }
  return out;
}

/** The sizes of `assets`, read again when the document changes. */
export function useAssetSizes(assets: readonly Asset[]): AssetSizes {
  const client = useCanvasClient();
  const [read, setRead] = useState<AssetSizes>({
    sizes: new Map(),
    error: null,
  });
  // The assets as data: the same assets read once.
  const wanted = JSON.stringify(
    assets.map((a) => ({
      id: a.id,
      kind: a.kind,
      name: a.name,
      pageId: a.pageId,
      elementIds: a.elementIds,
    })),
  );
  useEffect(() => {
    const list = JSON.parse(wanted) as Asset[];
    if (list.length === 0) return;
    let cancelled = false;
    const reread = () => {
      readAssetSizes(client, list).then(
        (sizes) => {
          if (!cancelled) setRead({ sizes, error: null });
        },
        (e: unknown) => {
          if (!cancelled)
            setRead((prev) => ({
              sizes: prev.sizes,
              error: e instanceof Error ? e.message : String(e),
            }));
        },
      );
    };
    reread();
    const off = onDocumentChange(client, reread);
    return () => {
      cancelled = true;
      off();
    };
  }, [client, wanted]);
  return read;
}
