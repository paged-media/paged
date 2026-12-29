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
//     row's target circle (`readItem`).
//
// The read is the scene tree (stacking order, groups) joined with each
// item's `itemLayer` and appearance properties (`useObjectTree`), done
// only while core answers the layer list (a provider's rows are its own
// realm). The Document map's Layers lens reads the same (`buildLayerTree`).
//
// LAYER COLOURS. InDesign gives each new layer the next colour of a fixed
// sequence; the document's own `LayerColor` is not on the wire
// (`LayerSummary` has no colour), so the chip shows that default sequence
// by the layer's position, and says so in its title.

import { useEffect, useState } from "react";

import { useCanvasClient } from "@paged-media/shell";
import type {
  ElementId,
  LayerSummary,
  Mutation,
  PropertyEntry,
  SceneTreeNode,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";

import { factsOf } from "../../ui/object-tree-model";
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
  appearance: boolean;
  /** The name the user gave it (Object options ▸ Name), or null. */
  name?: string | null;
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

/** What one item's properties say: its layer, and whether it carries a
 *  non-default appearance (opacity below 100 %, a blend mode, any
 *  effect switched on). */
export function readItem(entries: ReadonlyArray<PropertyEntry> | null): {
  layerId: string | null;
  appearance: boolean;
  name: string | null;
} {
  let layerId: string | null = null;
  let appearance = false;
  let name: string | null = null;
  for (const e of entries ?? []) {
    const v = e.value as { type?: string; value?: unknown } | null | undefined;
    if (!v) continue;
    const path = e.path as string;
    if (path === "itemLayer" && v.type === "text") {
      layerId = (v.value as string) || null;
    } else if (path === "itemName" && v.type === "text") {
      name = (v.value as string) || null;
    } else if (path === "frameOpacity" && typeof v.value === "number") {
      if (v.value < 100) appearance = true;
    } else if (
      path.endsWith("BlendMode") &&
      v.type === "text" &&
      v.value &&
      v.value !== "Normal"
    ) {
      // Only the object's own blend modes; an effect's blend mode
      // (frameDropShadowBlendMode, …) means nothing while it is off.
      if (path === "frameBlendMode" || path === "frameContentBlendMode") {
        appearance = true;
      }
    } else if (
      (path.endsWith("Enabled") || path === "frameDropShadow") &&
      v.type === "bool" &&
      v.value === true
    ) {
      appearance = true;
    }
  }
  return { layerId, appearance, name };
}

type Facts = ReadonlyMap<
  string,
  {
    layerId: string | null;
    appearance: boolean;
    name?: string | null;
    locked?: boolean;
    hidden?: boolean;
  }
>;

function toNode(
  n: SceneTreeNode,
  parent: string,
  slot: number,
  facts: Facts,
): ObjectNode | null {
  if (!n.id) return null;
  const key = elementKey(n.id);
  const kids = (n.children ?? [])
    .map((c, i) => toNode(c, key, i, facts))
    .filter((c): c is ObjectNode => c !== null);
  const own = facts.get(key);
  const layerId = own?.layerId ?? kids.find((c) => c.layerId)?.layerId ?? null;
  return {
    id: n.id,
    key,
    label: n.label,
    kind: n.kind,
    parent,
    slot,
    layerId,
    appearance: own?.appearance ?? false,
    name: own?.name ?? null,
    children: kids.reverse(),
  };
}

/** The pages' top-level items in page order, each page's front first,
 *  with their members (Layers' rows: each goes under its layer). */
export function pageItems(
  roots: ReadonlyArray<SceneTreeNode>,
  facts: Facts,
): ObjectNode[] {
  const out: ObjectNode[] = [];
  let pageNo = 0;
  const visitPage = (page: SceneTreeNode) => {
    const container = `page:${pageNo++}`;
    const items = (page.children ?? [])
      .map((c, i) => toNode(c, container, i, facts))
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

/** Every item node of the scene tree with an id, depth first (what the
 *  property reads are asked for). */
export function itemIds(roots: ReadonlyArray<SceneTreeNode>): ElementId[] {
  const out: ElementId[] = [];
  const walk = (n: SceneTreeNode) => {
    if (n.id) out.push(n.id);
    for (const c of n.children ?? []) walk(c);
  };
  roots.forEach(walk);
  return out;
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
  facts: Facts,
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
      const node = toNode(c, container, i, facts);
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

function leavesOf(n: ObjectNode): ElementId[] {
  return n.children.length === 0 && n.kind !== "Group"
    ? [n.id]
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
    for (const leaf of leavesOf(dragged)) ops.push(setLayer(leaf, toLayer));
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
export function itemFlag(
  n: ObjectNode,
  flag: "locked" | "hidden",
  facts: Facts | undefined,
): boolean {
  const leaves = leavesOf(n);
  return (
    leaves.length > 0 &&
    leaves.every((id) => facts?.get(elementKey(id))?.[flag] === true)
  );
}

/** Lock or hide an item, or undo it; a group's members, in one step. */
export function flagMutation(
  n: ObjectNode,
  flag: "locked" | "hidden",
  on: boolean,
): Mutation {
  const ops = leavesOf(n).map(
    (elementId) =>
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

type ItemFacts = {
  layerId: string | null;
  appearance: boolean;
  name: string | null;
  /** The item's own lock and visibility (the Layers rows' badges). */
  locked: boolean;
  hidden: boolean;
};

/** Which items' facts an edit can have changed: `"all"` of them, only the
 *  ones `"new"` to the tree, or the ones the edit's reply names (and any
 *  new to the tree). */
export type EditReach =
  "all" | "new" | { readonly changed: ReadonlyArray<ElementId> };

/**
 * The reach of one change message. A committed GESTURE moves, sizes,
 * turns or reshapes items (`GestureType`: translate, resize, rotate,
 * scale, shear, the content transforms, a path edit): it changes no
 * item's layer, name or appearance, so the facts held stay true and only
 * an item the gesture made (a duplicating drag) is read. So does a burst
 * of TYPED keys, which writes text and no item. A MUTATION whose
 * reply names the items it wrote (`changedIds`: a property write on page
 * items, alone or batched) reads those. Every other edit reads all: an
 * undo, a redo, a load, and a mutation whose reply does not name its
 * items (an insert or removal, a write on a group, a style or layer edit,
 * and any reply of an engine that does not send the field).
 */
export function reachOf(msg: { kind: string; payload?: unknown }): EditReach {
  if (msg.kind === "gestureCommitted") return "new";
  if (msg.kind === "mutationApplied") {
    const said = msg.payload as
      { changedIds?: unknown; typed?: unknown } | null | undefined;
    if (said?.typed === true) return "new";
    if (Array.isArray(said?.changedIds))
      return { changed: said.changedIds as ElementId[] };
  }
  return "all";
}

/** The reach of two edits together. */
export function widen(a: EditReach | null, b: EditReach): EditReach {
  if (a === null) return b;
  if (a === "all" || b === "all") return "all";
  if (a === "new") return b;
  if (b === "new") return a;
  return { changed: [...a.changed, ...b.changed] };
}

/** The items whose facts are read after an edit of `reach`: every item,
 *  or the ones the facts do not hold yet together with the ones the edit
 *  named (those still in the tree). */
export function itemsToRead(
  roots: ReadonlyArray<SceneTreeNode>,
  known: ReadonlySet<string>,
  reach: EditReach,
): ElementId[] {
  const ids = itemIds(roots);
  if (reach === "all") return ids;
  const changed =
    reach === "new" ? null : new Set(reach.changed.map(elementKey));
  return ids.filter((id) => {
    const key = elementKey(id);
    return !known.has(key) || (changed?.has(key) ?? false);
  });
}

/** The scene tree joined with each item's facts, read again after an edit
 *  (debounced: a burst of edits costs one read). The tree is read whole
 *  (one request); the items' facts (one request each) are read only when
 *  the edit can have changed them (`reachOf`), and otherwise the facts
 *  held are kept. The Layers panel and the document map's Layers lens
 *  read it. */
export function useObjectTree(enabled: boolean) {
  const client = useCanvasClient();
  const [state, setState] = useState<{
    roots: SceneTreeNode[];
    facts: Facts;
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    /** The facts held, by item key; and the reach of the edits since the
     *  last read began (null: none). */
    let held = new Map<string, ItemFacts>();
    let pending: EditReach | null = "all";
    let reading = false;
    const read = async (reach: EditReach, known: Map<string, ItemFacts>) => {
      const roots = await client.sceneTree();
      const ids = itemsToRead(roots, new Set(known.keys()), reach);
      const entries = await Promise.all(
        ids.map((id) => client.elementProperties(id).catch(() => null)),
      );
      const facts = new Map<string, ItemFacts>();
      // Only the items still in the tree keep their facts.
      for (const id of itemIds(roots)) {
        const key = elementKey(id);
        const kept = known.get(key);
        if (kept) facts.set(key, kept);
      }
      ids.forEach((id, i) => {
        const read = entries[i]?.entries ?? null;
        const { locked, hidden } = factsOf(read);
        facts.set(elementKey(id), { ...readItem(read), locked, hidden });
      });
      return { roots, facts };
    };
    const refresh = () => {
      if (reading || pending === null) return;
      const reach = pending;
      pending = null;
      reading = true;
      void read(reach, held)
        .then(
          (next) => {
            if (!live) return;
            held = next.facts;
            setState(next);
          },
          () => {
            // The read failed: what it should have covered is still owed
            // to the next edit's read.
            pending = widen(pending, reach);
          },
        )
        .then(() => {
          reading = false;
          // Edits that arrived during the read, and are not waiting on
          // the debounce.
          if (live && pending !== null && timer === null) refresh();
        });
    };
    refresh();
    const off = onDocumentChange(client, (change) => {
      pending = widen(pending, reachOf(change.msg));
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        refresh();
      }, 60);
    });
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
      off();
    };
  }, [client, enabled]);
  return state;
}
