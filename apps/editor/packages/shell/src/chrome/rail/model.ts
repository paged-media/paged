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

// The tool rail's model (chrome/rail/ToolRail.tsx): the registry's tool
// groups as ordered sections of slots, bucketed into named clusters, and
// the persisted "last used" face of each group. Pure: no React.

import { t } from "@paged-media/strings";
import { isRecord } from "../../lib/stored-settings";
import {
  BUILT_IN_TOOL_CLUSTERS,
  type ToolClusterId,
  type ToolContribution,
  type ToolGroupId,
  type ToolSectionId,
} from "../../registries/tool";
import type { EditContextContribution } from "../../registries/edit-context";
import type { EditorScope } from "../../state/editor-scope";
import { bindStoredSetting, storedSetting } from "../../state/stored-setting";
import { TOOL_RAIL } from "../messages";

export const SECTION_ORDER: ToolSectionId[] = [
  "selection",
  "drawType",
  "transform",
  "modNav",
];

export const LAST_USED_STORAGE_KEY = "paged.toolRail.lastUsed";

/** An honest stub (`status: "planned"`) — rendered, dimmed, inert. */
export function isPlanned(tool: ToolContribution): boolean {
  return tool.status === "planned";
}

/** Whether a pick of `tool` does nothing: it is planned, or this device
 *  cannot run it. */
export function isInert(tool: ToolContribution): boolean {
  return isPlanned(tool) || tool.unavailable !== undefined;
}

/** What an inert tool's controls carry (`data-tool-status`). */
export function toolStatusOf(
  tool: ToolContribution,
): "planned" | "unavailable" | undefined {
  if (isPlanned(tool)) return "planned";
  return tool.unavailable !== undefined ? "unavailable" : undefined;
}

/** Tooltip text. A planned tool says so and does NOT advertise its
 *  reserved key — the key is held for the real implementation, not
 *  bound (see `ToolStatus`), so showing it would promise a keystroke
 *  that does nothing. */
export function tooltipFor(tool: ToolContribution): string {
  if (isPlanned(tool)) return t(TOOL_RAIL.toolComingSoon, { tool: tool.title });
  if (tool.unavailable !== undefined)
    return t(TOOL_RAIL.toolUnavailable, {
      tool: tool.title,
      reason: tool.unavailable,
    });
  return tool.shortcut
    ? `${tool.title} (${formatShortcut(tool.shortcut)})`
    : tool.title;
}

export interface SlotModel {
  group: ToolGroupId;
  members: ToolContribution[];
  /** The group's default member (filled-square tool in the image). */
  defaultTool: ToolContribution;
}

export interface SectionModel {
  section: ToolSectionId;
  slots: SlotModel[];
}

export interface ClusterModel {
  cluster: ToolClusterId;
  label: string;
  slots: SlotModel[];
}

/** Where a slot goes when none of its members declares a `cluster`. */
const SECTION_CLUSTER: Record<ToolSectionId, ToolClusterId> = {
  selection: "select",
  drawType: "draw",
  transform: "transform",
  modNav: "view",
};

const CONTEXT_CLUSTER_PREFIX = "context:";

