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

// WP4.6 — the Layers panel's OBJECTS: the arithmetic and the read behind
// the Layers tree (`layer-tree.tsx`, Direct Layout 15.06): each layer with
// the page items on it, groups nested under their layer, front at top.
//
//   · a drag reorders: onto an item in the same container it takes that
//     item's stacking slot (`reorderElement`, absolute index) — and its
//     layer, when the target is on another one (`itemLayer` on every
//     leaf, IDML's rule: a group has no layer, its members do); onto a
//     layer row it moves to that layer. One batch, one undo step
//     (`dropMutation`).
//   · an item's appearance (opacity, a blend mode, an effect) fills the
//     row's target circle.
//
// The read is the scene tree (`useSceneTree`): stacking order, groups, and
// each item's own layer, name, lock, visibility and effects (engine ADR
// 1583), done only while core answers the layer list (a provider's rows
// are its own realm).
//
// LAYER COLOURS. InDesign gives each new layer the next colour of a fixed
// sequence; the document's own `LayerColor` is not on the wire
// (`LayerSummary` has no colour), so the chip shows that default sequence
// by the layer's position, and says so in its title.

import type {
  ElementId,
  LayerSummary,
  Mutation,
  SceneTreeNode,
} from "@paged-media/client";

import { t } from "@paged-media/strings";
import { STEP } from "../../commands/step-names";

/** InDesign's layer colour sequence (Light Blue, Red, Green, Blue,
 *  Yellow, Magenta, Cyan, Gray, Black, Orange, Dark Green, Teal, Tan,
 *  Brown, Violet, Gold). Content colours, not chrome: literal by design. */
export const LAYER_COLOURS = [
  "#4f99ff",
  "#ff0000",
  "#4fff4f",
  "#0000ff",
  "#ffff4f",
  "#ff4fff",
  "#00ffff",
  "#808080",
  "#000000",
  "#ff6600",
  "#006600",
  "#006666",
  "#cc9966",
  "#993300",
  "#990099",
  "#ff9900",
] as const;

export function layerColour(index: number): string {
  const n = LAYER_COLOURS.length;
  return LAYER_COLOURS[((index % n) + n) % n]!;
}

/** One page item as the tree shows it. */
export interface ObjectNode {
  id: ElementId;
  key: string;
  label: string;
  kind: string;
  /** The container's key (`page:<n>` for a spread's top level, the
   *  group's key inside one): reorder works within one. */
  parent: string;
  /** Its slot in the container's stacking list (0 = backmost). */
  slot: number;
  /** The layer it is on (a group: its first member's). */
  layerId: string | null;
  /** An opacity below 100 %, a blend mode or an effect of its own. */
  appearance: boolean;
  /** The name the user gave it (Object options ▸ Name), or null. */
  name: string | null;
  /** Its own lock and visibility (the Layers rows' badges). */
  locked: boolean;
  hidden: boolean;
  /** Front first. */
  children: ObjectNode[];
}

export interface LayerBranch {
  layer: LayerSummary;
  colour: string;
  /** The layer's top-level items, front first. */
  items: ObjectNode[];
}

export const elementKey = (id: ElementId): string =>
  `${id.kind}:${String((id as { id?: unknown }).id)}`;

function toNode(
  n: SceneTreeNode,
  parent: string,
  slot: number,
): ObjectNode | null {
  if (!n.id) return null;
  const key = elementKey(n.id);
  const kids = (n.children ?? [])
    .map((c, i) => toNode(c, key, i))
    .filter((c): c is ObjectNode => c !== null);
  const layerId = n.layerId ?? kids.find((c) => c.layerId)?.layerId ?? null;
  return {
    id: n.id,
    key,
    label: n.label,
    kind: n.kind,
    parent,
    slot,
    layerId,
    appearance: n.effects === true,
    name: n.name ?? null,
    locked: n.locked === true,
    hidden: n.hidden === true,
    children: kids.reverse(),
  };
}

/** The pages' top-level items in page order, each page's front first,
 *  with their members (Layers' rows: each goes under its layer). */
export function pageItems(roots: ReadonlyArray<SceneTreeNode>): ObjectNode[] {
  const out: ObjectNode[] = [];
  let pageNo = 0;
  const visitPage = (page: SceneTreeNode) => {
    const container = `page:${pageNo++}`;
    const items = (page.children ?? [])
      .map((c, i) => toNode(c, container, i))
      .filter((n): n is ObjectNode => n !== null);
    out.push(...items.reverse());
  };
  for (const spread of roots) {
    if (spread.kind === "Page") visitPage(spread);
    for (const page of spread.children ?? []) {
      if (page.kind === "Page") visitPage(page);
    }
  }
  return out;
}

/** The containers (`ObjectNode.parent`) of each spread's top-level items,
 *  in spread order, counted as `pageItems` counts them. */
