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

// The fills and strokes of an item as the engine stores them, and the stack an
// older Draw kept beside an item, for specs that need one to begin with.

import type { BundleHost, ElementId, Mutation } from "@paged-media/plugin-api";

/** One entry of `frameAppearance`; `frameFill` and `frameStroke` are the
 *  item's own fill and stroke. */
export interface PaintLayer {
  kind: "fill" | "stroke" | "frameFill" | "frameStroke";
  color?: string;
  tint?: number;
  opacityPct?: number;
  blendMode?: string;
  weight?: number;
}

export const layersMutation = (
  id: ElementId,
  layers: readonly PaintLayer[],
): Mutation =>
  ({
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "frameAppearance",
      value: { type: "appearance", value: { layers: [...layers] } },
    },
  }) as Mutation;

export async function layersOf(
  host: BundleHost,
  id: ElementId,
): Promise<PaintLayer[]> {
  const props = await host.document.elementProperties(id);
  const row = props?.entries.find((e) => e.path === "frameAppearance");
  const value = row?.value as { value?: { layers?: PaintLayer[] } } | undefined;
  return value?.value?.layers ?? [];
}

export interface OldStack {
  fills: {
    color: string;
    tint?: number;
    opacity?: number;
    blendMode?: string;
  }[];
  strokes: {
    color: string;
    weight: number;
    opacity?: number;
    blendMode?: string;
  }[];
}

/** Leave `stack` on `id` the way an older Draw did: in the item's label, with
 *  the last fill and stroke painted on the item. */
export async function leaveOldStack(
  host: BundleHost,
  id: ElementId,
  stack: OldStack,
): Promise<void> {
  const env = await host.document.getMetadata(id);
  const [fill, stroke] = [stack.fills.at(-1), stack.strokes.at(-1)];
  const set = (path: string, type: string, value: unknown) => ({
    op: "setElementProperty",
    args: { elementId: id, path, value: { type, value } },
  });
  const out = await host.document.mutate({
    op: "batch",
    args: {
      ops: [
        ...(fill ? [set("frameFillColor", "colorRef", fill.color)] : []),
        ...(fill?.tint === undefined
          ? []
          : [set("frameFillTint", "length", fill.tint)]),
        ...(stroke
          ? [
              set("frameStrokeColor", "colorRef", stroke.color),
              set("frameStrokeWeight", "length", stroke.weight),
            ]
          : []),
        {
          op: "setPluginMetadata",
          args: {
            elementId: id,
            key: "x-paged:media.paged.draw",
            value: JSON.stringify({
              v: 1,
              data: { ...(env?.data ?? {}), appearance: stack },
            }),
            caller: "media.paged.draw",
          },
        },
      ],
    },
  } as Mutation);
  if (!out.applied) throw new Error(JSON.stringify(out.error));
}
