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

// ADR-023 phase D — paged.image answers the HOST's Layers panel while
// the `rasterImage` context is active.
//
// THE RULE THIS IMPLEMENTS: the document is a paged document with
// layers, and a plugin content type has layers of its OWN. When you are
// inside a plugin's content, the Layers panel shows THAT content's
// layers, not the document's. One panel, one place to look, and what it
// shows follows where you are — which is the same principle ADR-023
// applied to values, applied here to a collection.
//
// The breadcrumb, not this list, answers "where am I". That division is
// deliberate: mixing the host's layer rows and the image's into one
// list would mean this provider synthesizing a row for a core-owned
// layer it does not own and cannot speak for, and the panel would show
// two authorities' rows with no way to tell them apart.
//
// WHAT IT SERVES, and what it deliberately does not:
//
//   ROWS — the raster layer stack, in core's `LayerSummary` shape. The
//   image's layer GROUPS become real tree rows, because `LayerSummary`
//   carries `parentId` and the host list already declares
//   `tree: { parentField: "parentId" }`. Groups render as folders for
//   free; nothing here draws a tree.
//
//   OPS — `layerInsert` / `layerMove` / `layerSetVisible` /
//   `layerSetLocked` / `layerSetName` / `layerRemove`, the structural
//   edits the host panel's own actions send, with core's own arguments
//   (`layerId`, `newIndex` among the siblings). Taking first refusal is
//   what makes the panel's buttons act on the RASTER stack instead of
//   quietly editing the document's layers behind a panel that is showing
//   ours. A row of ours whose edit the engine refuses is refused here; it
//   never goes on to core, which has no such layer.
//
//   THE CURRENT ROW — the active layer, which every stroke goes to. A row
//   chosen in the panel becomes the active layer.
//
//   NOT opacity, NOT blend mode. `LayerSummary` models neither, and the
//   host Layers panel has no control for either — so those stay in the
//   image panel, where they are image vocabulary with an image
//   audience. Retiring them into a panel that cannot show them would be
//   a silent feature loss dressed up as consolidation.

import type {
  BindingCollection,
  BindingProvider,
  BindingProviderScope,
  BindingRead,
  BindingWrite,
  MutationInput,
  MutationOutcome,
} from "@paged-media/plugin-api";

import type { ImageSession } from "../session";
import type { LayerGroupInfo, LayerInfo, LayerStackInfo } from "../engine";

/** Core ops this provider takes first refusal on — exactly the ones the
 *  host Layers panel's actions and drag-reorder emit. An op NOT listed
 *  here reaches core untouched, which is correct: the panel is showing
 *  our rows, but a verb we do not implement is not ours to swallow. */
const SERVED_OPS: BindingProviderScope["ops"] = [
  "layerInsert",
  "layerMove",
  "layerSetVisible",
  "layerSetLocked",
  "layerSetName",
  "layerRemove",
];

/** What the panel may edit on a row: its name, its eye and its lock. The
 *  edits come as the ops above. */
const SERVED_PATHS: NonNullable<BindingProviderScope["paths"]> = [
  "layerName",
  "layerVisible",
  "layerLocked",
];

/** A group's row id. Groups and layers share one id space in the host
 *  list, and the raster model numbers them independently, so the two
 *  are prefixed apart rather than hoping they never collide. */
const groupRowId = (id: number): string => `g${id}`;
/** A layer's row id. Stable across reorders — it is the engine's own
 *  stable layer id, not the index. */
const layerRowId = (id: number): string => `l${id}`;

/** Parse a row id back to what it addresses. Returns null for anything
 *  this provider did not mint. */
export function parseRowId(
  selfId: string,
): { kind: "group" | "layer"; id: number } | null {
  const m = /^([gl])(\d+)$/.exec(selfId);
  if (!m) return null;
  return { kind: m[1] === "g" ? "group" : "layer", id: Number(m[2]) };
}