export function spreadContainers(
  roots: ReadonlyArray<SceneTreeNode>,
): ReadonlySet<string>[] {
  let pageNo = 0;
  return roots.map((spread) => {
    const pages =
      (spread.kind === "Page" ? 1 : 0) +
      (spread.children ?? []).filter((c) => c.kind === "Page").length;
    return new Set(Array.from({ length: pages }, () => `page:${pageNo++}`));
  });
}

/** The stand-in branch of a document with no `<Layer>` at all (a blank
 *  document the engine minted): its items are still listed. */
export const NO_LAYER_ID = "";

/** The layers, front first, each with its items front first. An item on
 *  a layer the list does not have (or on none) is shown on the backmost
 *  layer, the one InDesign files layer-less items on. A document without
 *  layers gets one stand-in branch (`NO_LAYER_ID`). */
export function buildLayerTree(
  roots: ReadonlyArray<SceneTreeNode>,
  layers: ReadonlyArray<LayerSummary>,
): LayerBranch[] {
  const ordered: LayerSummary[] =
    layers.length > 0
      ? [...layers].sort((a, b) => a.z - b.z)
      : [
          {
            selfId: NO_LAYER_ID,
            name: null,
            visible: true,
            locked: false,
            printable: true,
            z: 0,
          },
        ];
  const back = ordered[0]?.selfId ?? null;
  const known = new Set(ordered.map((l) => l.selfId));
  const byLayer = new Map<string, ObjectNode[]>();
  let pageNo = 0;
  const visitPage = (page: SceneTreeNode) => {
    const container = `page:${pageNo++}`;
    (page.children ?? []).forEach((c, i) => {
      const node = toNode(c, container, i);
      if (!node) return;
      const on = node.layerId && known.has(node.layerId) ? node.layerId : back;
      if (on === null) return;
      const list = byLayer.get(on) ?? [];
      list.push(node);
      byLayer.set(on, list);
    });
  };
  for (const spread of roots) {
    if (spread.kind === "Page") visitPage(spread);
    for (const page of spread.children ?? []) {
      if (page.kind === "Page") visitPage(page);
    }
  }
  return ordered
    .map((layer, i) => ({
      layer,
      colour: layerColour(i),
      // Pages in order, each page's items front first.
      items: (byLayer.get(layer.selfId) ?? []).slice().reverse(),
    }))
    .reverse();
}

function leavesOf(n: ObjectNode): ObjectNode[] {
  return n.children.length === 0 && n.kind !== "Group"
    ? [n]
    : n.children.flatMap(leavesOf);
}

const setLayer = (id: ElementId, layerId: string): Mutation =>
  ({
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "itemLayer",
      value: { type: "text", value: layerId },
    },
  }) as Mutation;

/** The mutation a drop makes, or null for a drop that means nothing (onto
 *  itself, or into a different container — the engine moves an item
 *  within its own stacking list only). */
export function dropMutation(
  dragged: ObjectNode,
  target:
    { kind: "layer"; layerId: string } | { kind: "item"; node: ObjectNode },
): Mutation | null {
  const ops: Mutation[] = [];
  const toLayer =
    target.kind === "layer" ? target.layerId : target.node.layerId;
  // The stand-in branch is no layer to move anything to.
  if (toLayer && toLayer !== dragged.layerId) {
    for (const leaf of leavesOf(dragged)) ops.push(setLayer(leaf.id, toLayer));
  }
  if (target.kind === "item") {
    const t = target.node;
    if (t.key === dragged.key || t.parent !== dragged.parent) return null;
    ops.push({
      op: "reorderElement",
      args: { elementId: dragged.id, to: { index: t.slot } },
    } as Mutation);
  }
  if (ops.length === 0) return null;
  return ops.length === 1
    ? ops[0]!
    : ({
        op: "batch",
        args: { ops, label: t(STEP.moveToLayer) },
      } as Mutation);
}

/** Whether an item is locked or hidden by itself: a group when each of its
 *  members is (a group's own flags are not what Object ▸ Lock and Hide
 *  write). */
export function itemFlag(n: ObjectNode, flag: "locked" | "hidden"): boolean {
  const leaves = leavesOf(n);
  return leaves.length > 0 && leaves.every((leaf) => leaf[flag]);
}

/** Lock or hide an item, or undo it; a group's members, in one step. */
export function flagMutation(
  n: ObjectNode,
  flag: "locked" | "hidden",
  on: boolean,
): Mutation {
  const ops = leavesOf(n).map(
    ({ id: elementId }) =>
      ({
        op: "setElementProperty",
        args: {
          elementId,
          path: flag === "locked" ? "elementLocked" : "elementVisible",
          value: { type: "bool", value: flag === "locked" ? on : !on },
        },
      }) as Mutation,
  );
  return ops.length === 1
    ? ops[0]!
    : ({ op: "batch", args: { ops } } as Mutation);
}
