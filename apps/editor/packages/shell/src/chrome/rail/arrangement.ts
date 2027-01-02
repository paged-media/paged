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

// The rail's arrangement (editor ADR 1255, Direct Layout 07.07 and ch10):
// which slots it shows and in what order, which tool each slot shows, and
// what a slot's family card lists. Pure: no React. The rail and its All
// tools panel read the same; how a card arranges its tools, and the All
// tools inventory, are family-card.ts, which loads with the first flyout.

import { isRecord } from "../../lib/stored-settings";
import type { ToolContribution } from "../../registries/tool";
import type { EditorScope } from "../../state/editor-scope";
import { bindStoredSetting, storedSetting } from "../../state/stored-setting";
import { isPlanned, type SlotModel } from "./model";

/** One column of slots (the Direct Layout rail, 54 px) or two (the
 *  rail as it was: "Expanded"). */
export type RailLayout = "single" | "expanded";

/** The layout while the user has chosen none: one column, 54 px. */
export const DEFAULT_RAIL_LAYOUT: RailLayout = "single";

/** What a family's slot shows: the tool last used in it, or always its
 *  default. */
export type RailOpensWith = "lastUsed" | "default";

export interface RailPrefs {
  /** Absent: `DEFAULT_RAIL_LAYOUT`. */
  layout?: RailLayout;
  /** The slots the user pinned, by group, in their order, and tools
   *  pinned alone (`toolPin`). Absent: every slot, in the registry's
   *  order. */
  pins?: readonly string[];
  opensWith?: RailOpensWith;
}

export const RAIL_PREFS_KEY = "paged.toolRail.v2";

/** The rail's arrangement, kept per editor. A malformed field reads as
 *  unset (`railPrefsOf`). */
export const TOOL_RAIL_PREFS_SETTING = storedSetting<Record<string, unknown>>(
  RAIL_PREFS_KEY,
  {},
  isRecord,
);

// Settings ▸ Stored choices lists it and resets it; a mounted rail follows.
bindStoredSetting(TOOL_RAIL_PREFS_SETTING);

/** The arrangement a stored value says, its malformed fields dropped. */
export function railPrefsOf(stored: unknown): RailPrefs {
  if (!isRecord(stored)) return {};
  const out: { -readonly [K in keyof RailPrefs]: RailPrefs[K] } = {};
  if (stored.layout === "single" || stored.layout === "expanded")
    out.layout = stored.layout;
  if (
    Array.isArray(stored.pins) &&
    stored.pins.every((p): p is string => typeof p === "string")
  )
    out.pins = [...new Set(stored.pins)];
  if (stored.opensWith === "lastUsed" || stored.opensWith === "default")
    out.opensWith = stored.opensWith;
  return out;
}

export function readRailPrefs(scope: EditorScope): RailPrefs {
  return railPrefsOf(TOOL_RAIL_PREFS_SETTING.read(scope));
}

export function writeRailPrefs(scope: EditorScope, prefs: RailPrefs): void {
  const out: Record<string, unknown> = {};
  if (prefs.layout) out.layout = prefs.layout;
  if (prefs.pins) out.pins = [...prefs.pins];
  if (prefs.opensWith) out.opensWith = prefs.opensWith;
  TOOL_RAIL_PREFS_SETTING.write(scope, out);
}

/**
 * The tool `slot` shows: the one last used in it (unless the user chose
 * the default), else its default, else its first member the user can use.
 * Never a member they cannot (the profile or the features leave it out,
 * or it is planned): a slot whose last-used tool left the profile shows
 * its default again. A slot none of whose members is usable keeps its
 * default (the rail hides such a slot).
 */
export function railFaceOf(
  slot: SlotModel,
  options: {
    lastUsed?: string;
    usable: (tool: ToolContribution) => boolean;
    opensWith?: RailOpensWith;
  },
): ToolContribution {
  const offered = (t: ToolContribution) => !isPlanned(t) && options.usable(t);
  // One this device cannot run is a slot's face only where no other is left.
  const ok = (t: ToolContribution | undefined): t is ToolContribution =>
    t !== undefined && offered(t) && t.unavailable === undefined;
  if (options.opensWith !== "default") {
    const last = slot.members.find((m) => m.id === options.lastUsed);
    if (ok(last)) return last;
  }
  if (ok(slot.defaultTool)) return slot.defaultTool;
  const runs = slot.members.find(ok);
  if (runs || offered(slot.defaultTool)) return runs ?? slot.defaultTool;
  return slot.members.find(offered) ?? slot.defaultTool;
}

/** The slot of the Selection tool: a short rail keeps it. */
export const SELECTION_GROUP = "select";
/** Direct Selection's slot: inside a context a short rail keeps it too. */
const DIRECT_SELECTION_GROUP = "directSelect";

/** A pin that names one tool rather than its family's slot (Direct Layout
 *  10.10: a single liquify brush on the rail): the rail draws that tool
 *  alone, as a slot of its own, whatever its family's slot shows. */
const TOOL_PIN = "tool:";

/** The pin of `toolId` alone. */
export const toolPin = (toolId: string): string => `${TOOL_PIN}${toolId}`;

/** The tool a pin names alone, or null for a family slot's pin. */
export const pinnedToolOf = (pin: string): string | null =>
  pin.startsWith(TOOL_PIN) ? pin.slice(TOOL_PIN.length) : null;

/** The slot a pin draws: its family's slot by group, or the one tool it
 *  names, alone (its group is the pin). Undefined when `slots` hold
 *  neither. */