/** A row as the host's Layers panel reads it (core's `LayerSummary`). */
interface Row {
  selfId: string;
  name: string;
  visible: boolean;
  locked: boolean;
  printable: boolean;
  z: number;
  parentId: string | null;
}

/**
 * One raster layer as core's `LayerSummary`.
 *
 * `printable` is the interesting field: the raster model has no such
 * concept, and the contract's rule for a field the provider's model
 * cannot answer is the provider's HONEST DEFAULT, not a decline and not
 * a lie. A raster layer that is visible prints, so `true` is the honest
 * answer rather than a convenient one — and the alternative, mirroring
 * `visible`, would invent a second control that silently moved the
 * first.
 */
function layerRow(l: LayerInfo, z: number): Row {
  return {
    selfId: layerRowId(l.id),
    name: l.name,
    visible: l.visible,
    locked: l.locked,
    printable: true,
    z,
    parentId: l.group === null ? null : groupRowId(l.group),
  };
}

/** A layer GROUP as a `LayerSummary` row — the folder its members hang
 *  under. Groups nest one level in the raster model's own terms (a
 *  group's parent is always the stack root), so `parentId` is null. */
function groupRow(g: LayerGroupInfo, z: number): Row {
  return {
    selfId: groupRowId(g.id),
    name: g.name,
    visible: g.visible,
    // The raster model has no group-level pixel lock — locking is
    // per-layer. Honest default rather than a control that would do
    // nothing.
    locked: false,
    printable: true,
    z,
    parentId: null,
  };
}

/** The rows of a stack, back to front: a group directly in front of its
 *  topmost member, so the panel draws the folder above what it holds. */
function rowsOf(stack: LayerStackInfo): Row[] {
  const rows = stack.layers.map((l, i) => layerRow(l, i));
  for (const g of stack.groups) {
    const top = stack.layers.map((l) => l.group).lastIndexOf(g.id);
    rows.push(groupRow(g, top + 0.5));
  }
  rows.sort((a, b) => a.z - b.z);
  return rows.map((r, z) => ({
    ...r,
    z,
    ...(r.selfId === layerRowId(stack.layers[stack.active]?.id ?? -1)
      ? { current: true }
      : {}),
  }));
}

/**
 * Where a layer goes in the stack when the panel drops it on place
 * `newIndex` of its siblings (the rows under one parent, back to front):
 * the place of the sibling there, or the far side of a group.
 */
export function stackPlace(
  stack: LayerStackInfo,
  from: number,
  newIndex: number,
): number | null {
  const own = stack.layers[from];
  if (!own) return null;
  const parent = own.group === null ? null : groupRowId(own.group);
  const siblings = rowsOf(stack).filter((r) => r.parentId === parent);
  const at = parseRowId(siblings[newIndex]?.selfId ?? "");
  if (!at) return null;
  if (at.kind === "layer") return stack.layers.findIndex((l) => l.id === at.id);
  const last = stack.layers.map((l) => l.group).lastIndexOf(at.id);
  if (last > from) return last;
  return stack.layers.findIndex((l) => l.group === at.id);
}

export interface LayersBindingProvider {
  provider: BindingProvider;
}

