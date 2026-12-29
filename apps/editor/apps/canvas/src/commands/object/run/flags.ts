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

import type { ElementId, Mutation, SceneTreeNode } from "@paged-media/client";
import { t } from "@paged-media/strings";
import { M } from "../messages";
import type { ObjectCommandDeps } from "../deps";
import {
  asOneMutation,
  blockedByEditContext,
  refusalOf,
  refused,
  verbText,
} from "../report";
import { type PageItemId, elementKey, isPageItem } from "../plans/tree";

// --------------------------------------------- lock and hide (F-41)
//
// InDesign's object lock and hide (editor ADR 251): Lock (Cmd+L) and Hide
// act on the selection; Unlock all on spread and Show all on spread on
// the spread the selection is on, else the spread in view. A group is
// locked or hidden through its members (the engine keeps `Locked` and
// `Visible` on page items, as IDML does). Each verb is ONE batch, one
// undo step. A locked item stays selectable and keeps its attributes
// editable; the engine refuses to move, reshape, restack or remove it.
// A hidden item is not drawn, cannot be clicked, and leaves the selection.

/** Every page item at or under `ids` in the tree: a group by its leaves. */
export function leavesOf(
  roots: readonly SceneTreeNode[],
  ids: readonly ElementId[],
): PageItemId[] {
  const wanted = new Set(ids.map(elementKey));
  const out: PageItemId[] = [];
  const seen = new Set<string>();
  const walk = (nodes: readonly SceneTreeNode[], inside: boolean): void => {
    for (const node of nodes) {
      const id = node.id ?? null;
      const here = inside || (id != null && wanted.has(elementKey(id)));
      if (id && id.kind === "group") {
        walk(node.children ?? [], here);
        continue;
      }
      if (id && here && isPageItem(id) && !seen.has(elementKey(id))) {
        seen.add(elementKey(id));
        out.push(id);
      }
      if (node.children) walk(node.children, here);
    }
  };
  walk(roots, false);
  return out;
}

/** Every page item in the tree (the spread / page rows hold them). */
function allLeaves(roots: readonly SceneTreeNode[]): PageItemId[] {
  const out: PageItemId[] = [];
  const walk = (nodes: readonly SceneTreeNode[]): void => {
    for (const node of nodes) {
      const id = node.id ?? null;
      if (id && id.kind !== "group" && isPageItem(id)) out.push(id);
      if (node.children) walk(node.children);
    }
  };
  walk(roots);
  return out;
}

function setFlag(
  ids: readonly PageItemId[],
  path: "elementLocked" | "elementVisible",
  value: boolean,
): Mutation[] {
  return ids.map((elementId) => ({
    op: "setElementProperty" as const,
    args: { elementId, path, value: { type: "bool", value } },
  }));
}

async function readTree(
  deps: ObjectCommandDeps,
  verb: string,
): Promise<SceneTreeNode[] | null> {
  try {
    return await deps.client.sceneTree();
  } catch {
    deps.report("error", refused(verb, t(M.treeUnreadable)));
    return null;
  }
}

/** Lock (Cmd+L) or hide the selection, in one batch. */
async function flagSelection(
  deps: ObjectCommandDeps,
  verb: "Lock" | "Hide",
): Promise<void> {
  if (blockedByEditContext(deps, verb)) return;
  const selection = [...deps.getSelection()];
  if (selection.length === 0) return;
  const roots = await readTree(deps, verb);
  if (!roots) return;
  const leaves = leavesOf(roots, selection);
  if (leaves.length === 0) return;
  const ops =
    verb === "Lock"
      ? setFlag(leaves, "elementLocked", true)
      : setFlag(leaves, "elementVisible", false);
  const refusal = refusalOf(
    await deps.client.mutate(asOneMutation(ops), { label: verbText(verb) }),
  );
  if (refusal) {
    deps.report("error", refused(verb, refusal));
    return;
  }
  // A hidden item is gone from the page: nothing of it stays selected.
  if (verb === "Hide") await deps.setSelection([]);
}

export const lockSelection = (deps: ObjectCommandDeps) =>
  flagSelection(deps, "Lock");
export const hideSelection = (deps: ObjectCommandDeps) =>
  flagSelection(deps, "Hide");

/** The spread the "on spread" verbs act on: the selection's, else the
 *  page-in-view's, read off the geometry of the items in the tree. */
async function targetSpread(
  deps: ObjectCommandDeps,
  leaves: readonly PageItemId[],
): Promise<{ spread: string | null; geometry: Map<string, string | null> }> {
  const items =
    leaves.length > 0 ? await deps.client.elementGeometry([...leaves]) : [];
  const geometry = new Map<string, string | null>();
  const pageSpread = new Map<string, string>();
  for (const item of items) {
    geometry.set(elementKey(item.id), item.spreadId ?? null);
    if (item.pageId && item.spreadId)
      pageSpread.set(item.pageId, item.spreadId);
  }
  const selected = deps.getSelection();
  if (selected.length > 0) {
    const roots = await deps.client.sceneTree();
    for (const leaf of leavesOf(roots, selected)) {
      const spread = geometry.get(elementKey(leaf));
      if (spread) return { spread, geometry };
    }
  }
  const page = deps.pageInView?.() ?? null;
  return { spread: page ? (pageSpread.get(page) ?? null) : null, geometry };
}

/** Unlock all on spread / Show all on spread: every locked (hidden) item
 *  of the target spread, in one batch. Nothing to change is no step. */
async function clearFlagOnSpread(
  deps: ObjectCommandDeps,
  verb: "Unlock all on spread" | "Show all on spread",
): Promise<void> {
  if (blockedByEditContext(deps, verb)) return;
  const roots = await readTree(deps, verb);
  if (!roots) return;
  const leaves = allLeaves(roots);
  const { spread, geometry } = await targetSpread(deps, leaves);
  if (!spread) return;
  const path =
    verb === "Unlock all on spread" ? "elementLocked" : "elementVisible";
  const flagged: PageItemId[] = [];
  for (const leaf of leaves) {
    if (geometry.get(elementKey(leaf)) !== spread) continue;
    const props = await deps.client.elementProperties(leaf);
    const entry = props?.entries.find((e) => e.path === path)?.value;
    const on =
      entry && typeof entry === "object" && "value" in entry
        ? (entry as { value: unknown }).value === true
        : false;
    if (path === "elementLocked" ? on : !on && entry != null)
      flagged.push(leaf);
  }
  if (flagged.length === 0) return;
  const ops =
    path === "elementLocked"
      ? setFlag(flagged, "elementLocked", false)
      : setFlag(flagged, "elementVisible", true);
  const refusal = refusalOf(
    await deps.client.mutate(asOneMutation(ops), { label: verbText(verb) }),
  );
  if (refusal) deps.report("error", refused(verb, refusal));
}

export const unlockAllOnSpread = (deps: ObjectCommandDeps) =>
  clearFlagOnSpread(deps, "Unlock all on spread");
export const showAllOnSpread = (deps: ObjectCommandDeps) =>
  clearFlagOnSpread(deps, "Show all on spread");
