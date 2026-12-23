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

// A COMPLETE COPY of a drawn object (draw ADR 376), the one way Repeat and
// Pattern place their copies: the engine's own `duplicateElements`, named,
// put in its place by its stored transform, with Draw's links of the source
// taken off. A copy built property by property loses what nobody listed.
//
// What it cannot copy is said BEFORE anything is written, item by item: a
// repeat without its text is not the repeat that was asked for.

import type {
  BundleHost,
  ElementId,
  MutationInput,
  PluginMetadataEnvelope,
  SceneTreeNode,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";
import {
  affineTranslate,
  composeAffine,
  type Affine,
} from "@paged-media/vector-geometry";

import { linkIndex } from "../link-index";
import {
  SPREAD_ORIGIN,
  storedTransformOf,
  type PageOrigin,
} from "../page-origin";
import { bindCreatedMutationFor, handleElementId } from "./batch-handles";
import { stampDrawMetadata } from "./draw-metadata";

const M = defineMessages("draw.completeCopy", {
  refused:
    "The copies could not be placed here. Objects of one repeat or pattern must be in the same group, and a clipped repeat cannot be made inside a group. Nothing was changed.",
  cannot: "These objects cannot be copied here: {items}. Nothing was changed.",
  textFrame: "{name} (text; convert it to outlines first)",
  group: "{name} (a group; ungroup it first)",
  clipPath: "{name} (a clipping path)",
  other: "{name} (not a shape or a picture)",
  gradient: "{name} (a gradient)",
  layers: "{name} (several fills or strokes)",
  look: "{name} (a picture, an effect or transparency)",
});

type StringId = Extract<ElementId, { id: string }>;

/** Why an item cannot be part of the result. */
export interface NotCopied {
  id: ElementId;
  why:
    | "textFrame"
    | "group"
    | "clipPath"
    | "other"
    | "gradient"
    | "layers"
    | "look";
}

const COPIED: ReadonlySet<string> = new Set([
  "polygon",
  "rectangle",
  "oval",
  "graphicLine",
]);

/** The items of `ids` no complete copy can be made of. A clipping path is
 *  one: a copy above it would clip its group in its place. */
export async function notCopied(
  host: BundleHost,
  ids: readonly ElementId[],
): Promise<NotCopied[]> {
  const clipping = new Set<string>();
  const walk = (nodes: readonly SceneTreeNode[]): void => {
    for (const n of nodes) {
      const top = n.clip ? n.children?.at(-1)?.id : null;
      if (top) clipping.add(`${top.kind}:${String(top.id)}`);
      walk(n.children ?? []);
    }
  };
  walk(
    await linkIndex(host)
      .tree()
      .catch(() => []),
  );
  return ids.flatMap((id): NotCopied[] => {
    if (id.kind === "textFrame" || id.kind === "group")
      return [{ id, why: id.kind }];
    if (!COPIED.has(id.kind)) return [{ id, why: "other" }];
    return clipping.has(`${id.kind}:${String(id.id)}`)
      ? [{ id, why: "clipPath" }]
      : [];
  });
}

/** Say which items stop `action`, by the names the Layers panel shows. */
export async function reportNotCopied(
  host: BundleHost,
  action: string,
  items: readonly NotCopied[],
): Promise<void> {
  const names = new Map<string, string>();
  const walk = (nodes: readonly SceneTreeNode[]): void => {
    for (const n of nodes) {
      if (n.id) names.set(`${n.id.kind}:${String(n.id.id)}`, n.label);
      walk(n.children ?? []);
    }
  };
  walk(
    await linkIndex(host)
      .tree()
      .catch(() => []),
  );
  const list = items
    .map(({ id, why }) =>
      t(M[why], {
        name: names.get(`${id.kind}:${String(id.id)}`) ?? String(id.id),
      }),
    )
    .join(", ");
  const reason = t(M.cannot, { items: list });
  host.log.warn(`${action}: ${reason}`);
  if (!host.supports("notify@1")) return;
  host.notify({ action, outcome: "blocked", reason, documentChanged: false });
}

/** The engine refused the build: say so. */
export function reportRefusedBuild(host: BundleHost, action: string): void {
  if (!host.supports("notify@1")) return;
  host.notify({
    action,
    outcome: "blocked",
    reason: t(M.refused),
    documentChanged: false,
  });
}

/** What a copy keeps of its source's envelope: its look (the graphic style
 *  it follows), never the source's part in a recipe. */
function lookOf(
  envelope: PluginMetadataEnvelope | null,
): Record<string, unknown> {
  const style = envelope?.data.graphicStyle;
  return style === undefined ? {} : { graphicStyle: style };
}

/**
 * The ops of one copy of `source`, named `handle`: moved by `move` (PAGE
 * space of a page whose origin is `pageOrigin`), carrying `link` in Draw's
 * envelope. It lands right above its source.
 */
export function completeCopyOps(args: {
  source: ElementId;
  /** The source's transform as the geometry door answers it (page space). */
  transform: Affine | null;
  envelope: PluginMetadataEnvelope | null;
  move: Affine;
  pageOrigin?: PageOrigin;
  handle: string;
  link: Record<string, unknown>;
}): MutationInput[] {
  const id = handleElementId(args.handle, args.source.kind as StringId["kind"]);
  const placed = storedTransformOf(
    composeAffine(args.move, args.transform ?? affineTranslate(0, 0)),
    args.pageOrigin ?? SPREAD_ORIGIN,
  )!;
  return [
    {
      op: "duplicateElements",
      args: { elementIds: [args.source], offset: [0, 0] },
    },
    bindCreatedMutationFor(args.handle),
    {
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "frameTransform",
        value: {
          type: "transform",
          value: [...placed] as [
            number,
            number,
            number,
            number,
            number,
            number,
          ],
        },
      },
    },
    stampDrawMetadata(id, {
      v: 1,
      data: { ...lookOf(args.envelope), ...args.link },
    }),
  ];
}

/** Bring `ids` to the front of their siblings, one after the other: the
 *  copies of one generation in the order they are named, over the sources. */
export const inOrderOps = (ids: readonly ElementId[]): MutationInput[] =>
  ids.map((elementId) => ({
    op: "reorderElement",
    args: { elementId, to: "front" },
  }));