export function makeLayersBindingProvider(
  session: ImageSession,
): LayersBindingProvider {
  const indexOf = (id: number): number =>
    session.state().layers.layers.findIndex((l) => l.id === id);

  const provider: BindingProvider = {
    provides: {
      collections: ["layers"],
      paths: SERVED_PATHS,
      // Written through the ops, which carry the whole edit.
      writablePaths: [],
      ops: SERVED_OPS,
      currentRows: ["layers"],
    },

    readCollection(request): BindingCollection {
      if (request.collection !== "layers") {
        return { kind: "decline", reason: "only the layers collection" };
      }
      const stack = session.state().layers;
      if (stack.layers.length === 0) {
        // A DECLINE, not an empty row set. Empty rows would CLAIM the
        // panel and assert "this raster frame has no layers", which is
        // false — there is no open stack here at all, and the document's
        // own layers are then the truthful thing to show.
        return { kind: "decline", reason: "no raster layer stack is open" };
      }
      return { kind: "rows", rows: rowsOf(stack) };
    },

    readProperty(request): BindingRead {
      const { target } = request;
      if (target.kind !== "row" || target.collection !== "layers")
        return { kind: "decline", reason: "only the layers' rows" };
      const row = rowsOf(session.state().layers).find(
        (r) => r.selfId === target.id,
      );
      if (!row) return { kind: "absent", reason: `no row "${target.id}"` };
      switch (request.path) {
        case "layerName":
          return { kind: "value", value: { type: "text", value: row.name } };
        case "layerVisible":
          return { kind: "value", value: { type: "bool", value: row.visible } };
        case "layerLocked":
          return { kind: "value", value: { type: "bool", value: row.locked } };
        default:
          return { kind: "absent", reason: `no "${request.path}" on a layer` };
      }
    },

    chooseRow(request): void {
      const at = parseRowId(request.id);
      if (at?.kind === "layer") session.setActiveLayer(indexOf(at.id));
    },

    async applyMutation(mutation: MutationInput): Promise<BindingWrite> {
      if (mutation.op === "layerInsert")
        // In front of the active layer, with the name the engine gives it.
        return outcome(await session.addLayer());
      const id = (mutation.args as { layerId?: string } | undefined)?.layerId;
      const at = parseRowId(id ?? "");
      if (!at)
        return {
          kind: "decline",
          reason: `"${id ?? "(no id)"}" is not a raster layer row`,
        };
      if (at.kind === "group") {
        switch (mutation.op) {
          case "layerSetVisible":
            return outcome(
              await session.setGroupVisible(at.id, mutation.args.visible),
            );
          case "layerSetName":
            return outcome(
              await session.setGroupName(at.id, mutation.args.name),
            );
          default:
            return outcome(false, "the edit is not one of a layer group");
        }
      }
      const index = indexOf(at.id);
      if (index < 0) return outcome(false, "the layer is gone");
      switch (mutation.op) {
        case "layerSetVisible":
          return outcome(
            await session.setLayerVisible(index, mutation.args.visible),
          );
        case "layerSetLocked":
          return outcome(session.setLayerLocked(index, mutation.args.locked));
        case "layerSetName":
          return outcome(session.setLayerName(index, mutation.args.name));
        case "layerRemove":
          return outcome(await session.removeLayer(index));
        case "layerMove": {
          const to = stackPlace(
            session.state().layers,
            index,
            mutation.args.newIndex,
          );
          return outcome(
            to !== null && (await session.reorderLayer(index, to)),
          );
        }
        default:
          // Declared ops only ever route here, so this is unreachable by
          // the registry's own gate — kept as the honest floor rather
          // than a cast that assumes it.
          return {
            kind: "decline",
            reason: `paged.image does not serve "${mutation.op}"`,
          };
      }
    },
  };

  return { provider };
}

/**
 * The engine's boolean, as the contract's outcome. A refusal is a
 * RESOLVED VALUE here, never a throw — the raster engine declines for
 * ordinary reasons (a locked layer, no open stack) and the panel needs
 * to hear that rather than catch an exception.
 *
 * `createdId: null` and `pageIds: []` are both literally true rather
 * than filler: a layer edit creates no element, and it touches no
 * DOCUMENT page — the raster stack lives in the plugin's own wasm and
 * the host has no page to invalidate for it. Claiming a page here would
 * make the host re-render something that did not change.
 */
function outcome(
  ok: boolean,
  error = "the raster engine refused the edit",
): BindingWrite {
  const said: MutationOutcome = ok
    ? { applied: true, createdId: null, pageIds: [] }
    : { applied: false, error };
  return { kind: "applied", outcome: said };
}