export function pinSlotOf(
  pin: string,
  slots: readonly SlotModel[],
): SlotModel | undefined {
  const toolId = pinnedToolOf(pin);
  if (toolId === null) return slots.find((s) => s.group === pin);
  for (const slot of slots) {
    const tool = slot.members.find((m) => m.id === toolId);
    if (tool) return { group: pin, members: [tool], defaultTool: tool };
  }
  return undefined;
}

export interface RailArrangement {
  /** The slots to draw, in order. */
  slots: SlotModel[];
  /** The group of a slot drawn only for now (a specialist picked from
   *  All tools, or the tool in hand when it is not pinned). */
  temporary: string | null;
  /** Slots a short rail left out (All tools still lists them). */
  hidden: number;
}

/**
 * The slots the rail draws. Pinned: the pins in their order, then the
 * tool in hand's slot, or the specialist picked from All tools, as a
 * temporary slot (never written into the pins). Not pinned: every slot.
 * When fewer slots fit than there are (`capacity`), the Selection slot,
 * the temporary slot and the tool in hand's slot stay, and the others
 * fill what is left in their order. Inside an edit context with tools of
 * its own (`own`, their slots), Direct Selection and those come before the
 * rest: in an image, its brushes rather than the page's shapes.
 */
export function arrangeRail(input: {
  slots: readonly SlotModel[];
  pins?: readonly string[];
  /** The group of a specialist picked from All tools. */
  picked?: string | null;
  /** The tool in hand's group. */
  active?: string | null;
  /** The tools behind `picked` and `active`: a tool pinned alone stands
   *  for its family's slot (no temporary slot is added for it). */
  pickedTool?: string | null;
  activeTool?: string | null;
  /** The slots of the tools the context entered declares. */
  own?: ReadonlySet<string>;
  capacity?: number;
}): RailArrangement {
  const byGroup = new Map(input.slots.map((s) => [s.group, s]));
  const list: SlotModel[] = input.pins
    ? input.pins
        .map((pin) => pinSlotOf(pin, input.slots))
        .filter((s) => s !== undefined)
    : [...input.slots];
  const alone = (tool: string | null | undefined) =>
    tool ? list.find((s) => s.group === toolPin(tool))?.group : undefined;
  let temporary: string | null = null;
  for (const [group, tool] of [
    [input.picked, input.pickedTool],
    [input.active, input.activeTool],
  ] as const) {
    if (!group || list.some((s) => s.group === group) || alone(tool)) continue;
    const slot = byGroup.get(group);
    if (!slot) continue;
    list.push(slot);
    temporary ??= group;
  }
  const capacity = Math.max(0, Math.floor(input.capacity ?? Infinity));
  if (list.length <= capacity) return { slots: list, temporary, hidden: 0 };
  const keep = new Set<string>();
  for (const group of [
    SELECTION_GROUP,
    alone(input.activeTool) ?? input.active ?? null,
    alone(input.pickedTool) ?? input.picked ?? null,
    temporary,
  ])
    if (group && keep.size < capacity && list.some((s) => s.group === group))
      keep.add(group);
  const own = input.pins ? undefined : input.own;
  const first = own?.size
    ? list.filter((s) => own.has(s.group) || s.group === DIRECT_SELECTION_GROUP)
    : [];
  for (const s of [...first, ...list]) {
    if (keep.size >= capacity) break;
    keep.add(s.group);
  }
  const slots = list.filter((s) => keep.has(s.group));
  return { slots, temporary, hidden: list.length - slots.length };
}

/** A family's name for each tool: its own `family`, else the first member
 *  of its group that names one, else its group's default tool's title. */
export function familyNamer(
  slots: readonly SlotModel[],
): (tool: ToolContribution) => string {
  const ofGroup = new Map<string, string>();
  for (const slot of slots)
    ofGroup.set(
      slot.group,
      slot.members.find((m) => m.family)?.family ?? slot.defaultTool.title,
    );
  return (tool) => tool.family ?? ofGroup.get(tool.group) ?? tool.title;
}

/** How the rail reads families: every tool in rail order, a tool's family
 *  (`familyNamer`) and whether the user can use a tool. */
export interface RailFamilies {
  tools: readonly ToolContribution[];
  familyOf: (tool: ToolContribution) => string;
  usable: (tool: ToolContribution) => boolean;
}

export interface FamilyTools {
  family: string;
  /** The family's tools across its slots, in rail order. */
  members: ToolContribution[];
  /** The slot's tools of other families. */
  others: ToolContribution[];
}

/**
 * The tools `slot`'s family card lists (the brief, ch10): every usable tool
 * of the face's family across the rail, and the slot's usable tools of
 * other families; planned tools are left out. The rail reads it as it
 * draws (a slot with more than one has a flyout); the card that arranges
 * them (family-card.ts) loads when a flyout first opens.
 */
export function familyToolsOf(
  slot: SlotModel,
  face: ToolContribution,
  tools: readonly ToolContribution[],
  familyOf: (tool: ToolContribution) => string,
  usable: (tool: ToolContribution) => boolean,
): FamilyTools {
  const family = familyOf(face);
  const ok = (t: ToolContribution) => !isPlanned(t) && usable(t);
  return {
    family,
    members: tools.filter((t) => ok(t) && familyOf(t) === family),
    others: slot.members.filter((t) => ok(t) && familyOf(t) !== family),
  };
}