/** "rasterImage" → "Raster image"; "media.paged.x.fooBar" → "Foo bar". */
export function humanize(id: string): string {
  const last = id.split(/[.:/]/).filter(Boolean).pop() ?? id;
  const words = last
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Bucket the ordered slots into clusters. A slot's cluster is the first
 * one a member declares; failing that, the edit context whose `toolIds`
 * claim every one of its members (a bundle's context-only tools — the
 * raster brushes — stay together instead of scattering across sections);
 * and failing that, its section's. Built-in clusters keep their fixed order
 * with `view` last; any other cluster sits before `view`, in first-seen
 * order. Slot order inside a cluster is the section order.
 */
export function deriveClusters(
  sections: SectionModel[],
  contexts: EditContextContribution[],
): ClusterModel[] {
  const contextOf = new Map<string, string>();
  for (const ctx of contexts)
    for (const id of ctx.toolIds ?? [])
      if (!contextOf.has(id)) contextOf.set(id, ctx.type);

  const buckets = new Map<ToolClusterId, SlotModel[]>();
  // Declared slots first, then inferred ones: a bundle that registers
  // before the built-ins must not push Selection down its own cluster.
  const ordered = sections
    .flatMap((sec) => sec.slots.map((slot) => ({ sec, slot })))
    .map((e, i) => ({
      ...e,
      rank: (e.slot.members.some((m) => m.cluster) ? 0 : 1e6) + i,
    }))
    .sort((a, b) => a.rank - b.rank);
  for (const { sec, slot } of ordered) {
    const declared = slot.members.find((m) => m.cluster)?.cluster;
    // A context's cluster holds the slots whose every tool it claims; a
    // slot that also works on the page keeps its section's cluster.
    const ctx = slot.members.every((m) => contextOf.has(m.id))
      ? contextOf.get(slot.members[0]!.id)
      : undefined;
    const cluster =
      declared ??
      (ctx !== undefined
        ? CONTEXT_CLUSTER_PREFIX + ctx
        : SECTION_CLUSTER[sec.section]);
    const arr = buckets.get(cluster);
    if (arr) arr.push(slot);
    else buckets.set(cluster, [slot]);
  }

  const known = new Map(BUILT_IN_TOOL_CLUSTERS.map((c) => [c.id, c.label]));
  const head = BUILT_IN_TOOL_CLUSTERS.filter((c) => c.id !== "view").map(
    (c) => c.id,
  );
  const extra = [...buckets.keys()].filter((id) => !known.has(id));
  const order = [...head, ...extra, "view"];
  return order
    .filter((id) => buckets.has(id))
    .map((id) => ({
      cluster: id,
      label:
        known.get(id) ??
        humanize(
          id.startsWith(CONTEXT_CLUSTER_PREFIX)
            ? id.slice(CONTEXT_CLUSTER_PREFIX.length)
            : id,
        ),
      slots: buckets.get(id)!,
    }));
}

/** Build the ordered section → slot model from the registry. */
export function deriveSections(
  groups: Map<ToolGroupId, ToolContribution[]>,
): SectionModel[] {
  // B-14 — slots order by the minimum `slotOrder` across a group's
  // members; groups without a hint keep first-seen registration
  // order (seq makes the sort stable AND places unhinted slots after
  // hinted ones only when their seq exceeds the hint values used).
  const bySection = new Map<
    ToolSectionId,
    Array<{ slot: SlotModel; key: number }>
  >();
  let seq = 0;
  for (const [group, members] of groups) {
    if (members.length === 0) continue;
    const section = members[0].section;
    // A planned tool never takes the slot FACE while a working sibling
    // exists — otherwise the slot would read as dead even though the
    // group has live members one flyout away. A slot whose members are
    // ALL planned does show a planned face: that is the honest signal.
    const ready = members.filter((m) => !isPlanned(m));
    const defaultTool =
      ready.find((m) => m.isGroupDefault) ??
      ready[0] ??
      members.find((m) => m.isGroupDefault) ??
      members[0];
    const slot: SlotModel = { group, members, defaultTool };
    const hinted = members
      .map((m) => m.slotOrder)
      .filter((o): o is number => o !== undefined);
    const key = hinted.length > 0 ? Math.min(...hinted) : 1000 + seq;
    seq += 1;
    const arr = bySection.get(section);
    if (arr) arr.push({ slot, key });
    else bySection.set(section, [{ slot, key }]);
  }
  return SECTION_ORDER.filter((s) => bySection.has(s)).map((section) => ({
    section,
    slots: bySection
      .get(section)!
      .sort((a, b) => a.key - b.key)
      .map((e) => e.slot),
  }));
}

/** The persisted "last used" face of each group: a record of tool ids. */
export const TOOL_RAIL_LAST_USED_SETTING = storedSetting<
  Record<string, unknown>
>(LAST_USED_STORAGE_KEY, {}, isRecord);

// Settings ▸ Stored choices lists the faces and resets them; a mounted
// rail follows (ToolRail).
bindStoredSetting(TOOL_RAIL_LAST_USED_SETTING);

/** The persisted "last used" faces of `scope`'s editor (a module function:
 *  the React Compiler does not compile a component with a conditional
 *  inside a `try`). Shape-checked (SH-104, ADR 247): valid JSON that is
 *  not an object (`null`, a number) or a face that is not a tool id reads
 *  as unset, so the group shows its default face instead of breaking the
 *  rail. */
export function readLastUsed(scope: EditorScope): Record<ToolGroupId, string> {
  const out: Record<string, string> = {};
  for (const [group, tool] of Object.entries(
    TOOL_RAIL_LAST_USED_SETTING.read(scope),
  )) {
    if (typeof tool === "string") out[group] = tool;
  }
  return out as Record<ToolGroupId, string>;
}

/** Persist the faces, after each change (storage unavailable, private
 *  mode: the faces reset on reload). */
export function writeLastUsed(
  scope: EditorScope,
  lastUsed: Record<ToolGroupId, string>,
): void {
  TOOL_RAIL_LAST_USED_SETTING.write(scope, lastUsed);
}

/** "shift+p" → "⇧P", "=" → "=". Display only. */
export function formatShortcut(s: string): string {
  return s
    .split("+")
    .map((part) =>
      part === "shift" ? "⇧" : part.length === 1 ? part.toUpperCase() : part,
    )
    .join("");
}
